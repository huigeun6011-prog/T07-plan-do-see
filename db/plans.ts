import type { OwnerId } from "./owner";
import type { SqlClient } from "./client";
import { formatDeadline, nextPeriod, periodFor, todaySeoul } from "../lib/time";
import {
  type EventPlanInput, type PeriodKind, type PlanEditInput, type PlanFields, type PlanKind,
  validateDate, validateId, validatePeriodKind, validatePlanDates, validatePlanFields,
  validatePlanKind, ValidationError,
} from "../lib/validate";

export type PlanRow = PlanFields & {
  id: string;
  root_id: string;
  period_kind: PlanKind;
  budget_minutes: number | null;
  pick_source: "recommended" | "own" | null;
  starts_at: Date;
  ends_at: Date;
  use_yn: "Y" | "N";
  created_at: Date;
};

export type Plan = Omit<PlanRow, "starts_at" | "ends_at" | "created_at"> & {
  starts_at: string;
  ends_at: string;
  created_at: string;
};
export type PeriodTarget = "current" | "next";
export type PlanEditResult = { id: string } | { conflict: true };

export function serializePlan(row: PlanRow): Plan {
  return {
    id: row.id,
    root_id: row.root_id,
    period_kind: row.period_kind,
    budget_minutes: row.budget_minutes,
    pick_source: row.pick_source,
    title: row.title,
    starts_at: row.starts_at.toISOString(),
    ends_at: row.ends_at.toISOString(),
    priority: row.priority,
    success_criteria: row.success_criteria,
    expected_minutes: row.expected_minutes,
    use_yn: row.use_yn,
    created_at: row.created_at.toISOString(),
  };
}

function periodTitle(kind: PeriodKind, startsAt: Date, endsAt: Date): string {
  const [year, month, day] = todaySeoul(startsAt).split("-").map(Number);
  if (kind === "monthly") return `${year}년 ${month}월 월간`;
  // A midnight deadline is displayed on the last included Seoul day.
  const lastDay = formatDeadline(endsAt).split("(")[0];
  return `${month}/${day}~${lastDay} 주간`;
}

export async function ensurePeriodPlan(
  sql: SqlClient, owner: OwnerId, kind: PeriodKind, now: Date, target: PeriodTarget = "current",
): Promise<Plan> {
  const periodKind = validatePeriodKind(kind);
  const instant = validateDate(now, "now");
  if (target !== "current" && target !== "next") {
    throw new ValidationError("target", "Choose current or next.");
  }
  const { startsAt, endsAt } = target === "current"
    ? periodFor(periodKind, instant)
    : nextPeriod(periodKind, instant);
  const title = periodTitle(periodKind, startsAt, endsAt);
  const successCriteria = "이번 기간의 모든 할 일 완료";

  // Create the first todos from the same registration snapshot as the initial minute total.
  const [inserted] = await sql`
    WITH registrations AS (
      SELECT *, clear_minutes * target_count AS expected_minutes
      FROM entry WHERE owner_id = ${owner} AND use_yn = 'Y' AND period_kind = ${periodKind}
        AND EXISTS (
          SELECT 1 FROM game_character c WHERE c.id = entry.character_id AND c.use_yn = 'Y' AND c.owner_id = ${owner}
        )
      ORDER BY id FOR SHARE
    ), n AS (
      SELECT nextval(pg_get_serial_sequence('plan', 'id')) AS id
    ), new_plan AS (
      INSERT INTO plan (owner_id, id, root_id, period_kind, title, starts_at, ends_at, success_criteria, expected_minutes)
      SELECT ${owner}, n.id, n.id, ${periodKind}, ${title}, ${startsAt}, ${endsAt}, ${successCriteria},
             (SELECT COALESCE(sum(expected_minutes), 0)::int FROM registrations)
      FROM n
      WHERE NOT EXISTS (
        SELECT 1 FROM plan WHERE owner_id = ${owner} AND period_kind = ${periodKind} AND starts_at = ${startsAt} AND use_yn = 'Y'
      )
      ON CONFLICT (owner_id, period_kind, starts_at) WHERE use_yn = 'Y' AND period_kind <> 'event'
      DO NOTHING
      RETURNING *
    ), initial_todos AS (
      INSERT INTO todo (owner_id, plan_id, entry_id, entry_version_id, title, note, character_id, due_at, tags, expected_minutes, target_count)
      SELECT p.owner_id, p.root_id, e.root_id, e.id, e.title, e.memo, e.character_id, p.ends_at, e.tags,
             e.expected_minutes, e.target_count
      FROM new_plan p CROSS JOIN registrations e
      ON CONFLICT (plan_id, entry_id) DO NOTHING
    )
    SELECT * FROM new_plan
  ` as PlanRow[];
  if (inserted) return serializePlan(inserted);

  // A separate statement sees a concurrent winner that was invisible to the insert's snapshot.
  const [current] = await sql`
    SELECT * FROM plan WHERE owner_id = ${owner} AND period_kind = ${periodKind} AND starts_at = ${startsAt} AND use_yn = 'Y'
  ` as PlanRow[];
  if (!current) throw new Error("Could not find the current period plan.");
  return serializePlan(current);
}

export async function generateTodos(sql: SqlClient, owner: OwnerId, planRootId: string): Promise<void> {
  const root = validateId(planRootId, "plan_id");
  const [plan] = await sql`
    WITH current_plan AS (
      SELECT owner_id, root_id, period_kind, ends_at FROM plan
      WHERE owner_id = ${owner} AND root_id = ${root} AND use_yn = 'Y'
    ), eligible AS (
      SELECT p.owner_id AS plan_owner, p.root_id AS plan_id, p.ends_at, e.*
      FROM current_plan p JOIN entry e ON e.period_kind = p.period_kind
      WHERE p.period_kind IN ('weekly','monthly') AND e.owner_id = ${owner} AND e.use_yn = 'Y'
        AND EXISTS (
          SELECT 1 FROM game_character c WHERE c.id = e.character_id AND c.use_yn = 'Y' AND c.owner_id = ${owner}
        )
      ORDER BY e.id FOR SHARE OF e
    ), generated AS (
      INSERT INTO todo (owner_id, plan_id, entry_id, entry_version_id, title, note, character_id, due_at, tags, expected_minutes, target_count)
      SELECT plan_owner, plan_id, root_id, id, title, memo, character_id, ends_at, tags,
             clear_minutes * target_count, target_count
      FROM eligible
      ON CONFLICT (plan_id, entry_id) DO NOTHING
    )
    SELECT period_kind FROM current_plan
  `;
  if (!plan) throw new ValidationError("plan_id", "Choose a current plan.");
  if (plan.period_kind === "event") {
    throw new ValidationError("plan_id", "Event plans do not generate todos.");
  }
  if (plan.period_kind === "daily") {
    throw new ValidationError("plan_id", "Daily plans select existing todos.");
  }
}

export async function ensureCurrentPlans(sql: SqlClient, owner: OwnerId, now: Date): Promise<{ weekly: Plan; monthly: Plan }> {
  const instant = validateDate(now, "now");
  const weeklyStart = periodFor("weekly", instant).startsAt;
  const monthlyStart = periodFor("monthly", instant).startsAt;
  const current = await sql`
    SELECT p.*, EXISTS (
      SELECT 1 FROM entry e
      JOIN game_character c ON c.id = e.character_id AND c.use_yn = 'Y' AND c.owner_id = ${owner}
      WHERE e.owner_id = ${owner} AND e.period_kind = p.period_kind AND e.use_yn = 'Y'
        AND NOT EXISTS (
          -- A soft-deleted todo still occupies its unique (plan_id, entry_id) slot.
          SELECT 1 FROM todo t WHERE t.owner_id = ${owner} AND t.plan_id = p.root_id AND t.entry_id = e.root_id
        )
    ) AS needs_todos
    FROM plan p
    WHERE p.owner_id = ${owner} AND p.use_yn = 'Y' AND (
      (p.period_kind = 'weekly' AND p.starts_at = ${weeklyStart}) OR
      (p.period_kind = 'monthly' AND p.starts_at = ${monthlyStart})
    )
  ` as (PlanRow & { needs_todos: boolean })[];

  async function ensure(kind: PeriodKind): Promise<Plan> {
    const row = current.find((plan) => plan.period_kind === kind);
    if (row && !row.needs_todos) return serializePlan(row);

    const plan = row ? serializePlan(row) : await ensurePeriodPlan(sql, owner, kind, instant);
    // After plan creation or a concurrent win, catch registrations added since the initial snapshot.
    await generateTodos(sql, owner, plan.root_id);
    return plan;
  }

  const [weekly, monthly] = await Promise.all([
    ensure("weekly"),
    ensure("monthly"),
  ]);
  return { weekly, monthly };
}

export async function createEventPlan(sql: SqlClient, owner: OwnerId, input: EventPlanInput): Promise<Plan> {
  const plan = validatePlanFields(input);
  const { starts_at, ends_at } = validatePlanDates(input.starts_at, input.ends_at);
  const [row] = await sql`
    WITH n AS (SELECT nextval(pg_get_serial_sequence('plan', 'id')) AS id)
    INSERT INTO plan (owner_id, id, root_id, period_kind, title, starts_at, ends_at, priority, success_criteria, expected_minutes)
    SELECT ${owner}, n.id, n.id, 'event', ${plan.title}, ${starts_at}, ${ends_at},
           ${plan.priority}, ${plan.success_criteria}, ${plan.expected_minutes}
    FROM n
    RETURNING *
  ` as PlanRow[];
  return serializePlan(row);
}

export async function editPlan(
  sql: SqlClient, owner: OwnerId, rootId: string, expectedVersionId: string, input: PlanEditInput,
): Promise<PlanEditResult> {
  const root = validateId(rootId, "root_id");
  const version = validateId(expectedVersionId, "id");
  const plan = validatePlanFields(input);
  const current = await getPlan(sql, owner, root);
  if (!current || current.id !== version) return { conflict: true };
  if (current.period_kind === "daily") {
    throw new ValidationError("plan_id", "A confirmed daily plan cannot be edited.");
  }

  const { starts_at, ends_at } = validatePlanDates(
    input.starts_at === undefined ? new Date(current.starts_at) : input.starts_at,
    input.ends_at === undefined ? new Date(current.ends_at) : input.ends_at,
  );
  if (current.period_kind !== "event") {
    if (starts_at.toISOString() !== current.starts_at) {
      throw new ValidationError("starts_at", "Keep the start of a recurring plan.");
    }
    if (ends_at.toISOString() !== current.ends_at) {
      throw new ValidationError("ends_at", "Keep the end of a recurring plan.");
    }
  }

  const [, inserted] = await sql.transaction((tx) => [
    tx`
      WITH retired AS (
        UPDATE plan SET use_yn = 'N'
        WHERE owner_id = ${owner} AND root_id = ${root} AND id = ${version} AND use_yn = 'Y'
        RETURNING id
      )
      SELECT set_config('pds.plan_retired', (SELECT count(*)::text FROM retired), true)
    `,
    tx`
      INSERT INTO plan (owner_id, root_id, period_kind, title, starts_at, ends_at, priority, success_criteria, expected_minutes)
      SELECT ${owner}, ${root}, ${current.period_kind}, ${plan.title}, ${starts_at}, ${ends_at}, ${plan.priority},
             ${plan.success_criteria}, ${plan.expected_minutes}
      WHERE current_setting('pds.plan_retired', true) = '1'
        AND NOT EXISTS (SELECT 1 FROM plan WHERE owner_id = ${owner} AND root_id = ${root} AND use_yn = 'Y')
      RETURNING id
    `,
  ]);
  const [row] = inserted as { id: string }[];
  return row ? { id: row.id } : { conflict: true };
}

export async function getPlan(sql: SqlClient, owner: OwnerId, rootId: string): Promise<Plan | null> {
  const root = validateId(rootId, "root_id");
  const [row] = await sql`SELECT * FROM plan WHERE owner_id = ${owner} AND root_id = ${root} AND use_yn = 'Y'` as PlanRow[];
  return row ? serializePlan(row) : null;
}

export async function getPlanHistory(sql: SqlClient, owner: OwnerId, rootId: string): Promise<Plan[]> {
  const root = validateId(rootId, "root_id");
  const rows = await sql`SELECT * FROM plan WHERE owner_id = ${owner} AND root_id = ${root} ORDER BY id` as PlanRow[];
  return rows.map(serializePlan);
}

export async function listPlans(
  sql: SqlClient, owner: OwnerId, filters: { kind?: PlanKind; endedBefore?: Date } = {},
): Promise<Plan[]> {
  const kind = filters.kind === undefined ? null : validatePlanKind(filters.kind);
  const endedBefore = filters.endedBefore === undefined ? null : validateDate(filters.endedBefore, "endedBefore");
  const rows = await sql`
    SELECT * FROM plan
    WHERE owner_id = ${owner} AND use_yn = 'Y'
      AND (${kind}::text IS NULL OR period_kind = ${kind})
      AND (${endedBefore}::timestamptz IS NULL OR ends_at < ${endedBefore})
    ORDER BY starts_at DESC, id
  ` as PlanRow[];
  return rows.map(serializePlan);
}
