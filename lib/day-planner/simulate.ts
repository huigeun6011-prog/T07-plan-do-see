import { DOPING_LEVELS } from "../doping";
import type { DopingItem } from "../doping-items";
import { DAY_PLAN } from "../limits";
import { byLongest, isHigh, isOpener, segmentParts, sumMinutes } from "./metrics";
import type { DrinkStep, Level, Segment, UnitRun } from "./types";

const { BLOCK_MINUTES, UNKNOWN_ITEM_MINUTES, MAX_BLOCK_PERMUTATION_RUNS } = DAY_PLAN;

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
  const expires = required.map(() => -Infinity);
  let start = segment.startMinute;
  for (const { runs, block } of segmentParts(segment)) {
    walkRuns(runs, required, expires, start, (minute, item) => steps.push({ minute, item }), !!block);
    start += sumMinutes(runs);
  }
  return steps.sort((a, b) => a.minute - b.minute);
}

export function orderBlock(runs: readonly UnitRun[], items: ActiveItem[], expires: number[], start: number): UnitRun[] {
  const sorted = runs.slice().sort((a, b) => b.level - a.level || Number(isOpener(b)) - Number(isOpener(a)) || byLongest(a, b));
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
      const byId = byLongest(order[i], best[i]);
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
