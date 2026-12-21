import { DOPING_LEVELS } from "../doping";
import type { DopingItem } from "../doping-items";
import { DAY_PLAN } from "../limits";
import { byLongest, isHigh, isOpener, segmentParts, sumMinutes } from "./metrics";
import type { DrinkStep, Level, Segment, UnitRun } from "./types";

const { BLOCK_MINUTES, UNKNOWN_ITEM_MINUTES } = DAY_PLAN;

type ActiveItem = { item: DopingItem; level: Level; duration: number };

export function activeItems(items: readonly DopingItem[]): ActiveItem[] {
  return items.flatMap((item) => {
    if (item.level === null || item.level === "안함") return [];
    const level = (DOPING_LEVELS.indexOf(item.level) + 1) as Level;
    const minutes = item.durationMinutes ?? UNKNOWN_ITEM_MINUTES;
    if (!Number.isFinite(minutes) || minutes <= 0) return [];
    return [{ item, level, duration: level === 1 ? minutes : Math.min(minutes, BLOCK_MINUTES) }];
  });
}

export function walkRuns(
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
  let start = segment.startMinute;
  for (const { runs, block } of segmentParts(segment)) {
    // A new 30-minute block starts a new potion; nothing carries over from the previous block.
    const expires = required.map(() => -Infinity);
    walkRuns(runs, required, expires, start, (minute, item) => steps.push({ minute, item }), !!block);
    start += sumMinutes(runs);
  }
  return steps.sort((a, b) => a.minute - b.minute);
}

// Inside a block: doping level descending, a boss before a mission (a mission never opens a block), minutes descending, then stable todo order.
export function orderBlock(runs: readonly UnitRun[]): UnitRun[] {
  return runs.slice().sort((a, b) => b.level - a.level || Number(isOpener(b)) - Number(isOpener(a)) || byLongest(a, b));
}
