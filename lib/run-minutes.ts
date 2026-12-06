const MINUTE = 60_000;

export const minutesFromActiveSeconds = (seconds: number): number => Math.min(10000, Math.max(1, Math.round(seconds / 60)));

// Whole minutes between two instants, half-up (30 s and above rounds up); a run is never 0 minutes, so 0-30 s counts as 1.
// Null when either time is missing/invalid or the end is before the start. One rule for the browser and the server.
export function minutesFromTimes(startedAt: string | Date | null | undefined, endedAt: string | Date | null | undefined): number | null {
  if (!startedAt || !endedAt) return null;
  const ms = new Date(endedAt).getTime() - new Date(startedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  return Math.max(1, Math.round(ms / MINUTE));
}

// Whole minutes saved against the expectation (0 when the run took as long or longer, or the numbers are missing).
export const fasterBy = (expected: number, actual: number | null): number => (actual !== null && actual <= expected - 1 ? expected - actual : 0);
