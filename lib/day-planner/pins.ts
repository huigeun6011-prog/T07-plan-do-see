import type { DopingItem } from "../doping-items";
import { DAY_PLAN } from "../limits";
import { arrange, finish } from "./arrange";
import { packingReserve, packingRuns, packOwn, type BlockFill } from "./packing";
import { conflictingCharacters, FIRST, LAST, MIDDLE, MIDDLE_RANGE, mustDoRank, pinRangesConflict, rangesFor, type PinRange } from "./pin-ranges";
import { batchRuns, compareRecommendations, fitBudget, limitRecommendedUnits, recommend, recommendPackings, runOrder, type Recommendation } from "./recommend";
import { batchBoss, groupRuns } from "./runs";
import type { CharacterRuns, MustDoPlanResult, MustDos, Packing, Run, UnitRun } from "./types";

const { SWITCH_MINUTES } = DAY_PLAN;

function recommendOptional(
  runs: readonly Run[], ranges: ReadonlyMap<string, PinRange>, budget: number,
  pinned: ReadonlyMap<string, Packing[]>,
) {
  // From each end, at most one character can carry both end-pinned and middle runs.
  const first: string[] = [];
  const last: string[] = [];
  const characters = groupRuns(runs).filter(({ characterId }) => {
    const range = ranges.get(characterId) ?? MIDDLE_RANGE;
    const extended = { first: Math.min(range.first, MIDDLE), last: Math.max(range.last, MIDDLE) };
    if ([...ranges].some(([id, other]) => id !== characterId && pinRangesConflict(extended, other))) return false;
    if (range.last === FIRST) first.push(characterId);
    if (range.first === LAST) last.push(characterId);
    return true;
  });
  const entered = new Set(ranges.keys());
  const order = runOrder(characters);
  let best: { candidates: CharacterRuns[]; recommendation: Recommendation } | undefined;
  for (const firstId of first.length ? first : [undefined]) {
    for (const lastId of last.length ? last : [undefined]) {
      const candidates = characters.filter(({ characterId }) =>
        (ranges.get(characterId)?.last !== FIRST || characterId === firstId) &&
        (ranges.get(characterId)?.first !== LAST || characterId === lastId));
      const recommendation = recommendPackings(candidates, budget, entered, order, pinned);
      if (!best || compareRecommendations(recommendation, best.recommendation, order) < 0) {
        best = { candidates, recommendation };
      }
    }
  }
  return {
    extra: new Map(best?.candidates.map(({ characterId }, index) =>
      [characterId, best.recommendation.packings[index]])),
    fills: best?.recommendation.pinnedFills ?? new Map<UnitRun[], BlockFill>(),
  };
}

export function recommendWithMustDos(
  runs: readonly Run[], items: readonly DopingItem[], minutes: number, mustDos: MustDos,
  monthly: ReadonlySet<string> = new Set(),
): MustDoPlanResult {
  const optional = runs.filter((run) => !Object.hasOwn(mustDos, run.todoId) && !monthly.has(run.todoId));
  return planWithMustDos(runs, optional, items, minutes, mustDos, "recommended");
}

export function arrangeWithMustDos(
  runs: readonly Run[], selected: readonly Run[], items: readonly DopingItem[], minutes: number, mustDos: MustDos,
): MustDoPlanResult {
  const optional = selected.filter((run) => !Object.hasOwn(mustDos, run.todoId));
  return planWithMustDos(runs, optional, items, minutes, mustDos, "own");
}

function planWithMustDos(
  runs: readonly Run[], optional: readonly Run[], items: readonly DopingItem[],
  minutes: number, mustDos: MustDos, source: "recommended" | "own",
): MustDoPlanResult {
  const ids = Object.keys(mustDos);
  if (!ids.length) return { ok: true, plan: source === "recommended" ? recommend(optional, items, minutes) : arrange(optional, items) };
  const manual = source === "own";
  const byId = new Map(runs.filter((run) => run.kind === "boss" && run.units > 0 && run.unitMinutes > 0).map((run) => [run.todoId, run]));
  const unavailableTodoIds = ids.filter((id) => {
    const run = byId.get(id);
    return !run || (!manual && limitRecommendedUnits(run).units < run.units);
  });
  if (unavailableTodoIds.length) return { ok: false, unavailableTodoIds };

  const required = ids.map((id) => batchBoss(byId.get(id)!));
  const eligibleOptional = optional.filter((run) => run.units > 0 && run.unitMinutes > 0)
    .map((run) => batchBoss(manual ? run : limitRecommendedUnits(run)));
  const fixed = manual ? [...required, ...eligibleOptional] : required;
  const ranges = rangesFor(fixed, mustDos);
  const characterIds = conflictingCharacters(ranges);
  if (characterIds.length) return { ok: false, pinConflict: { characterIds }, unavailableTodoIds: [] };
  const runMinutes = fixed.reduce((sum, run) => sum + run.units * run.unitMinutes, 0) + (ranges.size - 1) * SWITCH_MINUTES;
  const budget = fitBudget(minutes);
  if (runMinutes > budget && manual) return { ok: false, requiredMinutes: runMinutes };

  const characters = groupRuns(fixed);
  const pinned = new Map(characters.map(({ characterId, runs }) => [characterId, [FIRST, MIDDLE, LAST].map((rank) =>
    packOwn(runs.filter((run) => mustDoRank(mustDos[run.todoId]) === rank), !manual))]));
  const requiredMinutes = manual ? runMinutes : runMinutes + [...pinned.values()].flat().reduce(
    (reserve, packing) => reserve + packingReserve(packing), 0,
  );
  if (requiredMinutes > budget) return { ok: false, requiredMinutes };
  const recommendation = manual ? undefined : recommendOptional(eligibleOptional, ranges, budget - requiredMinutes, pinned);
  for (const [characterId, packing] of recommendation?.extra ?? []) {
    if (!ranges.has(characterId) && packingRuns(packing).length) characters.push({ characterId, runs: [] });
  }
  function fillBlock(block: UnitRun[]): UnitRun[] {
    const fill = recommendation?.fills.get(block);
    return fill ? batchRuns([...block, ...fill.same.runs, ...fill.lower.runs], "mission") : block;
  }
  const packings = characters.map(({ characterId }) => {
    const optional = recommendation?.extra.get(characterId);
    const groups = pinned.get(characterId);
    if (!groups) return optional ? [optional] : [];
    const [first, middle, last] = groups;
    const boundary = first.blocks.at(-1);
    const before = boundary && recommendation?.fills.has(boundary)
      ? [{ ...first, blocks: first.blocks.slice(0, -1) }, { blocks: [fillBlock(boundary)], freeRuns: [] }]
      : [first];
    return [
      ...before, { ...middle, blocks: middle.blocks.map(fillBlock) }, ...(optional ? [optional] : []),
      { ...last, blocks: last.blocks.map(fillBlock) },
    ];
  });
  const plan = finish(characters, packings, items, rangesFor(packings.flat().flatMap(packingRuns), mustDos),
    manual ? undefined : mustDos, !manual);
  return { ok: true, plan: { ...plan, mustDos: { ...mustDos } } };
}
