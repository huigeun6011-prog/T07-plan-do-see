import { validateRunDate, ValidationError } from "../validate";
import { DATE_OVERRIDES, GROUP_EXCLUSIONS, OBSERVATION_RANGE, RULE_CHANGE_DATE } from "./record";

export type ObservationRange = { from: string; to: string };
type Version = { id: string; date: string; created_at: Date };
type Pick = {
  plan_id: string;
  todo_id: string;
  block_no: number | null;
  planned_minutes: number;
  title: string;
  character_id: string | null;
};
type Run = {
  todo_id: string;
  run_date: string;
  started_at: Date | null;
  ended_at: Date | null;
  actual_seconds: number | null;
  done: boolean;
  use_yn: "Y" | "N";
};
export type ObservationRows = { versions: Version[]; picks: Pick[]; runs: Run[] };

const EXCLUSION_LABELS = {
  "not run": "미실행",
  incomplete: "미완료",
  "no timestamps": "시간 기록 없음",
} as const;
type Exclusion = { code: keyof typeof EXCLUSION_LABELS | "manual exclusion"; label: string };
type Group = {
  label: string;
  bosses: string[];
  planned: number;
  actual: number | null;
  overtime: number | null;
  source: "DB" | "수동";
  exclusion?: Exclusion;
};

export function parseObservationRange(query: { from?: unknown; to?: unknown }): ObservationRange {
  try {
    const from = validateRunDate(query.from);
    const to = validateRunDate(query.to);
    if (from <= to) return { from, to };
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error;
  }
  return OBSERVATION_RANGE;
}

function indexBy<T, K>(items: T[], key: (item: T) => K): Map<K, T[]> {
  const indexed = new Map<K, T[]>();
  for (const item of items) {
    const existing = indexed.get(key(item));
    if (existing) existing.push(item);
    else indexed.set(key(item), [item]);
  }
  return indexed;
}

function startTime(run: Run): number | undefined {
  if (run.started_at) return run.started_at.getTime();
  if (run.ended_at && run.actual_seconds !== null) return run.ended_at.getTime() - run.actual_seconds * 1000;
}

function endTime(run: Run): number | undefined {
  if (run.ended_at) return run.ended_at.getTime();
  if (run.started_at && run.actual_seconds !== null) return run.started_at.getTime() + run.actual_seconds * 1000;
}

function duration(runs: Run[]): number | null {
  if (runs.length === 1 && runs[0].actual_seconds !== null) return runs[0].actual_seconds;
  const starts = runs.flatMap((run) => startTime(run) ?? []);
  const ends = runs.flatMap((run) => endTime(run) ?? []);
  if (starts.length !== runs.length || ends.length !== runs.length) return null;
  return (Math.max(...ends) - Math.min(...starts)) / 1000;
}

function assessGroup(date: string, picks: Pick[], runs: Run[], label: string): Group {
  const planned = picks.reduce((sum, pick) => sum + pick.planned_minutes * 60, 0);
  const group: Group = { label, bosses: picks.map((pick) => pick.title), planned, actual: null, overtime: null, source: "DB" };
  const correction = GROUP_EXCLUSIONS.find((rule) => rule.date === date &&
    picks.some((pick) => pick.title.includes(rule.titlePart)));
  if (correction) return { ...group, source: "수동", exclusion: { code: "manual exclusion", label: correction.reason } };

  const cleared = runs.filter((run) => run.done);
  const actual = cleared.length === picks.length ? duration(cleared) : null;
  if (actual !== null) return { ...group, actual, overtime: Math.max(0, actual - planned) };

  const code = runs.length === 0 ? "not run" : cleared.length < picks.length ? "incomplete" : "no timestamps";
  return { ...group, exclusion: { code, label: EXCLUSION_LABELS[code] } };
}

function databaseGroups(date: string, versions: Version[], picksByPlan: Map<string, Pick[]>, runs: Run[]): Group[] {
  const ordered = [...versions].sort((a, b) => a.created_at.getTime() - b.created_at.getTime());
  const activeRuns = new Map(runs.filter((run) => run.use_yn === "Y").map((run) => [run.todo_id, run]));
  const seen = new Set<string>();
  const characters = new Map<string | null, number>();
  const groups: Group[] = [];

  for (const version of ordered) {
    const picks = picksByPlan.get(version.id) ?? [];
    for (const block of indexBy(picks.filter((pick) => pick.block_no !== null), (pick) => pick.block_no).values()) {
      const ids = block.map((pick) => pick.todo_id).sort();
      const key = ids.join(",");
      if (seen.has(key)) continue;
      const matches = ids.flatMap((id) => activeRuns.get(id) ?? []);
      const starts = matches.filter((run) => run.done).flatMap((run) => run.started_at?.getTime() ?? []);
      if (starts.length > 0) {
        const first = Math.min(...starts);
        const applicable = ordered.findLast((candidate) => candidate.created_at.getTime() <= first);
        if (applicable !== version) continue;
      }
      // Unstarted or untimed blocks have no version cutoff. Keep the first recorded plan for their todo set.
      seen.add(key);
      const character = block[0].character_id;
      if (!characters.has(character)) characters.set(character, characters.size + 1);
      groups.push(assessGroup(date, block, matches, `캐릭터 ${characters.get(character)}`));
    }
  }
  return groups;
}

function summarize(groups: Group[]) {
  let count = 0;
  let totalMilliseconds = 0;
  for (const { overtime } of groups) {
    if (overtime === null) continue;
    count++;
    totalMilliseconds += Math.round(overtime * 1000);
  }
  const meanTenths = count ? Math.round(totalMilliseconds / (100 * count)) : null;
  return { count, total: totalMilliseconds / 1000, mean: meanTenths === null ? null : (meanTenths / 10).toFixed(1) };
}

export function computeObservation(range: ObservationRange, rows: ObservationRows) {
  const versionsByDate = indexBy(rows.versions, (version) => version.date);
  const picksByPlan = indexBy(rows.picks, (pick) => pick.plan_id);
  const runsByDate = indexBy(rows.runs, (run) => run.run_date);
  const days = [];
  const last = new Date(`${range.to}T00:00:00Z`);
  for (const day = new Date(`${range.from}T00:00:00Z`); day <= last; day.setUTCDate(day.getUTCDate() + 1)) {
    const date = day.toISOString().slice(0, 10);
    const override = DATE_OVERRIDES[date as keyof typeof DATE_OVERRIDES];
    const groups: Group[] = override
      ? override.groups.map((group) => ({
        ...group, bosses: [], overtime: Math.max(0, group.actual - group.planned), source: "수동",
      }))
      : databaseGroups(date, versionsByDate.get(date) ?? [], picksByPlan, runsByDate.get(date) ?? []);
    days.push({ date, groups, note: override?.note, summary: summarize(groups) });
  }
  return {
    days,
    before: summarize(days.filter((day) => day.date < RULE_CHANGE_DATE).flatMap((day) => day.groups)),
    after: summarize(days.filter((day) => day.date >= RULE_CHANGE_DATE).flatMap((day) => day.groups)),
    all: summarize(days.flatMap((day) => day.groups)),
  };
}
