import type { DopingItem } from "../doping-items";
import { DAY_PLAN } from "../limits";
import { finish } from "./arrange";
import { blockFillMetrics, byTodo, isHigh, isOpener, segmentParts, sumMinutes } from "./metrics";
import { byOpener, chooseBlockFill, chooseFree, compareBlocks, comparePicks, compareRunOrder, freeReserve, packingParts, packingReserve, packingRuns, packOwn, pinnedPartsReserve, runGroupReserve, withPinnedPackings, type BlockFill, type BlockPick, type PickedRuns, type RunOrder } from "./packing";
import { groupRuns } from "./runs";
import type { CharacterRuns, Packing, Plan, Run, UnitRun } from "./types";

const { MAX_BUDGET_MINUTES, MAX_RECOMMEND_RUNS, MULTI_BOSS_BLOCK, SWITCH_MINUTES } = DAY_PLAN;

export type Recommendation = {
  packings: Packing[];
  pinnedFills: Map<UnitRun[], BlockFill>;
  blocks: BlockPick[];
  free: PickedRuns;
  missions: UnitRun[];
};

export const fitBudget = (minutes: number) => Math.min(MAX_BUDGET_MINUTES, Math.max(0, Math.floor(minutes)));
export const recommendationBudgetUsed = (plan: Plan) =>
  plan.segments.reduce((minutes, segment) => {
    const parts = segmentParts(segment).map(({ runs }) => runs);
    const hasPin = plan.mustDos && parts.some((runs) => runs.some((run) => Object.hasOwn(plan.mustDos!, run.todoId)));
    return minutes + (hasPin ? pinnedPartsReserve(parts) : parts.reduce((sum, runs) => sum + runGroupReserve(runs), 0));
  }, plan.minutes);
export const runOrder = (characters: CharacterRuns[]) => new Map(
  characters.flatMap(({ runs }) => runs).map((run, index) => [run, index]),
);

// A saved todo has one position and block. Keep its selected units together.
export function batchRuns(runs: UnitRun[], kind: "boss" | "mission"): UnitRun[] {
  const byId = new Map<string, UnitRun>();
  return runs.flatMap((run) => {
    if ((run.kind ?? "boss") !== kind) return [run];
    const first = byId.get(run.todoId);
    if (first) {
      first.batchUnits = (first.batchUnits ?? 1) + 1;
      first.unitMinutes += run.unitMinutes;
      first.mesoPerUnit += run.mesoPerUnit;
      return [];
    }
    const copy = { ...run };
    byId.set(run.todoId, copy);
    return [copy];
  });
}

export function recommendPackings(
  characters: CharacterRuns[], budget: number, entered: ReadonlySet<string>, order = runOrder(characters),
  pinned?: ReadonlyMap<string, Packing[]>,
): Recommendation {
  const packings = characters.map((): Packing => ({ blocks: [], freeRuns: [] }));
  const started = new Set(entered);
  const switchCost = (id: string) => started.size && !started.has(id) ? SWITCH_MINUTES : 0;
  const remaining = new Map(characters.map(({ characterId, runs }, index) => [characterId, {
    runs: new Set(runs.filter((run) => (run.kind !== "mission" || isHigh(run)) && run.unitMinutes <= budget)),
    packing: packings[index],
  }]));
  const exact = new Set([...remaining].filter(([, { runs }]) =>
    [...runs].filter((run) => run.kind !== "mission").length <= MAX_RECOMMEND_RUNS).map(([id]) => id));
  const inBlockMissions = new Set<string>();
  function takeBlockRuns(runs: Set<UnitRun>, picked: UnitRun[]) {
    for (const run of picked) {
      runs.delete(run);
      if (run.kind === "mission") inBlockMissions.add(run.todoId);
    }
    for (const run of runs) {
      if (run.kind === "mission" && inBlockMissions.has(run.todoId)) runs.delete(run);
    }
  }
  const pinnedFills = new Map<UnitRun[], BlockFill>();
  function reserveFor(id: string, packing?: Packing): number {
    const groups = pinned?.get(id);
    if (!groups) return packing ? packingReserve(packing) : 0;
    const laidOut = withPinnedPackings(groups, packing, (block) => {
      const fill = pinnedFills.get(block);
      return fill ? [...block, ...fill.same.runs, ...fill.lower.runs] : block;
    });
    return pinnedPartsReserve(laidOut.flatMap(packingParts));
  }
  for (const [id, { runs }] of remaining) {
    const groups = pinned?.get(id);
    if (!groups) continue;
    // Only the blocks touching the middle can share a block with optional runs.
    const [first, middle, last] = groups;
    const blocks = [first.blocks.at(-1), ...middle.blocks, last.blocks[0]];
    for (const block of blocks) {
      if (!block) continue;
      const fill = chooseBlockFill(block, [...runs], budget, order, false);
      if (!fill.same.runs.length && !fill.lower.runs.length) continue;
      const reserved = reserveFor(id);
      pinnedFills.set(block, fill);
      const picked = [...fill.same.runs, ...fill.lower.runs];
      const cost = sumMinutes(picked) + reserveFor(id) - reserved;
      if (cost > budget) {
        pinnedFills.delete(block);
        continue;
      }
      takeBlockRuns(runs, picked);
      budget -= cost;
    }
  }
  const openers = [...remaining.values()].flatMap(({ runs }) => [...runs].filter(isOpener)).sort(byOpener);
  const blocks: BlockPick[] = [];
  while (true) {
    let opened = false;
    for (const opener of openers) {
      const { characterId } = opener;
      const { runs, packing } = remaining.get(characterId)!;
      const available = budget - switchCost(characterId);
      const openerCost = opener.unitMinutes + runGroupReserve([opener]);
      if (!runs.has(opener) || openerCost > available) continue;
      const fill = chooseBlockFill([opener], [...runs], available - openerCost, order, true);
      if (!fill.filled) continue;
      const picked = [opener, ...fill.same.runs, ...fill.lower.runs];
      const reserved = reserveFor(characterId, batchSelectedBosses(packing));
      packing.blocks.push(batchRuns(picked, "mission"));
      const packed = batchSelectedBosses(packing);
      const cost = sumMinutes(picked) + reserveFor(characterId, packed) - reserved;
      // A counted todo must save at one position. Check that batching it keeps each new block qualified.
      if (cost > available || packed.blocks.some((block) => blockFillMetrics(block, sumMinutes(block)).underfilled)) {
        packing.blocks.pop();
        continue;
      }
      blocks.push({ opener, ...fill });
      takeBlockRuns(runs, picked);
      budget -= cost + switchCost(characterId);
      started.add(characterId);
      opened = true;
      break;
    }
    if (!opened) break;
  }

  function reserveWithFree(id: string, packing: Packing, selected: readonly UnitRun[]): number {
    const freeRuns = [...packing.freeRuns, ...selected];
    return pinned?.has(id) ? reserveFor(id, { ...packing, freeRuns }) : freeReserve(freeRuns);
  }
  const freeChoices = characters.map(({ characterId }) => {
    const { runs, packing } = remaining.get(characterId)!;
    Object.assign(packing, batchSelectedBosses(packing));
    const inBlocks = new Set(packing.blocks.flat().filter((run) => run.kind !== "mission").map((run) => run.todoId));
    return {
      characterId, runs: [...runs].filter((run) => !inBlocks.has(run.todoId)),
      reserveWith: (selected: readonly UnitRun[]) => reserveWithFree(characterId, packing, selected),
    };
  });
  const free = chooseFree(freeChoices, budget, started, exact, order);
  const freeReserveTotal = () => freeChoices.reduce((sum, { reserveWith }) => sum + reserveWith([]), 0);
  const reserveBeforeFree = freeReserveTotal();
  for (const run of free.runs) {
    const { characterId } = run;
    remaining.get(characterId)!.packing.freeRuns.push(run);
    budget -= run.unitMinutes + switchCost(characterId);
    started.add(characterId);
  }
  budget -= freeReserveTotal() - reserveBeforeFree;

  const counters = characters.flatMap(({ runs }) => {
    const counts = new Map<string, number>();
    const missions = runs.filter((run) => run.kind === "mission");
    for (const run of missions) counts.set(run.todoId, (counts.get(run.todoId) ?? 0) + 1);
    return missions.map((run) => ({ run, count: counts.get(run.todoId)! }));
  }).sort((a, b) => a.count - b.count);
  const missions: UnitRun[] = [];
  for (const { run } of counters) {
    if (inBlockMissions.has(run.todoId)) continue;
    const { characterId } = run;
    const { packing } = remaining.get(characterId)!;
    const cost = run.unitMinutes + switchCost(characterId) +
      reserveWithFree(characterId, packing, [run]) - reserveWithFree(characterId, packing, []);
    if (cost > budget) continue;
    packing.freeRuns.push(run);
    missions.push(run);
    budget -= cost;
    started.add(characterId);
  }

  return {
    packings: packings.map(({ blocks, freeRuns }) => ({
      blocks,
      freeRuns: batchSelectedBosses({ blocks: [], freeRuns }).freeRuns,
    })),
    pinnedFills, blocks, free, missions,
  };
}

function batchSelectedBosses(packing: Packing): Packing {
  const selected = packingRuns(packing);
  const unique = batchRuns(selected, "boss");
  if (unique.length === selected.length) return packing;
  return packOwn(unique.sort(byTodo), true, true);
}

export function limitRecommendedUnits(run: Run): Run {
  if (run.kind === "mission" || run.units < MULTI_BOSS_BLOCK.MIN_BOSSES) return run;
  // One todo saves as a single group. Keep it indivisible and limit the optional units it can contribute.
  const maxUnits = Math.max(MULTI_BOSS_BLOCK.MIN_BOSSES - 1, Math.floor(MULTI_BOSS_BLOCK.MINUTES / run.unitMinutes));
  return run.units <= maxUnits ? run : { ...run, units: maxUnits };
}

export function recommend(runs: readonly Run[], items: readonly DopingItem[], minutes: number): Plan {
  const characters = groupRuns(runs.map(limitRecommendedUnits));
  const budget = fitBudget(minutes);
  const { packings } = recommendPackings(characters, budget, new Set());
  const plan = finish(characters, packings.map((packing) => [packing]), items, undefined, undefined, true);
  // Use the empty recommendation message when a run fits the clock but cannot qualify for a block.
  plan.warnings = plan.warnings.filter((warning) => warning.kind !== "shortest-run" || warning.minutes > budget);
  return plan;
}

export function compareRecommendations(a: Recommendation, b: Recommendation, order: RunOrder): number {
  function pinnedPicks(recommendation: Recommendation, level: "same" | "lower"): PickedRuns {
    const picks = [...recommendation.pinnedFills.values()].map((fill) => fill[level]);
    const runs = picks.flatMap((pick) => pick.runs).sort((a, b) => order.get(a)! - order.get(b)!);
    return { runs, minutes: sumMinutes(runs), meso: picks.reduce((sum, pick) => sum + pick.meso, 0) };
  }
  const sameA = pinnedPicks(a, "same");
  const sameB = pinnedPicks(b, "same");
  const pinnedDifference = sameB.minutes - sameA.minutes ||
    comparePicks(pinnedPicks(a, "lower"), pinnedPicks(b, "lower"), order) ||
    compareRunOrder(sameA.runs, sameB.runs, order);
  if (pinnedDifference) return pinnedDifference;
  for (let i = 0; i < Math.min(a.blocks.length, b.blocks.length); i++) {
    const difference = compareBlocks(a.blocks[i], b.blocks[i], order);
    if (difference) return difference;
  }
  return b.blocks.length - a.blocks.length || comparePicks(a.free, b.free, order) ||
    b.missions.length - a.missions.length || compareRunOrder(a.missions, b.missions, order);
}
