import type { OwnerId } from "./owner";
import type { Change } from "../lib/changes";
import { todaySeoul } from "../lib/time";
import { validateClearMinutes, validateDate, validateId, ValidationError } from "../lib/validate";
import type { SqlClient } from "./client";
import { CURRENT_WEEKLY_BOSS_SQL } from "./entry-limits";
import { getRetro, type Retro } from "./retro";
import { RETRO_TEXT } from "../lib/ui/retro-text";

type DecisionChange = Extract<Change, { op: "retro.decide" }>["changes"][number];
export type WeekRetroDecision = {
  decidedAt: string;
  changes: (Omit<DecisionChange, "entryVersionId"> & { previousMinutes: number | null; title: string })[];
};

export type WeekRetroStatus = "late" | "early" | "on-time" | "untimed" | "undone";
export type WeekRetroTodo = {
  todoId: string;
  entryId: string | null;
  entryVersionId: string | null;
  characterId: string | null;
  characterName: string | null;
  characterColor: string | null;
  title: string;
  isBoss: boolean;
  targetCount: number;
  periodKind: "weekly" | "monthly";
  unitsDone: number;
  unitsTarget: number;
  expectedMinutes: number | null;
  actualMinutes: number | null;
  diffMinutes: number | null;
  status: WeekRetroStatus;
  registeredMinutes: number | null;
  actualMinutesPerUnit: number | null;
  exactMs: number | null;
  registrationDiffMinutes: number | null;
  missReason: string | null;
  runReasons: string[];
  canUpdateRegistration: boolean;
  done: boolean;
  late: boolean;
  blocked: boolean;
};

// The old home card reads this field until the overlay replaces it.
export type WeekRetroCandidate = WeekRetroTodo & { entryId: string; characterId: string };
export type WeekRetroRow = WeekRetroCandidate & { suggestedMinutes: number | null };
export type WeekRetroChips = { all: number; done: number; late: number; blocked: number; time: number };
export type WeeklyRetro = Retro & {
  rows: WeekRetroRow[];
  allRows: WeekRetroTodo[];
  chips: WeekRetroChips;
  decision: WeekRetroDecision | null;
};
export type LatestClosedWeekRetro = { planId: string; undecided: boolean };

const BOSS_SQL = `t.entry_id IS NOT NULL AND t.character_id IS NOT NULL AND
  ('boss' = ANY(t.tags) OR NOT ('mission' = ANY(t.tags)))`;
// Both summaries restrict their input to active, completed runs.
const RUN_TOTALS_SQL = `sum(r.actual_minutes) AS actual, COALESCE(sum(r.units), 0) AS done_units,
    COALESCE(sum(r.units) FILTER (WHERE r.actual_minutes IS NOT NULL), 0) AS timed_units`;
// Shared by weekly detail, pending lookup and decision validation.
const RUN_SUMMARY_SQL = `JOIN LATERAL (
  SELECT ${RUN_TOTALS_SQL},
    CASE WHEN count(*) = 1 AND sum(r.units) = 1
      THEN trunc(EXTRACT(EPOCH FROM max(r.ended_at - r.started_at)) * 1000)::bigint
    END AS exact_ms,
    COALESCE(array_agg(DISTINCT r.miss_reason ORDER BY r.miss_reason)
      FILTER (WHERE r.miss_reason IS NOT NULL), ARRAY[]::text[]) AS reasons
  FROM run_record r
  WHERE r.todo_id = t.id AND r.owner_id = t.owner_id AND r.use_yn = 'Y' AND r.done
    AND r.run_date >= (p.starts_at AT TIME ZONE 'Asia/Seoul')::date
    AND r.run_date < (p.ends_at AT TIME ZONE 'Asia/Seoul')::date
) r ON true`;
const TIMED_CLEAR_SQL = "r.done_units >= t.target_count AND r.timed_units = r.done_units";
const COMPARABLE_SQL = `(${TIMED_CLEAR_SQL} AND t.expected_minutes IS NOT NULL)`;
const COMPARABLE_DIFF_SQL = `CASE WHEN ${COMPARABLE_SQL} THEN r.actual - t.expected_minutes END`;
const ACTUAL_PER_UNIT_SQL = "round(r.actual::numeric / NULLIF(r.timed_units, 0))::int";
// Judge a past run against its snapshot, but offer changes against the active registration.
// For a retired boss, keep its snapshot comparison available to the legacy pending card.
const REGISTERED_PER_UNIT_SQL = "CASE WHEN e.id IS NOT NULL THEN e.clear_minutes ELSE round(t.expected_minutes::numeric / t.target_count)::int END";
const REGISTRATION_DIFF_SQL = `(${ACTUAL_PER_UNIT_SQL} - (${REGISTERED_PER_UNIT_SQL}))`;
const HAS_DIFF_SQL = `(${TIMED_CLEAR_SQL} AND abs(${REGISTRATION_DIFF_SQL}) >= 1)`;
const CURRENT_BOSS_MATCH_SQL = `e.root_id = t.entry_id AND e.owner_id = t.owner_id AND e.title = t.title AND e.character_id = t.character_id
  AND ${CURRENT_WEEKLY_BOSS_SQL}`;

type RetroTodoRecord = Omit<WeekRetroTodo, "actualMinutes" | "diffMinutes" | "exactMs" | "status"> & {
  exactMs: string | null;
  actualMinutes: string | null;
  diffMinutes: string | null;
  completed: boolean;
};

function presentTodo(record: RetroTodoRecord): WeekRetroTodo {
  const { completed, actualMinutes, diffMinutes, exactMs, ...row } = record;
  const diff = diffMinutes === null ? null : Number(diffMinutes);
  return {
    ...row, actualMinutes: actualMinutes === null ? null : Number(actualMinutes), diffMinutes: diff,
    exactMs: exactMs === null ? null : Number(exactMs),
    status: !completed ? "undone" : diff === null ? "untimed" : diff > 0 ? "late" : diff < 0 ? "early" : "on-time",
  };
}

function countChips(rows: readonly WeekRetroTodo[]): WeekRetroChips {
  const chips = { all: rows.length, done: 0, late: 0, blocked: 0, time: 0 };
  for (const row of rows) {
    chips.done += Number(row.done);
    chips.late += Number(row.late);
    chips.blocked += Number(row.blocked);
    if (row.diffMinutes !== null) chips.time += row.diffMinutes;
  }
  return chips;
}

type MonthlyTodoRecord = Pick<RetroTodoRecord,
  "todoId" | "entryId" | "characterId" | "characterName" | "characterColor" | "title" | "isBoss" |
  "unitsDone" | "unitsTarget" | "missReason" | "done" | "blocked" | "expectedMinutes" | "actualMinutes" | "diffMinutes"
>;

async function getMonthlyRetroRows(sql: SqlClient, owner: OwnerId, week: Retro["plan"], now: Date): Promise<WeekRetroTodo[]> {
  const firstDay = todaySeoul(new Date(week.starts_at));
  const nextDay = todaySeoul(new Date(week.ends_at));
  const rows = await sql.query(`
    WITH months AS (
      SELECT m.root_id, (m.starts_at AT TIME ZONE 'Asia/Seoul')::date AS first_day,
        (m.ends_at AT TIME ZONE 'Asia/Seoul')::date AS next_day
      FROM plan m
      WHERE m.owner_id = $6 AND m.use_yn = 'Y' AND m.period_kind = 'monthly' AND m.starts_at < $1 AND m.ends_at > $2
    )
    SELECT t.id AS "todoId", t.entry_id AS "entryId", t.character_id AS "characterId",
      c.name AS "characterName", c.color AS "characterColor", (${BOSS_SQL}) AS "isBoss",
      t.title, r.done_units::int AS "unitsDone", t.target_count AS "unitsTarget", t.miss_reason AS "missReason",
      t.expected_minutes AS "expectedMinutes", r.actual AS "actualMinutes", ${COMPARABLE_DIFF_SQL} AS "diffMinutes",
      r.done_units >= t.target_count AS done,
      (r.done_units < t.target_count AND closes.in_week) AS blocked
    FROM months m JOIN todo t ON t.plan_id = m.root_id AND t.owner_id = $6 AND t.use_yn = 'Y' AND t.character_id IS NOT NULL
    JOIN game_character c ON c.id = t.character_id AND c.owner_id = t.owner_id
    CROSS JOIN LATERAL (
      SELECT (m.next_day - 1 >= $3::date AND m.next_day - 1 < $4::date
        AND m.next_day <= $5::date) AS in_week
    ) closes
    -- Compare the whole month's progress through the end of the reviewed week against the snapshot.
    CROSS JOIN LATERAL (
      SELECT ${RUN_TOTALS_SQL},
        COALESCE(bool_or(r.run_date >= $3::date), false) AS happened_in_week
      FROM run_record r
      WHERE r.todo_id = t.id AND r.owner_id = t.owner_id AND r.use_yn = 'Y' AND r.done
        AND r.run_date >= m.first_day AND r.run_date < LEAST(m.next_day, $4::date)
    ) r
    -- Month-end misses belong only to the week containing this plan's last Seoul date.
    WHERE r.happened_in_week OR (closes.in_week AND r.done_units < t.target_count)
    ORDER BY c.sort_order, t.character_id, t.id
  `, [week.ends_at, week.starts_at, firstDay, nextDay, todaySeoul(now), owner]) as MonthlyTodoRecord[];
  return rows.map((row) => presentTodo({
    ...row, periodKind: "monthly", targetCount: row.unitsTarget, completed: row.done,
    entryVersionId: null,
    registeredMinutes: null, actualMinutesPerUnit: null, exactMs: null, registrationDiffMinutes: null,
    runReasons: [], canUpdateRegistration: false, late: false,
  }));
}

export async function getWeeklyRetro(sql: SqlClient, owner: OwnerId, planId: string, now: Date): Promise<WeeklyRetro | null> {
  const retro = await getRetro(sql, owner, planId, now);
  if (!retro || retro.plan.period_kind !== "weekly") return null;
  const [[header], records, monthly] = await Promise.all([
    sql`SELECT retro_decision FROM plan WHERE id = ${retro.plan.root_id} AND owner_id = ${owner}`,
    // The overlay marks delayed clears as late and unfinished rows with a reason as blocked.
    // Keep the generic retro counters for the existing standalone page.
    sql.query(`
      SELECT t.id AS "todoId", t.entry_id AS "entryId", e.id::text AS "entryVersionId",
        t.character_id AS "characterId", c.name AS "characterName", c.color AS "characterColor",
        (${BOSS_SQL}) AS "isBoss", t.title, p.period_kind AS "periodKind",
        r.done_units::int AS "unitsDone", t.target_count AS "unitsTarget", t.target_count AS "targetCount",
        t.expected_minutes AS "expectedMinutes", r.actual AS "actualMinutes",
        ${COMPARABLE_DIFF_SQL} AS "diffMinutes",
        r.done_units >= t.target_count AS completed,
        ${REGISTERED_PER_UNIT_SQL} AS "registeredMinutes",
        ${ACTUAL_PER_UNIT_SQL} AS "actualMinutesPerUnit",
        CASE WHEN t.target_count = 1 THEN r.exact_ms END AS "exactMs",
        CASE WHEN ${TIMED_CLEAR_SQL} THEN ${REGISTRATION_DIFF_SQL} END AS "registrationDiffMinutes",
        t.miss_reason AS "missReason", r.reasons AS "runReasons",
        (e.id IS NOT NULL AND active_owner.id IS NOT NULL AND COALESCE(${HAS_DIFF_SQL}, false))
          AS "canUpdateRegistration",
        t.is_done AS done, COALESCE(${COMPARABLE_SQL} AND r.actual > t.expected_minutes, false) AS late,
        (NOT t.is_done AND t.blocked) AS blocked
      FROM plan p JOIN todo_state t ON t.plan_id = p.root_id AND t.owner_id = p.owner_id
      LEFT JOIN game_character c ON c.id = t.character_id AND c.owner_id = t.owner_id
      LEFT JOIN entry e ON ${CURRENT_BOSS_MATCH_SQL} AND ${BOSS_SQL}
      LEFT JOIN game_character active_owner ON active_owner.id = e.character_id AND active_owner.owner_id = e.owner_id AND active_owner.use_yn = 'Y'
      ${RUN_SUMMARY_SQL}
      WHERE p.owner_id = $2 AND p.root_id = $1 AND p.use_yn = 'Y' AND p.period_kind = 'weekly'
      ORDER BY c.sort_order, t.character_id, t.id
    `, [planId, owner]) as Promise<RetroTodoRecord[]>,
    getMonthlyRetroRows(sql, owner, retro.plan, now),
  ]);

  const weekly = records.map(presentTodo);
  const allRows = [...weekly, ...monthly];
  const rows = weekly.flatMap((row): WeekRetroRow[] =>
    row.isBoss && row.entryId !== null && row.characterId !== null
      ? [{ ...row, entryId: row.entryId, characterId: row.characterId, suggestedMinutes: row.actualMinutesPerUnit }]
      : []);
  return {
    ...retro, rows, allRows, chips: countChips(allRows),
    decision: header.retro_decision as WeekRetroDecision | null,
  };
}

async function findClosedWeekRetro(
  sql: SqlClient, owner: OwnerId, now: Date, onlyPendingWithDifference: boolean,
): Promise<LatestClosedWeekRetro | null> {
  const instant = validateDate(now, "now");
  const pendingFilter = onlyPendingWithDifference ? `
    AND original.retro_decision IS NULL AND EXISTS (
      SELECT 1 FROM todo t
      LEFT JOIN entry e ON ${CURRENT_BOSS_MATCH_SQL}
      ${RUN_SUMMARY_SQL}
      WHERE t.plan_id = p.root_id AND t.owner_id = p.owner_id AND t.use_yn = 'Y' AND ${BOSS_SQL} AND ${HAS_DIFF_SQL}
    )
  ` : "";
  const [row] = await sql.query(`
    SELECT p.root_id AS "planId", original.retro_decision IS NULL AS undecided
    FROM plan p JOIN plan original ON original.id = p.root_id AND original.owner_id = p.owner_id
    WHERE p.owner_id = $2 AND p.use_yn = 'Y' AND p.period_kind = 'weekly' AND p.ends_at <= $1
    ${pendingFilter}
    ORDER BY p.ends_at DESC, p.id DESC
    LIMIT 1
  `, [instant, owner]);
  return (row ?? null) as LatestClosedWeekRetro | null;
}

export function getLatestClosedWeekRetro(sql: SqlClient, owner: OwnerId, now: Date): Promise<LatestClosedWeekRetro | null> {
  return findClosedWeekRetro(sql, owner, now, false);
}

export async function getPendingWeekRetro(sql: SqlClient, owner: OwnerId, now: Date): Promise<WeeklyRetro | null> {
  const pending = await findClosedWeekRetro(sql, owner, now, true);
  const retro = pending ? await getWeeklyRetro(sql, owner, pending.planId, now) : null;
  return retro && !retro.decision && retro.rows.some((todo) => todo.registrationDiffMinutes !== null && Math.abs(todo.registrationDiffMinutes) >= 1)
    ? retro : null;
}

// Decisions are stored on the source root and can be shown on its immediately following weekly plan.
export async function getWeekRetroImprovement(sql: SqlClient, owner: OwnerId, nextPlanId: string): Promise<WeekRetroDecision | null> {
  const root = validateId(nextPlanId, "plan_id");
  const [row] = await sql`
    SELECT original.retro_decision FROM plan next
    JOIN plan source ON source.ends_at = next.starts_at AND source.owner_id = next.owner_id AND source.period_kind = 'weekly' AND source.use_yn = 'Y'
    JOIN plan original ON original.id = source.root_id AND original.owner_id = source.owner_id
    WHERE next.owner_id = ${owner} AND next.root_id = ${root} AND next.use_yn = 'Y' AND next.period_kind = 'weekly'
  `;
  return (row?.retro_decision ?? null) as WeekRetroDecision | null;
}

export async function decideWeekRetro(sql: SqlClient, owner: OwnerId, planId: string, changes: DecisionChange[], now: Date): Promise<boolean> {
  const root = validateId(planId, "plan_id", RETRO_TEXT.closedPlan);
  const instant = validateDate(now, "now");
  if (!Array.isArray(changes)) throw new ValidationError("changes", RETRO_TEXT.invalidChanges);
  const seen = new Set<string>();
  const requested = changes.map((change) => {
    const entryId = validateId(change?.entryId, "entry_id", RETRO_TEXT.invalidEntry);
    if (seen.has(entryId)) throw new ValidationError("entry_id", RETRO_TEXT.duplicateEntry);
    seen.add(entryId);
    const entryVersionId = validateId(change?.entryVersionId, "entry_version_id", RETRO_TEXT.staleEntry);
    return { entryId, entryVersionId, minutes: validateClearMinutes(change?.minutes) };
  });

  // Lock the original plan row first. The next statement observes the winning decision after a concurrent click.
  const [, [result]] = await sql.transaction((tx) => [
    tx`SELECT id FROM plan WHERE id = ${root} AND owner_id = ${owner} FOR UPDATE`,
    tx`
      WITH source AS (
        SELECT p.*, original.retro_decision AS saved_decision
        FROM plan p JOIN plan original ON original.id = p.root_id AND original.owner_id = p.owner_id
        WHERE p.owner_id = ${owner} AND p.root_id = ${root} AND p.use_yn = 'Y' AND p.period_kind = 'weekly' AND p.ends_at <= ${instant}
      ), locked AS MATERIALIZED (
        SELECT e.id, e.owner_id, e.root_id, e.clear_minutes, e.title, e.character_id, e.use_yn, e.period_kind, e.tags,
          wanted.minutes, e.id = wanted."entryVersionId" AS version_matches
        FROM jsonb_to_recordset(${JSON.stringify(requested)}::jsonb)
          AS wanted("entryId" bigint, "entryVersionId" bigint, minutes int)
        JOIN entry e ON e.root_id = wanted."entryId" AND e.owner_id = ${owner} AND e.use_yn = 'Y'
        WHERE EXISTS (SELECT 1 FROM source WHERE saved_decision IS NULL)
        ORDER BY e.id FOR UPDATE OF e
      ), selected AS MATERIALIZED (
        SELECT e.id, e.root_id, e.clear_minutes, t.title, e.minutes
        FROM source p JOIN todo t ON t.plan_id = p.root_id AND t.owner_id = ${owner} AND t.use_yn = 'Y'
        JOIN locked e ON ${tx.unsafe(CURRENT_BOSS_MATCH_SQL)} AND e.version_matches
        JOIN game_character c ON c.id = e.character_id AND c.owner_id = ${owner} AND c.use_yn = 'Y'
        ${tx.unsafe(RUN_SUMMARY_SQL)}
        WHERE p.saved_decision IS NULL AND ${tx.unsafe(BOSS_SQL)} AND ${tx.unsafe(HAS_DIFF_SQL)}
      ), marked AS (
        UPDATE plan p SET retro_decision = jsonb_build_object(
          'decidedAt', ${instant.toISOString()}::text,
          'changes', COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'entryId', root_id::text, 'title', title, 'previousMinutes', clear_minutes, 'minutes', minutes
          ) ORDER BY root_id) FROM selected), '[]'::jsonb)
        )
        WHERE p.id = ${root} AND p.owner_id = ${owner} AND p.retro_decision IS NULL AND EXISTS (SELECT 1 FROM source)
          AND (SELECT count(*) FROM locked WHERE version_matches) = ${requested.length}
          AND (SELECT count(*) FROM selected) = ${requested.length}
        RETURNING id
      ), retired AS (
        UPDATE entry e SET use_yn = 'N'
        FROM selected s, marked WHERE e.owner_id = ${owner} AND e.id = s.id AND s.clear_minutes IS DISTINCT FROM s.minutes
        RETURNING e.id, s.minutes
      )
      SELECT EXISTS (SELECT 1 FROM source) AS eligible,
        EXISTS (SELECT 1 FROM source WHERE saved_decision IS NOT NULL) AS decided,
        (SELECT count(*) FROM locked WHERE version_matches) <> ${requested.length} AS stale,
        EXISTS (SELECT 1 FROM marked) AS changed,
        set_config('pds.retro_entries', COALESCE((SELECT jsonb_agg(retired)::text FROM retired), '[]'), true)
    `,
    tx`
      INSERT INTO entry (owner_id, root_id, character_id, title, period_kind, clear_minutes,
                         reward_meso, party_size, doping, memo, target_count, tags, sort_order)
      SELECT e.owner_id, e.root_id, e.character_id, e.title, e.period_kind, picked.minutes,
        e.reward_meso, e.party_size, e.doping, e.memo, e.target_count, e.tags, e.sort_order
      FROM jsonb_to_recordset(current_setting('pds.retro_entries')::jsonb) AS picked(id bigint, minutes int)
      JOIN entry e ON e.id = picked.id AND e.owner_id = ${owner}
    `,
    tx`
      SELECT t.id FROM todo t
      JOIN plan p ON p.root_id = t.plan_id AND p.owner_id = ${owner} AND p.use_yn = 'Y' AND p.period_kind = 'weekly'
      JOIN entry old ON old.root_id = t.entry_id AND old.owner_id = ${owner}
      JOIN jsonb_to_recordset(current_setting('pds.retro_entries')::jsonb) AS picked(id bigint, minutes int)
        ON picked.id = old.id
      WHERE t.owner_id = ${owner} AND p.starts_at <= ${instant} AND p.ends_at > ${instant} AND t.use_yn = 'Y'
      ORDER BY t.id FOR UPDATE OF t
    `,
    tx`
      UPDATE todo t SET expected_minutes = e.clear_minutes * t.target_count, entry_version_id = e.id
      FROM plan p, entry e JOIN entry old ON old.root_id = e.root_id AND old.owner_id = ${owner}
      JOIN jsonb_to_recordset(current_setting('pds.retro_entries')::jsonb) AS picked(id bigint, minutes int)
        ON picked.id = old.id
      WHERE t.owner_id = ${owner} AND p.owner_id = ${owner} AND e.owner_id = ${owner}
        AND t.plan_id = p.root_id AND p.use_yn = 'Y' AND p.period_kind = 'weekly'
        AND p.starts_at <= ${instant} AND p.ends_at > ${instant}
        AND t.entry_id = e.root_id AND e.use_yn = 'Y' AND t.use_yn = 'Y'
        AND NOT EXISTS (SELECT 1 FROM run_record r WHERE r.todo_id = t.id AND r.owner_id = t.owner_id AND r.use_yn = 'Y')
    `,
  ], { isolationLevel: "ReadCommitted" });

  if (!result.eligible) throw new ValidationError("plan_id", RETRO_TEXT.closedPlan);
  if (!result.changed && !result.decided) {
    throw new ValidationError("entry_id", result.stale ? RETRO_TEXT.staleEntry : RETRO_TEXT.ineligibleEntry);
  }
  return result.changed === true;
}
