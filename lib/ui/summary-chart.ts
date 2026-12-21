import type { Cubes, PeriodSummary, WeekSummary } from "../week-summary";
import { defaultCharacterColor } from "./boss-cell";

export const RING_R = 82;
export const RING_C = 2 * Math.PI * RING_R;

export const pct = (done: number, items: number): number => (items > 0 ? Math.min(1, done / items) : 0);
export const ringOffset = (p: number): number => RING_C * (1 - p);
export const remainingMinutes = (t: { totalMinutes: number; doneMinutes: number }): number => Math.max(0, Math.round(t.totalMinutes - t.doneMinutes));
export const remainingMeso = (t: { confirmedMeso: number; earnedMeso: number }): number => Math.max(0, t.confirmedMeso - t.earnedMeso);
export const minutes = (n: number): string => `${Math.round(n)}분`;

// Width in % of the track for a value on one absolute scale: exactly proportional, no minimum length.
export function bar(value: number, scale: number): { width: string } {
  return { width: `${scale > 0 ? Math.min(100, (value / scale) * 100) : 0}%` };
}

// Inner layer relative to its outer bar.
export function inner(part: number, whole: number): { width: string } {
  return { width: `${whole > 0 ? Math.min(100, (part / whole) * 100) : 0}%` };
}

export const ticks = (scale: number, reverse = false): number[] => (reverse ? [scale, scale / 2, 0] : [0, scale / 2, scale]);
export const cubeTotal = (c: Cubes): number => c.gold + c.silver + c.bronze;

// Sections gold, silver, bronze; the divider only between two sections that both have a value.
export function cubeSections(c: Cubes): { key: keyof Cubes; width: string; divider: boolean }[] {
  const sum = cubeTotal(c);
  let seen = false;
  return (["gold", "silver", "bronze"] as const).map((key) => {
    const has = c[key] > 0;
    const out = { key, width: `${sum ? (c[key] / sum) * 100 : 0}%`, divider: has && seen };
    if (has) seen = true;
    return out;
  });
}

// Character color by id: its own color, else a pastel by position in the given list (home and edit use the same rule).
export function colorsByPosition(list: { id: string; color: string | null }[]): Map<string, string> {
  return new Map(list.map((c, i) => [c.id, c.color ?? defaultCharacterColor(i)]));
}

// One table for home cards, summary and edit cards: every character in registration order, a saved color wins.
export const allCharacterColors = (chars: readonly { id: string; color: string | null }[]): Map<string, string> => colorsByPosition([...chars]);

export const rowColor = (colors: Map<string, string>, c: PeriodSummary["characters"][number]): string | undefined => colors.get(c.characterId);

// Card header gauge: what is left of each period for one character and the share of the minutes already done.
export type CharacterTime = { weekly: number; monthly: number; totalWeekly: number; totalMonthly: number; hasMonthly: boolean; percent: number };
export function characterTime(summary: WeekSummary, characterId: string): CharacterTime {
  const w = summary.weekly.characters.find((c) => c.characterId === characterId);
  const m = summary.monthly.characters.find((c) => c.characterId === characterId);
  const total = (w?.totalMinutes ?? 0) + (m?.totalMinutes ?? 0);
  const weekly = w ? remainingMinutes(w) : 0, monthly = m ? remainingMinutes(m) : 0;
  return { weekly, monthly, totalWeekly: Math.round(w?.totalMinutes ?? 0), totalMonthly: Math.round(m?.totalMinutes ?? 0), hasMonthly: (m?.totalMinutes ?? 0) > 0, percent: total > 0 ? Math.round(((total - weekly - monthly) / total) * 100) : 100 };
}
