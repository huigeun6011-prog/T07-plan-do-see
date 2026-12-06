import { DOPING_LEVELS, type DopingLevel } from "./doping";
import type { DopingItem } from "./doping-items";
import { DAY_PLAN } from "./limits";

type Level = 1 | 2 | 3;
type BlockLevel = Exclude<Level, 1>;

export type Run = {
  todoId: string;
  characterId: string;
  title?: string;
  unitMinutes: number;
  units: number; // Remaining units only. Pass zero for an already completed todo.
  mesoPerUnit: number;
  level: Level | DopingLevel | "base";
  kind?: "boss" | "mission";
  batchUnits?: number; // A saved todo has one position and block, so counted bosses share one stretch.
};

type UnitRun = Omit<Run, "level" | "units"> & { level: Level; units: 1 };

type Block = {
  level: BlockLevel;
  runs: UnitRun[];
  minutes: number;
  transitionMinutes: number;
  slackMinutes: number;
  capacityMinutes: number;
  blockCount: number;
  fill: number;
  underfilled: boolean;
};

export type Segment = {
  characterId: string;
  startMinute: number;
  minutes: number;
  transitionMinutes: number;
  slackMinutes: number;
  meso: number;
  blocks: Block[];
  freeRuns: UnitRun[];
  parts?: SegmentPart[];
};

export type SegmentPart = { runs: UnitRun[]; block?: Block };

export function segmentParts(segment: Segment): SegmentPart[] {
  return segment.parts ?? [
    ...segment.blocks.map((block) => ({ runs: block.runs, block })),
    ...(segment.freeRuns.length ? [{ runs: segment.freeRuns }] : []),
  ];
}

export type Plan = {
  minutes: number;
  transitionMinutes: number;
  meso: number;
  segments: Segment[];
  mustDos?: MustDos;
  warnings: (
    | { kind: "shortest-run"; title: string; minutes: number }
    | { kind: "underfilled-block"; characterId: string; fill: number }
  )[];
};

export type MustDoPosition = "first" | "any" | "last";
export type MustDos = Readonly<Record<string, MustDoPosition>>;
export type MustDoPlanResult =
  | { ok: true; plan: Plan }
  | { ok: false; requiredMinutes: number }
  | { ok: false; unavailableTodoIds: string[] }
  | { ok: false; pinConflict: { characterIds: string[] }; unavailableTodoIds: string[] };

export type DrinkStep = { minute: number; item: DopingItem };

type CharacterRuns = { characterId: string; runs: UnitRun[] };
type Packing = { blocks: UnitRun[][]; freeRuns: UnitRun[] };

const {
  BLOCK_MINUTES, MULTI_BOSS_BLOCK, MIN_BLOCK_FILL, UNKNOWN_ITEM_MINUTES, SWITCH_MINUTES,
  MAX_RECOMMEND_RUNS, MAX_BUDGET_MINUTES, MAX_BLOCK_PERMUTATION_RUNS,
} = DAY_PLAN;

const byTodo = (a: Run, b: Run) => a.todoId < b.todoId ? -1 : a.todoId > b.todoId ? 1 : 0;
const sumMinutes = (runs: readonly UnitRun[]) => runs.reduce((sum, run) => sum + run.unitMinutes, 0);
const sumMeso = (runs: readonly UnitRun[]) => runs.reduce((sum, run) => sum + run.mesoPerUnit, 0);
const isHigh = (run: UnitRun) => run.level > 1;
const isOpener = (run: UnitRun) => run.kind !== "mission" && isHigh(run);
const topLevel = (runs: readonly UnitRun[]) => runs.reduce<Level>((top, run) => run.level > top ? run.level : top, 1);
const largestHigh = (runs: readonly UnitRun[]) => runs.reduce((longest, run) => isOpener(run) ? Math.max(longest, run.unitMinutes) : longest, 0);
const bossUnits = (run: UnitRun) => run.kind === "mission" ? 0 : run.batchUnits ?? 1;
const countBossUnits = (runs: readonly UnitRun[]) => runs.reduce((count, run) => count + bossUnits(run), 0);
const baseBlockCount = (longest: number) => Math.max(1, Math.ceil(longest / BLOCK_MINUTES));
const groupCap = (bossCount: number, baseCapacity = BLOCK_MINUTES) =>
  bossCount >= MULTI_BOSS_BLOCK.MIN_BOSSES ? MULTI_BOSS_BLOCK.MINUTES : baseCapacity;

export function blockFillMetrics(runs: readonly UnitRun[], minutes: number) {
  const blockCount = baseBlockCount(largestHigh(runs));
  const baseCapacity = blockCount * BLOCK_MINUTES;
  // Retain the original capacity for saved or manual groups that exceed the new recommendation cap.
  const capacityMinutes = minutes > MULTI_BOSS_BLOCK.MINUTES ? baseCapacity : groupCap(countBossUnits(runs), baseCapacity);
  const fill = minutes / capacityMinutes;
  return { capacityMinutes, blockCount, fill, underfilled: fill < MIN_BLOCK_FILL };
}
// Each block and the free-run list are separate sequences. Missions interrupt a boss sequence.
export function transitionMinutesFor(runs: readonly Pick<Run, "kind">[]): number {
  let gaps = 0;
  for (let i = 1; i < runs.length; i++) {
    if (runs[i - 1].kind !== "mission" && runs[i].kind !== "mission") gaps++;
  }
  return gaps * DAY_PLAN.TRANSITION_MINUTES;
}

export function segmentTransitionMinutes(parts: readonly SegmentPart[]): number {
  let previousFreeBoss = false;
  let minutes = 0;
  for (const part of parts) {
    if (!part.block && previousFreeBoss && part.runs[0]?.kind !== "mission") minutes += DAY_PLAN.TRANSITION_MINUTES;
    minutes += transitionMinutesFor(part.runs);
    previousFreeBoss = !part.block && part.runs.length > 0 && part.runs.at(-1)?.kind !== "mission";
  }
  return minutes;
}

// Saved legacy segments may have a separate doping sequence for the same character.
export function sequencePlan(segments: Segment[]): { minutes: number; transitionMinutes: number } {
  let minutes = 0;
  let transitionMinutes = 0;
  for (const [i, segment] of segments.entries()) {
    if (i && segments[i - 1].characterId !== segment.characterId) minutes += SWITCH_MINUTES;
    segment.startMinute = minutes + transitionMinutes;
    minutes += segment.minutes;
    transitionMinutes += segment.transitionMinutes;
  }
  return { minutes, transitionMinutes };
}

function groupRuns(runs: readonly Run[]): CharacterRuns[] {
  const byCharacter = new Map<string, UnitRun[]>();
  for (const run of runs) {
    if (run.units <= 0) continue;
    const level = run.level === "base"
      ? 1
      : typeof run.level === "number" ? run.level : DOPING_LEVELS.indexOf(run.level) + 1 as Level;
    const units = byCharacter.get(run.characterId) ?? [];
    for (let unit = 0; unit < run.units; unit++) units.push({ ...run, level, units: 1 });
    byCharacter.set(run.characterId, units);
  }
  return Array.from(byCharacter, ([characterId, units]) => ({ characterId, runs: units.sort(byTodo) }));
}

type PickedRuns = { runs: UnitRun[]; minutes: number; meso: number };
type BlockFill = {
  same: PickedRuns;
  lower: PickedRuns;
  filled: boolean;
};
type BlockPick = BlockFill & { opener: UnitRun };
type RunOrder = ReadonlyMap<UnitRun, number>;

const emptyPick: PickedRuns = { runs: [], minutes: 0, meso: 0 };
const byOpener = (a: UnitRun, b: UnitRun) => b.level - a.level || b.unitMinutes - a.unitMinutes;

function compareRunOrder(a: readonly UnitRun[], b: readonly UnitRun[], order: RunOrder): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) return (order.get(a[i]) ?? Infinity) - (order.get(b[i]) ?? Infinity);
  }
  return 0;
}

function comparePicks(a: PickedRuns, b: PickedRuns, order: RunOrder): number {
  // With equal run minutes, comparing meso also compares meso per minute.
  return b.minutes - a.minutes || b.meso - a.meso || compareRunOrder(a.runs, b.runs, order);
}

function earlierMask(mask: number, other: number): boolean {
  const different = mask ^ other;
  return (mask & (different & -different)) !== 0;
}

function subsetChoices(
  runs: readonly UnitRun[], budget: number, exact: boolean, order: RunOrder, useMeso = true,
): PickedRuns[] {
  if (!runs.length) return [emptyPick];
  if (!exact) {
    const sorted = runs.slice().sort((a, b) => b.unitMinutes - a.unitMinutes ||
      (useMeso ? b.mesoPerUnit - a.mesoPerUnit : 0) || order.get(a)! - order.get(b)!);
    const choices = new Map<number, PickedRuns>([[0, emptyPick]]);
    for (let limit = 0; limit <= budget; limit++) {
      let minutes = 0;
      let meso = 0;
      const selected = new Set<UnitRun>();
      for (const run of sorted) {
        if (minutes + run.unitMinutes > limit) continue;
        minutes += run.unitMinutes;
        meso += useMeso ? run.mesoPerUnit : 0;
        selected.add(run);
      }
      const pick = { minutes, meso, runs: runs.filter((run) => selected.has(run)) };
      const previous = choices.get(minutes);
      if (!previous || comparePicks(pick, previous, order) < 0) choices.set(minutes, pick);
    }
    return [...choices.values()];
  }

  const size = 1 << runs.length;
  const minutes = new Float64Array(size);
  const meso = new Float64Array(size);
  const bestMaskAt = new Map<number, number>([[0, 0]]);
  for (let mask = 1; mask < size; mask++) {
    const bit = mask & -mask;
    const rest = mask ^ bit;
    const run = runs[31 - Math.clz32(bit)];
    minutes[mask] = minutes[rest] + run.unitMinutes;
    if (minutes[mask] > budget) continue;
    meso[mask] = meso[rest] + (useMeso ? run.mesoPerUnit : 0);
    const other = bestMaskAt.get(minutes[mask]);
    if (other === undefined || meso[mask] > meso[other] ||
        (meso[mask] === meso[other] && earlierMask(mask, other))) {
      bestMaskAt.set(minutes[mask], mask);
    }
  }
  return [...bestMaskAt.values()].map((mask) => ({
    minutes: minutes[mask], meso: meso[mask], runs: runs.filter((_, index) => mask & (1 << index)),
  }));
}

function compareFills(a: BlockFill, b: BlockFill, order: RunOrder): number {
  return b.same.minutes - a.same.minutes || comparePicks(a.lower, b.lower, order) ||
    compareRunOrder(a.same.runs, b.same.runs, order);
}

function compareBlocks(a: BlockPick, b: BlockPick, order: RunOrder): number {
  return byOpener(a.opener, b.opener) || order.get(a.opener)! - order.get(b.opener)! || compareFills(a, b, order);
}

function blockChoices(runs: UnitRun[], slack: number, order: RunOrder, useMeso: boolean) {
  // Block slack is bounded even with many candidates. Keep choices at the same
  // duration if their boss counts can make different combined fills legal.
  const choices = new Map([["0:0", { pick: emptyPick, bosses: 0 }]]);
  for (const run of runs) {
    for (const { pick: previous, bosses: previousBosses } of [...choices.values()]) {
      const minutes = previous.minutes + run.unitMinutes;
      if (minutes > slack) continue;
      const bosses = Math.min(MULTI_BOSS_BLOCK.MIN_BOSSES, previousBosses + bossUnits(run));
      const key = `${minutes}:${bosses}`;
      const pick = { runs: [...previous.runs, run], minutes, meso: previous.meso + (useMeso ? run.mesoPerUnit : 0) };
      const other = choices.get(key);
      if (!other || comparePicks(pick, other.pick, order) < 0) choices.set(key, { pick, bosses });
    }
  }
  return [...choices.values()];
}

function chooseBlockFill(
  block: readonly UnitRun[], runs: readonly UnitRun[], budget: number, order: RunOrder,
  requireMinimum: boolean,
): BlockFill {
  const baseCapacity = baseBlockCount(largestHigh(block)) * BLOCK_MINUTES;
  const bosses = countBossUnits(block);
  const capacity = groupCap(bosses, baseCapacity);
  const used = sumMinutes(block);
  const slack = Math.min(capacity - used, budget);
  const level = topLevel(block);
  const candidates = runs.filter((run) => !block.includes(run) && run.level <= level && canJoin(block, run, true));
  const same = blockChoices(candidates.filter((run) => run.level === level), slack, order, false);
  const lower = blockChoices(candidates.filter((run) => run.level < level), slack, order, true);
  let best: BlockFill = { same: emptyPick, lower: emptyPick, filled: used >= capacity * MIN_BLOCK_FILL };
  for (const { pick: samePick, bosses: sameBosses } of same) {
    for (const { pick: lowerPick, bosses: lowerBosses } of lower) {
      const fill = samePick.minutes + lowerPick.minutes;
      const filledCapacity = groupCap(bosses + sameBosses + lowerBosses, baseCapacity);
      if (fill > slack || used + fill > filledCapacity) continue;
      const pick = { same: samePick, lower: lowerPick, filled: used + fill >= filledCapacity * MIN_BLOCK_FILL };
      if (requireMinimum && !pick.filled) continue;
      if ((requireMinimum && !best.filled) || compareFills(pick, best, order) < 0) best = pick;
    }
  }
  return best;
}

function chooseFree(
  characters: CharacterRuns[], budget: number, entered: ReadonlySet<string>,
  exact: ReadonlySet<string>, order: RunOrder,
): PickedRuns {
  // Index the frontier by budget cost, including switches, and score it by boss minutes.
  let byCost = new Map<number, PickedRuns>();
  for (const { characterId, runs } of characters) {
    const choices = subsetChoices(runs.filter((run) => !isHigh(run)), budget, exact.has(characterId), order);
    const next = new Map(byCost);
    for (const [cost, previous] of [[0, emptyPick] as const, ...byCost]) {
      const switchCost = !entered.has(characterId) && (entered.size || previous.runs.length) ? SWITCH_MINUTES : 0;
      for (const choice of choices) {
        if (!choice.runs.length) continue;
        const totalCost = cost + choice.minutes + switchCost;
        if (totalCost > budget) continue;
        const pick = {
          runs: [...previous.runs, ...choice.runs], minutes: previous.minutes + choice.minutes, meso: previous.meso + choice.meso,
        };
        const other = next.get(totalCost);
        if (!other || comparePicks(pick, other, order) < 0) next.set(totalCost, pick);
      }
    }
    byCost = next;
  }
  let best = emptyPick;
  for (const pick of byCost.values()) if (comparePicks(pick, best, order) < 0) best = pick;
  return best;
}

function canJoin(block: readonly UnitRun[], run: UnitRun, recommended: boolean): boolean {
  const longest = largestHigh(block);
  if (isOpener(run) && (longest > BLOCK_MINUTES || run.unitMinutes > BLOCK_MINUTES)) return false;
  const baseCapacity = baseBlockCount(longest) * BLOCK_MINUTES;
  const capacity = recommended ? groupCap(countBossUnits(block) + bossUnits(run), baseCapacity) : baseCapacity;
  return sumMinutes(block) + run.unitMinutes <= capacity;
}

function packOwn(runs: readonly UnitRun[], recommended = false, fillMissions = false): Packing {
  const blocks: UnitRun[][] = [];
  const freeRuns: UnitRun[] = [];
  const highs = runs.filter(isOpener).sort((a, b) => b.level - a.level || b.unitMinutes - a.unitMinutes);
  for (const run of highs) {
    const block = blocks.find((candidate) => canJoin(candidate, run, recommended));
    if (block) block.push(run);
    else blocks.push([run]);
  }
  for (const run of runs) {
    if (isOpener(run)) continue;
    const block = run.kind === "mission" && !fillMissions ? undefined :
      blocks.find((candidate) => run.level <= topLevel(candidate) && canJoin(candidate, run, recommended));
    if (block) block.push(run);
    else freeRuns.push(run);
  }
  return { blocks, freeRuns };
}

type ActiveItem = { item: DopingItem; level: Level; duration: number };

function activeItems(items: readonly DopingItem[]): ActiveItem[] {
  return items.flatMap((item) => {
    if (item.level === null || item.level === "안함") return [];
    const level = (DOPING_LEVELS.indexOf(item.level) + 1) as Level;
    const minutes = item.durationMinutes ?? UNKNOWN_ITEM_MINUTES;
    if (!Number.isFinite(minutes) || minutes <= 0) return [];
    return [{ item, level, duration: level === 1 ? minutes : Math.min(minutes, BLOCK_MINUTES) }];
  });
}

function walkRuns(
  runs: readonly UnitRun[], items: readonly ActiveItem[], expires: number[], start: number,
  record?: (minute: number, item: DopingItem) => void, inBlock = true,
): number {
  let count = 0;
  for (const run of runs) {
    const end = start + run.unitMinutes;
    if (inBlock && isHigh(run)) {
      for (const [index, { item, level, duration }] of items.entries()) {
        if (level > run.level) continue;
        let coverage = Math.max(start, expires[index]);
        while (coverage < end) {
          record?.(coverage, item);
          coverage += duration;
          count++;
        }
        expires[index] = coverage;
      }
    }
    start = end;
  }
  return count;
}

export function simulate(segment: Segment, items: readonly DopingItem[]): DrinkStep[] {
  const required = activeItems(items);
  const steps: DrinkStep[] = [];
  const expires = required.map(() => -Infinity);
  let start = segment.startMinute;
  for (const { runs, block } of segmentParts(segment)) {
    walkRuns(runs, required, expires, start, (minute, item) => steps.push({ minute, item }), !!block);
    start += sumMinutes(runs);
  }
  return steps.sort((a, b) => a.minute - b.minute);
}

function orderBlock(runs: readonly UnitRun[], items: ActiveItem[], expires: number[], start: number): UnitRun[] {
  const sorted = runs.slice().sort((a, b) => b.level - a.level || Number(isOpener(b)) - Number(isOpener(a)) || byTodo(a, b));
  if (sorted.length > MAX_BLOCK_PERMUTATION_RUNS) return sorted;
  // A long boss owns its chain. Any low runs in its last block follow it.
  const long = sorted.find((run) => isOpener(run) && run.unitMinutes > BLOCK_MINUTES);
  const firstRuns = long ? [long] : sorted.filter((run) => run.kind !== "mission");
  const tieRank = (run: UnitRun) => run.level === 1 ? 0 : 4 - run.level;
  const preferred = sorted.slice().sort((a, b) => tieRank(a) - tieRank(b));
  if (!items.length) return [firstRuns[0], ...preferred.filter((run) => run !== firstRuns[0])];
  const order: UnitRun[] = [];
  const used = new Set<UnitRun>();
  const scratch = expires.slice();
  let best = sorted;
  let fewest = Infinity;

  function breaksTie(): boolean {
    const startsAtTop = (run: UnitRun) => run.level === sorted[0].level;
    if (startsAtTop(order[0]) !== startsAtTop(best[0])) return startsAtTop(order[0]);
    for (let i = 1; i < order.length; i++) {
      if (order[i].level !== best[i].level) return tieRank(order[i]) < tieRank(best[i]);
    }
    for (let i = 0; i < order.length; i++) {
      const byId = byTodo(order[i], best[i]);
      if (byId) return byId < 0;
    }
    return false;
  }

  function visit() {
    if (order.length === sorted.length) {
      for (let i = 0; i < expires.length; i++) scratch[i] = expires[i];
      const count = walkRuns(order, items, scratch, start);
      if (count < fewest || (count === fewest && breaksTie())) {
        fewest = count;
        best = order.slice();
      }
      return;
    }
    for (const run of order.length === 0 ? firstRuns : preferred) {
      if (used.has(run)) continue;
      // Try all first runs, with the top level first for a tie.
      used.add(run);
      order.push(run);
      visit();
      order.pop();
      used.delete(run);
    }
  }

  // Equal drink counts prefer a top-level first run, then low runs, then descending level.
  // Within each preference, the stable todo order is already reflected in the candidates.
  visit();
  return best;
}

function packingParts({ blocks, freeRuns }: Packing): UnitRun[][] {
  return [
    ...blocks.slice().sort((a, b) => topLevel(b) - topLevel(a)),
    ...(freeRuns.length ? [freeRuns.slice().sort(byTodo)] : []),
  ];
}

// A todo has one saved position. Keep its units together when filling time chunks.
function fillFreeChunks(runs: UnitRun[]): UnitRun[][] {
  if (sumMinutes(runs) <= groupCap(countBossUnits(runs))) return [runs];
  const byTodoId = new Map<string, UnitRun[]>();
  for (const run of runs) {
    const grouped = byTodoId.get(run.todoId);
    if (grouped) grouped.push(run);
    else byTodoId.set(run.todoId, [run]);
  }
  const groups = [...byTodoId.values()].map((units) => ({ units, minutes: sumMinutes(units), bosses: countBossUnits(units) }));
  const chunks: typeof groups = [];
  for (const group of groups.sort((a, b) => b.minutes - a.minutes)) {
    const chunk = chunks.find((part) => part.minutes + group.minutes <= groupCap(part.bosses + group.bosses));
    if (!chunk) {
      chunks.push(group);
      continue;
    }
    chunk.units.push(...group.units);
    chunk.minutes += group.minutes;
    chunk.bosses += group.bosses;
  }
  return chunks.map((chunk) => chunk.units);
}

function finish(
  characters: CharacterRuns[], packings: Packing[][], items: readonly DopingItem[],
  ranges?: ReadonlyMap<string, PinRange>, mustDos?: MustDos, packFreeRuns = false,
): Plan {
  const required = activeItems(items);
  const ordered = characters.flatMap(({ characterId }, index) => {
    const parts = packings[index].flatMap(packingParts);
    const runs = parts.flat();
    if (!runs.length) return [];
    return [{
      characterId, parts, minutes: sumMinutes(runs), meso: sumMeso(runs), level: topLevel(runs.filter(isOpener)),
    }];
  }).sort((a, b) => comparePinRanges(ranges?.get(a.characterId), ranges?.get(b.characterId)) ||
    b.level - a.level || b.meso - a.meso);

  let minutes = 0;
  let transitionMinutes = 0;
  const warnings: Plan["warnings"] = [];
  const segments = ordered.map(({ characterId, parts, minutes: runMinutes, meso }, index): Segment => {
    if (index) minutes += SWITCH_MINUTES;
    const startMinute = minutes + transitionMinutes;
    minutes += runMinutes;
    let start = startMinute;
    const expires = required.map(() => -Infinity);
    const orderedParts: SegmentPart[] = [];
    const blocks: Block[] = [];
    const freeRuns: UnitRun[] = [];
    for (const part of parts) {
      if (!part.some(isOpener)) {
        const chunks = packFreeRuns ? fillFreeChunks(part) : [part];
        const previous = orderedParts.at(-1);
        if (!packFreeRuns && previous && !previous.block) previous.runs.push(...part);
        else for (const chunk of chunks) orderedParts.push({ runs: [...chunk] });
        freeRuns.push(...chunks.flat());
        start += sumMinutes(part);
        continue;
      }
      const runs = orderBlock(part, required, expires, start);
      if (mustDos) runs.sort((a, b) => mustDoRank(mustDos[a.todoId]) - mustDoRank(mustDos[b.todoId]));
      const duration = sumMinutes(runs);
      const metrics = blockFillMetrics(runs, duration);
      if (metrics.underfilled) warnings.push({ kind: "underfilled-block", characterId, fill: metrics.fill });
      walkRuns(runs, required, expires, start);
      start += duration;
      const blockTransitions = transitionMinutesFor(runs);
      const block: Block = {
        runs, level: topLevel(runs) as BlockLevel, minutes: duration,
        transitionMinutes: blockTransitions, slackMinutes: blockTransitions,
        ...metrics,
      };
      blocks.push(block);
      orderedParts.push({ runs, block });
    }
    const segmentTransitions = segmentTransitionMinutes(orderedParts);
    transitionMinutes += segmentTransitions;
    return {
      characterId, startMinute, minutes: runMinutes, transitionMinutes: segmentTransitions, slackMinutes: segmentTransitions,
      meso, blocks, freeRuns, parts: orderedParts,
    };
  });

  if (!segments.length) {
    const shortest = characters.flatMap(({ runs }) => runs).reduce<UnitRun | undefined>(
      (best, run) => !best || run.unitMinutes < best.unitMinutes ? run : best, undefined,
    );
    if (shortest) warnings.push({ kind: "shortest-run", title: shortest.title ?? shortest.todoId, minutes: shortest.unitMinutes });
  }
  return { segments, minutes, transitionMinutes, meso: segments.reduce((sum, segment) => sum + segment.meso, 0), warnings };
}

export function arrange(runs: readonly Run[], items: readonly DopingItem[]): Plan {
  const characters = groupRuns(runs.map(batchBoss));
  return finish(characters, characters.map(({ runs }) => [packOwn(runs)]), items);
}

type Recommendation = {
  packings: Packing[];
  pinnedFills: Map<UnitRun[], BlockFill>;
  blocks: BlockPick[];
  free: PickedRuns;
  missions: UnitRun[];
};

const fitBudget = (minutes: number) => Math.min(MAX_BUDGET_MINUTES, Math.max(0, Math.floor(minutes)));
const runOrder = (characters: CharacterRuns[]) => new Map(
  characters.flatMap(({ runs }) => runs).map((run, index) => [run, index]),
);

// A saved todo has one position and block. Keep its selected units together.
function batchRuns(runs: UnitRun[], kind: "boss" | "mission"): UnitRun[] {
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

function recommendPackings(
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
      pinnedFills.set(block, fill);
      takeBlockRuns(runs, [...fill.same.runs, ...fill.lower.runs]);
      budget -= fill.same.minutes + fill.lower.minutes;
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
      if (!runs.has(opener) || opener.unitMinutes > available) continue;
      const fill = chooseBlockFill([opener], [...runs], available - opener.unitMinutes, order, true);
      if (!fill.filled) continue;
      const picked = [opener, ...fill.same.runs, ...fill.lower.runs];
      packing.blocks.push(batchRuns(picked, "mission"));
      // A counted todo must save at one position. Check that batching it keeps each new block qualified.
      if (batchSelectedBosses(packing).blocks.some((block) => blockFillMetrics(block, sumMinutes(block)).underfilled)) {
        packing.blocks.pop();
        continue;
      }
      blocks.push({ opener, ...fill });
      takeBlockRuns(runs, picked);
      budget -= opener.unitMinutes + fill.same.minutes + fill.lower.minutes + switchCost(characterId);
      started.add(characterId);
      opened = true;
      break;
    }
    if (!opened) break;
  }

  const free = chooseFree(characters.map(({ characterId }) => {
    const { runs, packing } = remaining.get(characterId)!;
    Object.assign(packing, batchSelectedBosses(packing));
    const inBlocks = new Set(packing.blocks.flat().filter((run) => run.kind !== "mission").map((run) => run.todoId));
    return { characterId, runs: [...runs].filter((run) => !inBlocks.has(run.todoId)) };
  }), budget, started, exact, order);
  for (const run of free.runs) {
    const { characterId } = run;
    remaining.get(characterId)!.packing.freeRuns.push(run);
    budget -= run.unitMinutes + switchCost(characterId);
    started.add(characterId);
  }

  const counters = characters.flatMap(({ runs }) => {
    const counts = new Map<string, number>();
    const missions = runs.filter((run) => run.kind === "mission");
    for (const run of missions) counts.set(run.todoId, (counts.get(run.todoId) ?? 0) + 1);
    return missions.map((run) => ({ run, count: counts.get(run.todoId)! }));
  }).sort((a, b) => a.count - b.count);
  const missions: UnitRun[] = [];
  for (const { run } of counters) {
    const { characterId } = run;
    const cost = run.unitMinutes + switchCost(characterId);
    if (inBlockMissions.has(run.todoId) || cost > budget) continue;
    remaining.get(characterId)!.packing.freeRuns.push(run);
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

function limitRecommendedUnits(run: Run): Run {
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

export const mustDoCandidates = (runs: readonly Run[], characterId: string): Run[] =>
  runs.filter((run) => run.characterId === characterId && run.kind === "boss" && run.units > 0 && run.unitMinutes > 0);

function batchBoss(run: Run): Run {
  if (run.kind === "mission" || run.units <= 1) return run;
  return { ...run, units: 1, batchUnits: run.units, unitMinutes: run.unitMinutes * run.units, mesoPerUnit: run.mesoPerUnit * run.units };
}

const FIRST = 0;
const MIDDLE = 1;
const LAST = 2;
export const mustDoRank = (position: MustDoPosition | null | undefined): number =>
  position === "first" ? FIRST : position === "last" ? LAST : MIDDLE;

type PinRange = { first: number; last: number };
const MIDDLE_RANGE = { first: MIDDLE, last: MIDDLE };

function comparePinRanges(a = MIDDLE_RANGE, b = MIDDLE_RANGE): number {
  return a.first - b.first || a.last - b.last;
}

function rangesFor(runs: readonly Run[], mustDos: MustDos): Map<string, PinRange> {
  const ranges = new Map<string, PinRange>();
  for (const run of runs) {
    const rank = mustDoRank(mustDos[run.todoId]);
    const range = ranges.get(run.characterId);
    if (range) {
      range.first = Math.min(range.first, rank);
      range.last = Math.max(range.last, rank);
    } else ranges.set(run.characterId, { first: rank, last: rank });
  }
  return ranges;
}

function pinRangesConflict(a: PinRange, b: PinRange): boolean {
  return a.first < b.last && b.first < a.last;
}

function conflictingCharacters(ranges: ReadonlyMap<string, PinRange>): string[] {
  return [...ranges].filter(([id, range]) =>
    [...ranges].some(([otherId, other]) => id !== otherId && pinRangesConflict(range, other))).map(([id]) => id);
}

function packingRuns(packing: Packing): UnitRun[] {
  return [...packing.blocks.flat(), ...packing.freeRuns];
}

function compareRecommendations(a: Recommendation, b: Recommendation, order: RunOrder): number {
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
  const requiredMinutes = fixed.reduce((sum, run) => sum + run.units * run.unitMinutes, 0) + (ranges.size - 1) * SWITCH_MINUTES;
  const budget = fitBudget(minutes);
  if (requiredMinutes > budget) return { ok: false, requiredMinutes };

  const characters = groupRuns(fixed);
  const pinned = new Map(characters.map(({ characterId, runs }) => [characterId, [FIRST, MIDDLE, LAST].map((rank) =>
    packOwn(runs.filter((run) => mustDoRank(mustDos[run.todoId]) === rank), !manual))]));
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
