import type { OwnerId } from "./owner";
import type { SqlClient } from "./client";
import { serializePlan, type Plan, type PlanRow } from "./plans";
import { mustDoRank, type MustDoPosition } from "../lib/day-planner";
import { DOPING_LEVELS } from "../lib/doping";
import { DAY_PLAN } from "../lib/limits";
import { parseDeadlineInput, periodFor, todaySeoul } from "../lib/time";
import { validateDate, validateId, validateMissReason, validateRunDate, ValidationError } from "../lib/validate";
import { reorderedDayPicks } from "../lib/ui/day";

export type DayPlanSource = "recommended" | "own";
export type DayPlan = Plan & {
  period_kind: "daily";
  budget_minutes: number;
  pick_source: DayPlanSource;
};

export type DayPlanPickInput = {
  todoId: string;
  position: number;
  plannedUnits: number;
  blockNo?: number | null;
  blockLevel?: 2 | 3 | null;
  mustDo?: MustDoPosition | null;
  sequence?: {
    segment: number;
    characterId: string;
    unitMinutes: number;
    level: 1 | 2 | 3;
    kind: "boss" | "mission";
  };
};

export type ConfirmDayPlanInput = {
  budgetMinutes: number;
  pickSource: DayPlanSource;
  picks: DayPlanPickInput[];
  today?: string;
};

export type ReviseDayPlanInput = ConfirmDayPlanInput & { today: string; expectedVersionId: string };
export type ReorderDayPlanInput = { today: string; expectedVersionId: string; order: string[] };
export type ConfirmDayPlanResult = { plan: DayPlan; alreadyConfirmed?: true };
export type ReviseDayPlanResult = { plan: DayPlan } | { conflict: true };

type DayPlanPickRow = {
  id: string;
  owner_id: OwnerId;
  plan_id: string;
  todo_id: string;
  position: number;
  segment_no: number | null;
  must_do: MustDoPosition | null;
  is_boss: boolean | null;
  block_no: number | null;
  block_level: 2 | 3 | null;
  planned_units: number;
  units_before: number;
  planned_minutes: number;
  doping: string;
  title: string;
  character_id: string | null;
  miss_reason: string | null;
  created_at: Date;
  entry_id: string | null;
  tags: string[];
  done_n: number | null;
  target_count: number | null;
  units_today: number;
};

export type DayPlanPick = Omit<DayPlanPickRow, "created_at" | "owner_id"> & { created_at: string };
export type DayPlanDetail = { plan: DayPlan; picks: DayPlanPick[] };

type DayPlanRow = PlanRow & Pick<DayPlan, "period_kind" | "budget_minutes" | "pick_source">;

const MAX_SQL_INT = 2147483647;
const INVALID_PICKS = "고른 항목이 바뀌었거나 남은 횟수를 넘었습니다. 오늘 계획을 다시 계산하세요.";

function positiveInteger(value: unknown, field: string, max = MAX_SQL_INT): number {
  if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= max) return value;
  throw new ValidationError(field, `Use an integer from 1 to ${max}.`);
}

function serializeDayPlan(row: DayPlanRow): DayPlan {
  return serializePlan(row) as DayPlan;
}

type SequencePick = {
  position: number; segment_no: number | null; preview_character_id: string | null;
  preview_unit_minutes: number | null; preview_level: number | null; is_boss: boolean | null;
  planned_units: number; block_no: number | null; block_level: number | null; must_do: MustDoPosition | null;
};

function validateSequence(picks: SequencePick[]): void {
  if (!picks.some((pick) => pick.segment_no !== null)) return;
  const invalid = () => new ValidationError("picks", INVALID_PICKS);
  const ordered = [...picks].sort((a, b) => a.position - b.position);
  const characters = new Set<string>();
  const blocks = new Map<number, SequencePick[]>();
  for (const [i, pick] of ordered.entries()) {
    const prev = ordered[i - 1];
    const character = pick.preview_character_id;
    if (pick.position !== i + 1 || !pick.segment_no || !character ||
        (prev && mustDoRank(pick.must_do) < mustDoRank(prev.must_do))) throw invalid();
    if (pick.segment_no === prev?.segment_no) {
      if (character !== prev.preview_character_id) throw invalid();
    } else {
      if (pick.segment_no !== (prev?.segment_no ?? 0) + 1 || characters.has(character)) throw invalid();
      characters.add(character);
    }
    if (pick.block_no === null) {
      if (pick.block_level !== null || (pick.is_boss && pick.preview_level !== 1)) throw invalid();
      continue;
    }
    if (pick.block_level === null ? pick.is_boss && pick.preview_level !== 1
      : pick.preview_level! > pick.block_level || (!pick.is_boss && pick.preview_level === 1)) throw invalid();
    const block = blocks.get(pick.block_no);
    if (block) {
      if (prev?.block_no !== pick.block_no || block[0].segment_no !== pick.segment_no ||
          block[0].block_level !== pick.block_level) throw invalid();
      block.push(pick);
    } else blocks.set(pick.block_no, [pick]);
  }
  for (const block of blocks.values()) {
    const used = block.reduce((sum, p) => sum + p.preview_unit_minutes! * p.planned_units, 0);
    if (block[0].block_level === null) {
      if (block.length > 1 && used > DAY_PLAN.BLOCK_MINUTES) throw invalid();
      continue;
    }
    const high = block.filter((p) => p.is_boss && p.preview_level! > 1);
    const lengths = high.map((p) => p.preview_unit_minutes! * p.planned_units);
    const longest = Math.max(0, ...lengths);
    const capacity = Math.ceil(longest / DAY_PLAN.BLOCK_MINUTES) * DAY_PLAN.BLOCK_MINUTES;
    if (Math.max(0, ...high.map((p) => p.preview_level!)) !== block[0].block_level ||
        (longest > DAY_PLAN.BLOCK_MINUTES && high.length > 1) || used > capacity) throw invalid();
  }
}

async function readDayPlan(sql: SqlClient, owner: OwnerId, startsAt: Date): Promise<DayPlan | null> {
  const [row] = await sql`
    SELECT * FROM plan WHERE owner_id = ${owner} AND period_kind = 'daily' AND starts_at = ${startsAt} AND use_yn = 'Y'
  ` as DayPlanRow[];
  return row ? serializeDayPlan(row) : null;
}

async function writeDayPlan(
  sql: SqlClient, owner: OwnerId, input: ConfirmDayPlanInput, now: Date, expectedVersion: string | null,
): Promise<ConfirmDayPlanResult | ReviseDayPlanResult> {
  const instant = validateDate(now, "now");
  const { startsAt, endsAt } = periodFor("daily", instant);
  const day = todaySeoul(instant);
  const [, month, date] = day.split("-").map(Number);
  if ((expectedVersion !== null || input.today !== undefined) && validateRunDate(input.today) !== day) {
    throw new ValidationError("today", "날짜가 바뀌었습니다. 오늘 계획을 다시 열어 주세요.");
  }
  const budget = positiveInteger(input.budgetMinutes, "budget_minutes", DAY_PLAN.MAX_BUDGET_MINUTES);
  const source = input.pickSource;
  if (source !== "own" && source !== "recommended") {
    throw new ValidationError("pick_source", "Choose recommended or own.");
  }
  if (!Array.isArray(input.picks)) throw new ValidationError("picks", "Provide a list of picks.");
  if (expectedVersion === null && input.picks.length === 0) throw new ValidationError("picks", "고른 항목이 없습니다");
  const picks = input.picks.map((pick) => {
    if (!pick || typeof pick !== "object") throw new ValidationError("picks", "Provide valid picks.");
    const level = pick.blockLevel ?? null;
    if (level !== null && level !== 2 && level !== 3) {
      throw new ValidationError("block_level", "Choose block level 2 or 3.");
    }
    const sequence = pick.sequence;
    if (pick.blockNo != null && level === null && !sequence) throw new ValidationError("picks", INVALID_PICKS);
    const mustDo = pick.mustDo ?? null;
    if (mustDo !== null && (mustDo !== "first" && mustDo !== "any" && mustDo !== "last" || !sequence)) {
      throw new ValidationError("picks", INVALID_PICKS);
    }
    if (sequence && (sequence.kind !== "boss" && sequence.kind !== "mission" || ![1, 2, 3].includes(sequence.level))) {
      throw new ValidationError("picks", INVALID_PICKS);
    }
    return {
      todo_id: validateId(pick.todoId, "todo_id"),
      position: positiveInteger(pick.position, "position"),
      planned_units: positiveInteger(pick.plannedUnits, "planned_units"),
      block_no: pick.blockNo == null ? null : positiveInteger(pick.blockNo, "block_no"),
      block_level: level,
      must_do: mustDo,
      segment_no: sequence ? positiveInteger(sequence.segment, "segment_no") : null,
      preview_character_id: sequence ? validateId(sequence.characterId, "character_id") : null,
      preview_unit_minutes: sequence ? positiveInteger(sequence.unitMinutes, "planned_minutes") : null,
      preview_level: sequence?.level ?? null,
      is_boss: sequence ? sequence.kind === "boss" : null,
    };
  });
  if (new Set(picks.map((pick) => pick.todo_id)).size !== picks.length ||
      new Set(picks.map((pick) => pick.position)).size !== picks.length) {
    throw new ValidationError("picks", "Use each todo and position only once.");
  }
  validateSequence(picks);
  const enforceBudget = expectedVersion !== null || source === "recommended" || picks.some((pick) => pick.must_do !== null);

  const [ownedTodos, [checked], [inserted]] = await sql.transaction((tx) => [
    // Run and registration writes use this same todo lock. Read remaining units after the lock.
    tx`SELECT id FROM todo WHERE owner_id = ${owner} AND id = ANY(${picks.map((pick) => pick.todo_id)}::bigint[]) ORDER BY id FOR UPDATE`,
    tx`
      WITH candidates AS (
        SELECT pick.*, t.title, t.character_id, COALESCE(e.doping, 'base') AS doping,
          COALESCE(r.units, 0) AS units_before, t.target_count - t.done_n AS remaining_units,
          t.entry_id IS NOT NULL AND (NOT ('mission' = ANY(t.tags)) OR 'boss' = ANY(t.tags)) AS boss,
          round(COALESCE(t.expected_minutes, 0)::numeric / t.target_count)::bigint AS unit_minutes
        FROM jsonb_to_recordset(${JSON.stringify(picks)}::jsonb) AS pick(
          todo_id bigint, position int, planned_units int, block_no int, block_level smallint,
          must_do text, segment_no int, preview_character_id bigint, preview_unit_minutes int, preview_level int, is_boss boolean
        )
        JOIN todo_state t ON t.id = pick.todo_id AND t.owner_id = ${owner}
        JOIN plan cur ON cur.root_id = t.plan_id AND cur.owner_id = ${owner} AND cur.use_yn = 'Y' AND cur.period_kind IN ('weekly', 'monthly')
        LEFT JOIN entry e ON e.root_id = t.entry_id AND e.owner_id = ${owner} AND e.use_yn = 'Y'
        LEFT JOIN game_character c ON c.id = t.character_id AND c.owner_id = ${owner} AND c.use_yn = 'Y'
        LEFT JOIN run_record r ON r.todo_id = t.id AND r.owner_id = ${owner} AND r.run_date = ${day} AND r.use_yn = 'Y' AND r.done
        WHERE cur.starts_at <= ${instant} AND cur.ends_at > ${instant}
          AND NOT t.is_done AND pick.planned_units <= t.target_count - t.done_n
          AND (t.character_id IS NULL OR c.id IS NOT NULL)
      ), eligible AS (
        SELECT *, unit_minutes * planned_units AS planned_minutes,
          character_id IS DISTINCT FROM lag(character_id, 1, character_id) OVER (ORDER BY position) AS switched,
          row_number() OVER (ORDER BY position) -
            row_number() OVER (PARTITION BY character_id ORDER BY position) AS character_visit,
          (segment_no IS NULL OR (
            is_boss = boss AND preview_character_id = character_id AND preview_unit_minutes = unit_minutes
            AND preview_level = COALESCE(array_position(${[...DOPING_LEVELS]}::text[], doping), 1)
          )) IS TRUE AS matches_preview
        FROM candidates
        WHERE must_do IS NULL OR (boss AND planned_units = remaining_units)
      ), totals AS (
        -- Between-boss transitions are display/retro slack. Fit uses registered run minutes and character switches.
        SELECT COALESCE(jsonb_agg(to_jsonb(eligible)), '[]'::jsonb)::text AS picks,
          COALESCE(bool_and(matches_preview), true) AS matches_preview,
          COALESCE(sum(planned_minutes), 0) AS run_minutes,
          COALESCE(sum(planned_minutes), 0) + count(*) FILTER (WHERE switched) * ${DAY_PLAN.SWITCH_MINUTES}::int AS fit_minutes
        FROM eligible
        HAVING count(*) = ${picks.length}
      ), valid AS (
        SELECT picks FROM totals WHERE matches_preview AND run_minutes <= ${MAX_SQL_INT}
          AND (NOT ${enforceBudget}::boolean OR fit_minutes <= ${budget})
          AND NOT EXISTS (
            SELECT 1 FROM eligible GROUP BY character_id HAVING count(DISTINCT character_visit) > 1
          )
      ), retired AS (
        UPDATE plan SET use_yn = 'N'
        WHERE owner_id = ${owner} AND id = ${expectedVersion} AND period_kind = 'daily' AND starts_at = ${startsAt} AND use_yn = 'Y'
          AND EXISTS (SELECT 1 FROM valid)
        RETURNING root_id
      )
      SELECT set_config('pds.daily_picks', COALESCE((SELECT picks FROM valid), ''), true),
        set_config('pds.daily_root', COALESCE((SELECT root_id::text FROM retired), ''), true),
        (SELECT fit_minutes::text FROM totals WHERE ${enforceBudget}::boolean AND fit_minutes > ${budget}) AS required_minutes
    `,
    // Separate statements keep the active-plan unique indexes safe when retiring a version.
    tx`
      WITH eligible AS (
        SELECT * FROM jsonb_to_recordset(NULLIF(current_setting('pds.daily_picks'), '')::jsonb) AS e(
          todo_id bigint, position int, planned_units int, block_no int, block_level smallint,
          must_do text, segment_no int, is_boss boolean, units_before int, planned_minutes int,
          doping text, title text, character_id bigint
        )
      ), n AS (
        SELECT nextval(pg_get_serial_sequence('plan', 'id')) AS id
        WHERE current_setting('pds.daily_picks') <> ''
          AND (${expectedVersion}::bigint IS NULL OR current_setting('pds.daily_root') <> '')
      ), new_plan AS (
        INSERT INTO plan (owner_id, id, root_id, period_kind, title, starts_at, ends_at, priority,
          success_criteria, expected_minutes, created_at, budget_minutes, pick_source)
        SELECT ${owner}, n.id, COALESCE(NULLIF(current_setting('pds.daily_root'), '')::bigint, n.id),
          'daily', ${`${month}/${date} 일간`}, ${startsAt}, ${endsAt}, 2,
          ${`계획한 ${picks.length}개 완료`}, (SELECT COALESCE(sum(planned_minutes), 0)::int FROM eligible),
          ${instant}, ${budget}, ${source}
        FROM n
        WHERE ${expectedVersion}::bigint IS NOT NULL OR NOT EXISTS (
          SELECT 1 FROM plan WHERE owner_id = ${owner} AND period_kind = 'daily' AND starts_at = ${startsAt} AND use_yn = 'Y'
        )
        ON CONFLICT (owner_id, period_kind, starts_at) WHERE use_yn = 'Y' AND period_kind <> 'event' DO NOTHING
        RETURNING *
      ), new_picks AS (
        INSERT INTO plan_pick (owner_id, plan_id, todo_id, position, block_no, block_level, planned_units,
          units_before, planned_minutes, doping, title, character_id, created_at, segment_no, must_do, is_boss, miss_reason)
        SELECT p.owner_id, p.id, e.todo_id, e.position, e.block_no, e.block_level, e.planned_units,
          e.units_before, e.planned_minutes, e.doping, e.title, e.character_id, p.created_at,
          e.segment_no, e.must_do, e.is_boss, old_pick.miss_reason
        FROM new_plan p CROSS JOIN eligible e
        LEFT JOIN plan_pick old_pick ON old_pick.owner_id = ${owner} AND old_pick.plan_id = ${expectedVersion} AND old_pick.todo_id = e.todo_id
      )
      SELECT * FROM new_plan
    `,
  ], { isolationLevel: "ReadCommitted" });
  if (inserted) return { plan: serializeDayPlan(inserted as DayPlanRow) };

  const stored = await readDayPlan(sql, owner, startsAt);
  if (expectedVersion !== null && stored?.id !== expectedVersion) return { conflict: true };
  if (ownedTodos.length !== picks.length) throw new ValidationError("picks", INVALID_PICKS);
  if (expectedVersion === null && stored) return { alreadyConfirmed: true, plan: stored };
  if (typeof checked?.required_minutes === "string") {
    throw new ValidationError("budget_minutes", `최소 ${checked.required_minutes}분이 필요합니다.`);
  }
  throw new ValidationError("picks", INVALID_PICKS);
}

export async function confirmDayPlan(sql: SqlClient, owner: OwnerId, input: ConfirmDayPlanInput, now: Date): Promise<ConfirmDayPlanResult> {
  const result = await writeDayPlan(sql, owner, input, now, null);
  if ("conflict" in result) throw new Error("Unexpected first confirmation conflict.");
  return result;
}

export function reviseDayPlan(sql: SqlClient, owner: OwnerId, input: ReviseDayPlanInput, now: Date): Promise<ReviseDayPlanResult> {
  return writeDayPlan(sql, owner, input, now, validateId(input.expectedVersionId, "expected_version_id"));
}

export async function reorderDayPlan(sql: SqlClient, owner: OwnerId, input: ReorderDayPlanInput, now: Date): Promise<ReviseDayPlanResult> {
  const instant = validateDate(now, "now");
  const today = todaySeoul(instant);
  if (validateRunDate(input.today) !== today) throw new ValidationError("today", "날짜가 바뀌었습니다. 오늘 계획을 다시 열어 주세요.");
  const version = validateId(input.expectedVersionId, "expected_version_id");
  if (!Array.isArray(input.order)) throw new ValidationError("picks", INVALID_PICKS);
  const order = input.order.map((id) => validateId(id, "todo_id"));
  const stored = await getDayPlan(sql, owner, today);
  if (!stored || stored.plan.id !== version) return { conflict: true };
  if (!reorderedDayPicks(stored.picks, order)) throw new ValidationError("picks", "같은 묶음에서 미완료 항목의 순서만 바꿀 수 있습니다.");
  const changed = stored.picks.filter((pick, i) => order[i] !== pick.todo_id).map((pick) => pick.todo_id);
  if (!changed.length) return { plan: stored.plan };
  const { startsAt } = periodFor("daily", instant);
  const [, , [inserted]] = await sql.transaction((tx) => [
    tx`SELECT id FROM todo WHERE owner_id = ${owner} AND id = ANY(${changed}::bigint[]) ORDER BY id FOR UPDATE`,
    tx`
      WITH retired AS (
        UPDATE plan SET use_yn = 'N'
        WHERE owner_id = ${owner} AND id = ${version} AND period_kind = 'daily' AND starts_at = ${startsAt} AND use_yn = 'Y'
          AND NOT EXISTS (
            SELECT 1 FROM plan_pick pick
            JOIN run_record r ON r.owner_id = pick.owner_id AND r.todo_id = pick.todo_id
              AND r.run_date = ${today} AND r.use_yn = 'Y' AND r.done
            WHERE pick.owner_id = ${owner} AND pick.plan_id = ${version} AND pick.todo_id = ANY(${changed}::bigint[])
              AND r.units - pick.units_before >= pick.planned_units
          )
        RETURNING id
      )
      SELECT set_config('pds.reordered_daily', COALESCE((SELECT id::text FROM retired), ''), true)
    `,
    tx`
      WITH new_plan AS (
        INSERT INTO plan (owner_id, root_id, period_kind, title, starts_at, ends_at, priority, success_criteria,
          expected_minutes, created_at, retro_decision, budget_minutes, pick_source)
        SELECT owner_id, root_id, period_kind, title, starts_at, ends_at, priority, success_criteria,
          expected_minutes, ${instant}, retro_decision, budget_minutes, pick_source
        FROM plan WHERE owner_id = ${owner} AND id = NULLIF(current_setting('pds.reordered_daily'), '')::bigint
        RETURNING *
      ), new_picks AS (
        INSERT INTO plan_pick (owner_id, plan_id, todo_id, position, block_no, block_level, planned_units,
          units_before, planned_minutes, doping, title, character_id, created_at, segment_no, must_do, is_boss, miss_reason)
        SELECT p.owner_id, p.id, old.todo_id, requested.position, old.block_no, old.block_level, old.planned_units,
          old.units_before, old.planned_minutes, old.doping, old.title, old.character_id, p.created_at,
          old.segment_no, old.must_do, old.is_boss, old.miss_reason
        FROM new_plan p
        JOIN plan_pick old ON old.owner_id = p.owner_id AND old.plan_id = ${version}
        JOIN unnest(${order}::bigint[]) WITH ORDINALITY AS requested(todo_id, position) ON requested.todo_id = old.todo_id
      )
      SELECT * FROM new_plan
    `,
  ], { isolationLevel: "ReadCommitted" });
  return inserted ? { plan: serializeDayPlan(inserted as DayPlanRow) } : { conflict: true };
}

export async function getDayPlan(sql: SqlClient, owner: OwnerId, seoulDate: string): Promise<DayPlanDetail | null> {
  const day = validateRunDate(seoulDate);
  const startsAt = parseDeadlineInput({ date: day, time: "00:00" });
  const plan = await readDayPlan(sql, owner, startsAt);
  if (!plan) return null;
  return { plan, picks: await readDayPicks(sql, owner, [plan.id], day) };
}

export async function getDayPlanHistory(sql: SqlClient, owner: OwnerId, seoulDate: string): Promise<DayPlanDetail[]> {
  const day = validateRunDate(seoulDate);
  const startsAt = parseDeadlineInput({ date: day, time: "00:00" });
  const versions = await sql`
    SELECT * FROM plan WHERE owner_id = ${owner} AND period_kind = 'daily' AND starts_at = ${startsAt} ORDER BY id
  ` as DayPlanRow[];
  if (!versions.length) return [];
  const picks = await readDayPicks(sql, owner, versions.map((version) => version.id), day);
  const byVersion = new Map<string, DayPlanPick[]>();
  for (const pick of picks) {
    const group = byVersion.get(pick.plan_id) ?? [];
    group.push(pick);
    byVersion.set(pick.plan_id, group);
  }
  return versions.map((version) => ({ plan: serializeDayPlan(version), picks: byVersion.get(version.id) ?? [] }));
}

async function readDayPicks(sql: SqlClient, owner: OwnerId, versionIds: string[], day: string): Promise<DayPlanPick[]> {
  const rows = await sql`
    SELECT pick.*, t.entry_id, t.tags, state.done_n, state.target_count, COALESCE(r.units, 0) AS units_today
    FROM plan_pick pick
    JOIN todo t ON t.id = pick.todo_id AND t.owner_id = ${owner}
    LEFT JOIN todo_state state ON state.id = pick.todo_id AND state.owner_id = ${owner}
    LEFT JOIN run_record r ON r.todo_id = pick.todo_id AND r.owner_id = ${owner} AND r.run_date = ${day} AND r.use_yn = 'Y' AND r.done
    WHERE pick.owner_id = ${owner} AND pick.plan_id = ANY(${versionIds}::bigint[])
    ORDER BY pick.plan_id, pick.position
  ` as DayPlanPickRow[];
  return rows.map(({ owner_id: _owner, created_at, ...row }) => ({ ...row, created_at: created_at.toISOString() }));
}

export async function setPickMissReason(
  sql: SqlClient, owner: OwnerId, planId: string, todoId: string, reason: string | null,
): Promise<boolean> {
  const planMessage = "해당 날짜의 현재 일일 계획을 확인하세요.";
  const plan = validateId(planId, "plan_id", planMessage);
  const todo = validateId(todoId, "todo_id");
  const clean = validateMissReason(reason);
  const [result] = await sql`
    WITH current_plan AS (
      SELECT id FROM plan WHERE owner_id = ${owner} AND id = ${plan} AND period_kind = 'daily' AND use_yn = 'Y' FOR SHARE
    ), target AS (
      SELECT id FROM todo WHERE id = ${todo} AND owner_id = ${owner}
    ), updated AS (
      UPDATE plan_pick SET miss_reason = ${clean}
      WHERE owner_id = ${owner} AND plan_id = (SELECT id FROM current_plan) AND todo_id = (SELECT id FROM target)
        AND miss_reason IS DISTINCT FROM ${clean}::text
      RETURNING id
    )
    SELECT EXISTS (SELECT 1 FROM current_plan) AS current,
      EXISTS (
        SELECT 1 FROM plan_pick WHERE owner_id = ${owner} AND plan_id = (SELECT id FROM current_plan) AND todo_id = (SELECT id FROM target)
      ) AS picked,
      EXISTS (SELECT 1 FROM updated) AS changed
  `;
  if (!result.current) throw new ValidationError("plan_id", planMessage);
  if (!result.picked) throw new ValidationError("todo_id", "이 일일 계획에 포함된 할 일이 아닙니다.");
  return result.changed === true;
}
