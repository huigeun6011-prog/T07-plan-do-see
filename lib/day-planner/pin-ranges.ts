import type { MustDoPosition, MustDos, Run } from "./types";

export const mustDoCandidates = (runs: readonly Run[], characterId: string): Run[] =>
  runs.filter((run) => run.characterId === characterId && run.kind === "boss" && run.units > 0 && run.unitMinutes > 0);

export const FIRST = 0;
export const MIDDLE = 1;
export const LAST = 2;
export const mustDoRank = (position: MustDoPosition | null | undefined): number =>
  position === "first" ? FIRST : position === "last" ? LAST : MIDDLE;

export type PinRange = { first: number; last: number };
export const MIDDLE_RANGE = { first: MIDDLE, last: MIDDLE };

export function comparePinRanges(a = MIDDLE_RANGE, b = MIDDLE_RANGE): number {
  return a.first - b.first || a.last - b.last;
}

export function rangesFor(runs: readonly Run[], mustDos: MustDos): Map<string, PinRange> {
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

export function pinRangesConflict(a: PinRange, b: PinRange): boolean {
  return a.first < b.last && b.first < a.last;
}

export function conflictingCharacters(ranges: ReadonlyMap<string, PinRange>): string[] {
  return [...ranges].filter(([id, range]) =>
    [...ranges].some(([otherId, other]) => id !== otherId && pinRangesConflict(range, other))).map(([id]) => id);
}
