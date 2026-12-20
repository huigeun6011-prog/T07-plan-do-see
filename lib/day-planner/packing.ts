import { DAY_PLAN } from "../limits";
import { baseBlockCount, bossUnits, byLongest, byTodo, countBossUnits, groupCap, isHigh, isOpener, largestHigh, sumMinutes, topLevel } from "./metrics";
import type { CharacterRuns, Packing, UnitRun } from "./types";

const { BLOCK_MINUTES, MULTI_BOSS_BLOCK, MIN_BLOCK_FILL, SWITCH_MINUTES } = DAY_PLAN;

export type PickedRuns = { runs: UnitRun[]; minutes: number; meso: number };
export type BlockFill = {
  same: PickedRuns;
  lower: PickedRuns;
  filled: boolean;
};
export type BlockPick = BlockFill & { opener: UnitRun };
export type RunOrder = ReadonlyMap<UnitRun, number>;
type FreePick = PickedRuns & { cost: number };

const emptyPick: PickedRuns = { runs: [], minutes: 0, meso: 0 };
export const byOpener = (a: UnitRun, b: UnitRun) => b.level - a.level || b.unitMinutes - a.unitMinutes;

export function compareRunOrder(a: readonly UnitRun[], b: readonly UnitRun[], order: RunOrder): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) return (order.get(a[i]) ?? Infinity) - (order.get(b[i]) ?? Infinity);
  }
  return 0;
}

// At equal minutes the pick holding the longer bosses wins: the longest boss that fits goes in first.
function compareLongest(a: readonly UnitRun[], b: readonly UnitRun[]): number {
  const x = a.slice().sort(byLongest);
  const y = b.slice().sort(byLongest);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i].unitMinutes !== y[i].unitMinutes) return y[i].unitMinutes - x[i].unitMinutes;
  }
  return 0;
}

export function comparePicks(a: PickedRuns, b: PickedRuns, order: RunOrder): number {
  // With equal run minutes, comparing meso also compares meso per minute.
  return b.minutes - a.minutes || compareLongest(a.runs, b.runs) || b.meso - a.meso || compareRunOrder(a.runs, b.runs, order);
}

function subsetChoices(
  runs: readonly UnitRun[], budget: number, exact: boolean, order: RunOrder,
  reserveWith: (selected: readonly UnitRun[]) => number,
): FreePick[] {
  if (!runs.length) return [];
  const reserved = reserveWith([]);
  const reserveFor = (selected: readonly UnitRun[]) => reserveWith(selected) - reserved;
  const choices = new Map<number, FreePick>();
  function keep(pick: FreePick) {
    const previous = choices.get(pick.cost);
    if (!previous || comparePicks(pick, previous, order) < 0) choices.set(pick.cost, pick);
  }

  if (!exact) {
    const sorted = runs.slice().sort((a, b) => b.unitMinutes - a.unitMinutes ||
      b.mesoPerUnit - a.mesoPerUnit || order.get(a)! - order.get(b)!);
    for (let limit = 0; limit <= budget; limit++) {
      let minutes = 0;
      let meso = 0;
      const selected = new Set<UnitRun>();
      for (const run of sorted) {
        if (minutes + run.unitMinutes > limit + reserved) continue;
        selected.add(run);
        if (minutes + run.unitMinutes + reserveFor([...selected]) > limit) {
          selected.delete(run);
          continue;
        }
        minutes += run.unitMinutes;
        meso += run.mesoPerUnit;
      }
      keep({ minutes, meso, runs: runs.filter((run) => selected.has(run)), cost: minutes + reserveFor([...selected]) });
    }
    return [...choices.values()];
  }

  const size = 1 << runs.length;
  const minutes = new Float64Array(size);
  const meso = new Float64Array(size);
  for (let mask = 1; mask < size; mask++) {
    const bit = mask & -mask;
    const rest = mask ^ bit;
    const run = runs[31 - Math.clz32(bit)];
    minutes[mask] = minutes[rest] + run.unitMinutes;
    meso[mask] = meso[rest] + run.mesoPerUnit;
    if (minutes[mask] > budget + reserved) continue;
    const selected = runs.filter((_, index) => mask & (1 << index));
    const cost = minutes[mask] + reserveFor(selected);
    if (cost <= budget) keep({ runs: selected, minutes: minutes[mask], meso: meso[mask], cost });
  }
  return [...choices.values()];
}

function compareFills(a: BlockFill, b: BlockFill, order: RunOrder): number {
  return b.same.minutes - a.same.minutes || compareLongest(a.same.runs, b.same.runs) || comparePicks(a.lower, b.lower, order) ||
    compareRunOrder(a.same.runs, b.same.runs, order);
}

export function compareBlocks(a: BlockPick, b: BlockPick, order: RunOrder): number {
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

export function chooseBlockFill(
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
      const extraReserve = groupReserve(bosses + sameBosses + lowerBosses) - groupReserve(bosses);
      if (fill > slack || fill + extraReserve > budget || used + fill > filledCapacity) continue;
      const pick = { same: samePick, lower: lowerPick, filled: used + fill >= filledCapacity * MIN_BLOCK_FILL };
      if (requireMinimum && !pick.filled) continue;
      if ((requireMinimum && !best.filled) || compareFills(pick, best, order) < 0) best = pick;
    }
  }
  return best;
}

export function chooseFree(
  characters: (CharacterRuns & { reserveWith: (selected: readonly UnitRun[]) => number })[],
  budget: number, entered: ReadonlySet<string>,
  exact: ReadonlySet<string>, order: RunOrder,
): PickedRuns {
  // Index the frontier by budget cost, including switches, and score it by boss minutes.
  let byCost = new Map<number, PickedRuns>();
  for (const { characterId, runs, reserveWith } of characters) {
    const choices = subsetChoices(runs.filter((run) => !isHigh(run)), budget, exact.has(characterId), order, reserveWith);
    const next = new Map(byCost);
    for (const [cost, previous] of [[0, emptyPick] as const, ...byCost]) {
      const switchCost = !entered.has(characterId) && (entered.size || previous.runs.length) ? SWITCH_MINUTES : 0;
      for (const choice of choices) {
        if (!choice.runs.length) continue;
        const totalCost = cost + choice.cost + switchCost;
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

export function packOwn(runs: readonly UnitRun[], recommended = false, fillMissions = false): Packing {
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

export function packingParts({ blocks, freeRuns }: Packing): UnitRun[][] {
  return [
    ...blocks.slice().sort((a, b) => topLevel(b) - topLevel(a)),
    ...(freeRuns.length ? [freeRuns.slice().sort(byLongest)] : []),
  ];
}

// A todo has one saved position. Keep its units together when filling time chunks.
export function fillFreeChunks(runs: UnitRun[]): UnitRun[][] {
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

export function packingRuns(packing: Packing): UnitRun[] {
  return [...packing.blocks.flat(), ...packing.freeRuns];
}

export const groupReserve = (bossCount: number) => BLOCK_MINUTES - groupCap(bossCount);
export const runGroupReserve = (runs: readonly UnitRun[]) => groupReserve(countBossUnits(runs));

export function freeReserve(runs: readonly UnitRun[]): number {
  const bosses = countBossUnits(runs);
  if (bosses < MULTI_BOSS_BLOCK.MIN_BOSSES) return 0;
  if (sumMinutes(runs) <= groupCap(bosses)) return groupReserve(bosses);
  // Match the todo order used before finish() divides the free runs into chunks.
  return fillFreeChunks(runs.slice().sort(byTodo)).reduce((sum, chunk) => sum + runGroupReserve(chunk), 0);
}

export function packingReserve({ blocks, freeRuns }: Packing): number {
  return blocks.reduce((sum, block) => sum + runGroupReserve(block), freeReserve(freeRuns));
}

export function withPinnedPackings(
  [first, middle, last]: readonly Packing[], optional?: Packing,
  fillBlock: (block: UnitRun[]) => UnitRun[] = (block) => block,
): Packing[] {
  const boundary = first.blocks.at(-1);
  const filled = boundary && fillBlock(boundary);
  // If the first block reaches into the middle, all first pins must precede its fill.
  const before = filled && filled !== boundary
    ? [{ ...first, blocks: first.blocks.slice(0, -1) }, { blocks: [filled], freeRuns: [] }]
    : [first];
  return [
    ...before, { ...middle, blocks: middle.blocks.map(fillBlock) }, ...(optional ? [optional] : []),
    { ...last, blocks: last.blocks.map(fillBlock) },
  ];
}

export function joinPinnedFreeParts(parts: UnitRun[][]): UnitRun[][] {
  const joined: UnitRun[][] = [];
  let free: UnitRun[] | undefined;
  for (const part of parts) {
    if (part.some(isOpener)) {
      joined.push(part);
      free = undefined;
    } else {
      if (!free) joined.push(free = []);
      free.push(...part);
    }
  }
  return joined;
}

export function orderedFreeGroups(runs: readonly UnitRun[]) {
  const groups: { runs: UnitRun[]; reserve: number }[] = [];
  let minutes = 0;
  let bosses = 0;
  for (const run of runs) {
    let group = groups.at(-1);
    const nextMinutes = minutes + run.unitMinutes;
    const nextBosses = bosses + bossUnits(run);
    if (!group || nextMinutes > groupCap(nextBosses)) {
      // Charge a reserve when it is what pushes a run out of the current stretch.
      // Otherwise three bosses totaling exactly 30 could escape it by splitting 2 + 1.
      if (group && nextMinutes <= BLOCK_MINUTES) group.reserve = groupReserve(nextBosses);
      group = { runs: [], reserve: 0 };
      groups.push(group);
      minutes = 0;
      bosses = 0;
    }
    group.runs.push(run);
    minutes += run.unitMinutes;
    bosses += bossUnits(run);
    group.reserve = groupReserve(bosses);
  }
  return groups;
}

export function pinnedPartsReserve(parts: UnitRun[][]): number {
  return joinPinnedFreeParts(parts).reduce((reserve, part) =>
    reserve + (part.some(isOpener) ? runGroupReserve(part) :
      orderedFreeGroups(part).reduce((sum, group) => sum + group.reserve, 0)), 0);
}
