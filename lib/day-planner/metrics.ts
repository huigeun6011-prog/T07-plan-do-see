import { DAY_PLAN } from "../limits";
import type { Level, Run, Segment, SegmentPart, UnitRun } from "./types";

const { BLOCK_MINUTES, MULTI_BOSS_BLOCK, MIN_BLOCK_FILL, SWITCH_MINUTES } = DAY_PLAN;

// Todo ids are numeric strings: compare as numbers ("278" before "2619"); other strings fall back to text order.
export const byTodo = (a: Run, b: Run) =>
  Number(a.todoId) - Number(b.todoId) || (a.todoId < b.todoId ? -1 : a.todoId > b.todoId ? 1 : 0);
export const byLongest = (a: UnitRun, b: UnitRun) => b.unitMinutes - a.unitMinutes || byTodo(a, b);
export const sumMinutes = (runs: readonly UnitRun[]) => runs.reduce((sum, run) => sum + run.unitMinutes, 0);
export const sumMeso = (runs: readonly UnitRun[]) => runs.reduce((sum, run) => sum + run.mesoPerUnit, 0);
export const isHigh = (run: UnitRun) => run.level > 1;
export const isOpener = (run: UnitRun) => run.kind !== "mission" && isHigh(run);
export const topLevel = (runs: readonly UnitRun[]) => runs.reduce<Level>((top, run) => run.level > top ? run.level : top, 1);
export const largestHigh = (runs: readonly UnitRun[]) => runs.reduce((longest, run) => isOpener(run) ? Math.max(longest, run.unitMinutes) : longest, 0);
export const bossUnits = (run: UnitRun) => run.kind === "mission" ? 0 : run.batchUnits ?? 1;
export const countBossUnits = (runs: readonly UnitRun[]) => runs.reduce((count, run) => count + bossUnits(run), 0);
export const baseBlockCount = (longest: number) => Math.max(1, Math.ceil(longest / BLOCK_MINUTES));
export const groupCap = (bossCount: number, baseCapacity = BLOCK_MINUTES) =>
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

export function segmentParts(segment: Segment): SegmentPart[] {
  return segment.parts ?? [
    ...segment.blocks.map((block) => ({ runs: block.runs, block })),
    ...(segment.freeRuns.length ? [{ runs: segment.freeRuns }] : []),
  ];
}
