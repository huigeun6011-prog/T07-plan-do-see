import { minutesFromActiveSeconds } from "../run-minutes";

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
