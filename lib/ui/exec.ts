import type { DayPlanPick } from "../../db/day-plan";
import type { WeekTodo } from "../../db/week";
import { minutesFromActiveSeconds, minutesFromTimes } from "../run-minutes";
import type { Draft, TodoDraft } from "./draft";

export type Stopwatch = {
  status: "running" | "paused" | "finished";
  startedAt: number;
  changedAt: number;
  elapsedMs: number;
};

export function stopwatchElapsed(timer: Stopwatch | undefined, now: number): number {
  if (!timer) return 0;
  return timer.elapsedMs + (timer.status === "running" ? Math.max(0, now - timer.changedAt) : 0);
}

export function toggleStopwatch(timer: Stopwatch | undefined, now: number): Stopwatch {
  if (!timer) {
    return { status: "running", startedAt: now, changedAt: now, elapsedMs: 0 };
  }
  if (timer.status === "finished") return timer;
  return {
    ...timer,
    status: timer.status === "running" ? "paused" : "running",
    changedAt: Math.max(now, timer.changedAt),
    elapsedMs: stopwatchElapsed(timer, now),
  };
}

export function stopwatchView(timer: Stopwatch | undefined, now: number, plannedMinutes: number) {
  const elapsed = stopwatchElapsed(timer, now);
  const seconds = Math.floor(elapsed / 1000);
  const time = [Math.floor(seconds / 60), seconds % 60].map((n) => String(n).padStart(2, "0")).join(":");
  const late = minutesFromActiveSeconds(seconds) > plannedMinutes;
  const status = timer?.status ?? "idle";
  const tone = status === "finished" && late ? "finished-late" : status === "running" && late ? "late" : status;
  return { time, tone };
}

export function finishStopwatch(timer: Stopwatch | undefined, now: number) {
  if (!timer) return undefined;
  const startedAt = new Date(timer.startedAt).toISOString();
  const stop = timer.status === "running" ? Math.max(now, timer.changedAt) : timer.changedAt;
  const endedAt = new Date(stop).toISOString();
  const elapsedMs = stopwatchElapsed(timer, now);
  // Timestamps span pauses. The server rounds the active seconds for minute totals.
  const seconds = Math.floor(elapsedMs / 1000);
  return {
    timer: timer.status === "finished" ? timer : { ...timer, status: "finished" as const, changedAt: stop, elapsedMs },
    patch: { startedAt, endedAt, seconds },
  };
}

// ---- the execution list of a confirmed plan --------------------------------------------------------

// `15 → 12 (−3)`: expected, actual, and the difference. Faster is just a number (no problem color, no tolerance).
export function diffText(expected: number, actual: number | null): string {
  if (actual === null) return "";
  const diff = actual - expected;
  return `${expected} → ${actual} (${diff === 0 ? "0" : diff < 0 ? `−${-diff}` : `+${diff}`})`;
}

// A typed number wins; else the start/stop times; else what the server recorded today.
export function actualMinutes(a: { typed?: number | null; startedAt?: string | null; endedAt?: string | null; recorded: number | null }): number | null {
  if (a.typed !== undefined && a.typed !== null) return a.typed;
  const derived = minutesFromTimes(a.startedAt, a.endedAt);
  if (derived !== null) return derived;
  return a.recorded;
}

// The minutes recorded today for a todo (the week data only keeps the latest run's minutes).
export const recordedToday = (t: Pick<WeekTodo, "last_run_date" | "last_run_minutes">, today: string): number | null =>
  t.last_run_date === today ? t.last_run_minutes : null;

// The typed field: empty removes the draft value (the times derive it), digits set it, anything else is ignored.
export function parseMinutesInput(text: string): number | undefined | "ignore" {
  const t = text.trim();
  if (t === "") return undefined;
  if (!/^\d{1,5}$/.test(t)) return "ignore";
  return Math.min(10000, Number(t));
}

// ▶ stores the start only (a restart drops an old stop); × clears both.
export const startPatch = (now: Date): TodoDraft => ({ startedAt: now.toISOString(), endedAt: undefined });
export const clearTimesPatch = (): TodoDraft => ({ startedAt: null, endedAt: null });

// ■ stores the stop and marks the pick done: the check for a plain todo, today's units up to the plan's for a counter.
export function stopPatch(now: Date, todo: Pick<WeekTodo, "target_count" | "is_done" | "today_units" | "other_days_units">, pick: Pick<DayPlanPick, "units_before" | "planned_units">): TodoDraft {
  const patch: TodoDraft = { endedAt: now.toISOString() };
  if (todo.target_count === 1) {
    if (!todo.is_done) patch.done = true;
  } else {
    const units = Math.min(todo.target_count - todo.other_days_units, pick.units_before + pick.planned_units);
    if (units > todo.today_units) patch.units = units;
  }
  return patch;
}

export type TimerState = "idle" | "running" | "stopped";
export const timerState = (t: TodoDraft | undefined): TimerState => (t?.startedAt && !t.endedAt ? "running" : t?.startedAt && t.endedAt ? "stopped" : "idle");

// The reason shown for a not-done pick: the typed draft text, else the saved one.
export function reasonText(draft: Draft, todoId: string, saved: string | null): string {
  const m = draft.pickMiss?.[todoId];
  return m ? (m.reason ?? "") : (saved ?? "");
}

// Typing a reason: empty means clear (null).
export const withReason = (draft: Draft, planId: string, todoId: string, text: string): Draft => ({
  ...draft, pickMiss: { ...draft.pickMiss, [todoId]: { planId, reason: text.trim() === "" ? null : text.slice(0, 200) } },
});
