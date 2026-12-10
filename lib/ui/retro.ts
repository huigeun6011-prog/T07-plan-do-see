import type { Change } from "../changes";
import type { LatestClosedWeekRetro, WeekRetroCandidate, WeekRetroChips, WeekRetroRow, WeekRetroTodo, WeeklyRetro } from "../../db/weekly-retro";
import { RETRO_OVERLAY_TEXT, RETRO_TEXT } from "./retro-text";

export const DRILL_VALUES = ["all", "done", "blocked", "late", "time"] as const;
export type DrillValue = (typeof DRILL_VALUES)[number];

// The weeks come newest first: "previous" is the older neighbour, "next" the newer one.
export function weekNeighbors(weekIds: readonly string[], selected: string): { prev: string | null; next: string | null } {
  const i = weekIds.indexOf(selected);
  if (i < 0) return { prev: null, next: null };
  return { prev: weekIds[i + 1] ?? null, next: i > 0 ? weekIds[i - 1] : null };
}

// ---- the question on the first visit after a week ------------------------------------------------

export type RetroOverlayGroup = {
  characterId: string | null;
  characterName: string | null;
  characterColor: string | null;
  jobKey: string | null;
  rows: WeekRetroTodo[];
};
export type RetroOverlay = {
  plan: WeeklyRetro["plan"];
  decision: WeeklyRetro["decision"];
  canDecide: boolean;
  decisionRows: (WeekRetroCandidate & { entryVersionId: string })[];
  chips: WeekRetroChips;
  neighbors: { prev: string | null; next: string | null }; // the older and the newer weekly plan
  groups: RetroOverlayGroup[];
};
export type RetroBell = LatestClosedWeekRetro;

// Only offer whole-minute changes to active registrations.
export const decisionRows = <T extends WeekRetroCandidate>(rows: readonly T[]): (T & { entryVersionId: string })[] =>
  rows.filter((r): r is T & { entryVersionId: string } => r.entryVersionId !== null
    && r.canUpdateRegistration && r.registrationDiffMinutes !== null
    && Math.abs(r.registrationDiffMinutes) >= 1 && r.actualMinutesPerUnit !== null);

export function matchesRetroDrill(row: WeekRetroTodo, drill: DrillValue): boolean {
  if (drill === "all") return true;
  if (drill === "time") return row.status === "undone" || (row.diffMinutes !== null && row.diffMinutes !== 0);
  return row[drill];
}

export const clampMinutes = (n: number): number => Math.min(10000, Math.max(1, Math.round(n) || 1));

// ---- the overlay -------------------------------------------------------------------------------------

export const signed = (n: number): string => (n === 0 ? "0" : n < 0 ? `−${-n}` : `+${n}`);

export type Tone = "late" | "fast" | "blocked" | "";
// Slower than registered is red, faster is blue, equal has no color.
export const minutesTone = (diff: number | null): Tone => (!diff ? "" : diff > 0 ? "late" : "fast");

export const countUnfinished = (groups: readonly RetroOverlayGroup[]): number =>
  groups.reduce((count, group) => count + group.rows.filter((row) => row.status === "undone").length, 0);

export function chipText(chips: WeekRetroChips, key: DrillValue, unfinished: number): string {
  const { minutes, count } = RETRO_OVERLAY_TEXT;
  return key === "time" ? `${signed(chips.time)}${minutes} / ${unfinished}${count}` : `${chips[key]}${count}`;
}

export function timeChipDetails(groups: readonly RetroOverlayGroup[]): string {
  let expected = 0;
  let actual = 0;
  for (const group of groups) {
    for (const row of group.rows) {
      if (row.diffMinutes === null) continue;
      expected += row.expectedMinutes ?? 0;
      actual += row.actualMinutes ?? 0;
    }
  }
  const { minutes, expected: expectedLabel, actual: actualLabel } = RETRO_OVERLAY_TEXT;
  return `${expectedLabel} ${expected}${minutes} → ${actualLabel} ${actual}${minutes}`;
}

// What sits under a tile: `완료`, `막힘` (not finished), `+4분` (late, red), `−3분` (fast, blue); a counter shows `3/7`.
// `막힘` is for weekly not-done rows and for monthly rows that missed the month end (`blocked`); partial month progress is not a block.
type LineRow = Pick<WeekRetroTodo, "status" | "diffMinutes" | "unitsDone" | "unitsTarget" | "periodKind" | "blocked">;
export function rowLine(row: LineRow, drill: DrillValue = "all"): { text: string; tone: Tone } {
  const diff = row.diffMinutes === null ? "" : `${signed(row.diffMinutes)}${RETRO_OVERLAY_TEXT.minutes}`;
  const blocked = row.periodKind === "monthly" ? row.blocked : true; // for a not-done row
  if (row.unitsTarget > 1) {
    const done = Math.min(row.unitsDone, row.unitsTarget);
    const count = `${done}/${row.unitsTarget}`;
    if (drill === "time" && done === row.unitsTarget && row.diffMinutes) {
      return { text: `${count} ${diff}`, tone: minutesTone(row.diffMinutes) };
    }
    return { text: count, tone: done < row.unitsTarget && row.blocked ? "blocked" : "" };
  }
  switch (row.status) {
    case "late": return { text: diff, tone: "late" };
    case "early": return { text: diff, tone: "fast" };
    case "undone": return blocked ? { text: RETRO_OVERLAY_TEXT.blocked, tone: "blocked" } : { text: "", tone: "" };
    default: return { text: RETRO_OVERLAY_TEXT.done, tone: "" };
  }
}

// Finished on plan or untimed rows fade; late, fast and unfinished ones stay at full strength.
export const isFaded = (row: Pick<WeekRetroTodo, "status" | "done" | "unitsDone" | "unitsTarget">): boolean => {
  const finished = row.unitsTarget > 1 ? row.unitsDone >= row.unitsTarget : row.done;
  return finished && row.status !== "late" && row.status !== "early";
};

// A chip hides rows and then the groups left empty.
export const filterGroups = (groups: readonly RetroOverlayGroup[], drill: DrillValue): RetroOverlayGroup[] =>
  groups.map((g) => ({ ...g, rows: g.rows.filter((r) => matchesRetroDrill(r, drill)) })).filter((g) => g.rows.length > 0);

// Rows to ask about, grouped by character (first appearance order).
export function groupCandidates<T extends WeekRetroCandidate>(rows: readonly T[]): { characterId: string; characterName: string | null; characterColor: string | null; rows: T[] }[] {
  const out = new Map<string, { characterId: string; characterName: string | null; characterColor: string | null; rows: T[] }>();
  for (const r of rows) {
    const g = out.get(r.characterId) ?? { characterId: r.characterId, characterName: r.characterName, characterColor: r.characterColor, rows: [] };
    g.rows.push(r);
    out.set(r.characterId, g);
  }
  return [...out.values()];
}

// One decision unit: applied or not, the minutes it would change to, the registered minutes it is compared with, and the recommendation.
export type OverlayChoice = { on: boolean; minutes: number; base: number; recommended: number };
// Every unit starts applied, at last week's actual minutes per unit (the recommendation).
export const overlayChoices = (rows: readonly WeekRetroCandidate[]): Record<string, OverlayChoice> =>
  Object.fromEntries(rows.map((r) => {
    const recommended = clampMinutes(r.actualMinutesPerUnit ?? 1);
    return [r.entryId, { on: true, minutes: recommended, base: r.registeredMinutes ?? 0, recommended }];
  }));
// A unit counts (and is sent) only when it is applied and its minutes differ from the registered ones.
const changed = (c: OverlayChoice): boolean => c.on && clampMinutes(c.minutes) !== c.base;
export const appliedCount = (choices: Record<string, OverlayChoice>, entryIds: readonly string[]): number =>
  entryIds.filter((id) => choices[id] && changed(choices[id])).length;
// `적용` sends the changed units only; an empty list (nothing changed, or `넘기기`) just marks the week decided.
export const overlayChanges = (choices: Record<string, OverlayChoice>, rows: RetroOverlay["decisionRows"]): Extract<Change, { op: "retro.decide" }>["changes"] =>
  rows.flatMap(({ entryId, entryVersionId }) => {
    const choice = choices[entryId];
    return changed(choice) ? [{ entryId, entryVersionId, minutes: clampMinutes(choice.minutes) }] : [];
  });
// `추천으로 되돌리기` is only useful when the value differs from the recommendation.
export const canRestore = (c: OverlayChoice): boolean => c.minutes !== c.recommended;

// The measured time as `mm:ss.s` (minutes may pass 59), rounded to a tenth of a second.
export function exactText(ms: number): string {
  const tenths = Math.round(Math.max(0, ms) / 100);
  const m = Math.floor(tenths / 600);
  const s = Math.floor((tenths % 600) / 10);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${tenths % 10}`;
}
// Red when the measured time is longer than the registered minutes, green when it is not.
export const pillTone = (ms: number, registeredMinutes: number | null): "late" | "ok" => (registeredMinutes !== null && ms > registeredMinutes * 60000 ? "late" : "ok");

export const FACE_PATH = "/maple/job-faces";
export const faceSrc = (jobKey: string | null): string | null => (jobKey ? `${FACE_PATH}/${encodeURIComponent(jobKey)}.webp` : null);
export const faceLetters = (name: string | null): string => [...(name ?? "").trim()].slice(0, 2).join("");
