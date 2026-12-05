import type { OwnerId } from "./owner";
import { minutesFromActiveSeconds, minutesFromTimes } from "../lib/run-minutes";
import type { NeonQueryFunctionInTransaction } from "@neondatabase/serverless";
import { type SqlClient, violatesConstraint } from "./client";
import { serializeTodo, type TodoState, type TodoStateRow } from "./todos";
import { todaySeoul } from "../lib/time";
import {
  type CompleteTodoInput, type RunDetails, validateCompletion, validateDate, validateId, validateMissReason,
  validateRunDate, validateRunDetails, validateRunMinutes, ValidationError,
} from "../lib/validate";

type RunRow = RunDetails & {
  id: string;
  todo_id: string;
  run_date: string;
  units: number;
  actual_seconds: number | null;
  miss_reason: string | null;
  done: boolean;
  use_yn: "Y" | "N";
  created_at: Date;
};

export type Run = Omit<RunRow, "started_at" | "ended_at" | "created_at"> & {
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
};
export type CompletionResult = { run: Run; todo: TodoState } | { alreadyDone: true };
export type TodoRunMode = "plain" | "cumulative";
export const LOCKED_RUN_MESSAGE = "이전 날짜의 기록은 수정할 수 없습니다.";

const RUN_MODE_SQL = `
  CASE current_setting('pds.run_target_count', true)
    WHEN '' THEN 'missing'
    WHEN '1' THEN 'plain'
    ELSE 'cumulative'
  END
`;

function lockTodoRunTarget(tx: NeonQueryFunctionInTransaction<false, false>, owner: OwnerId, id: string) {
  return tx`
    SELECT set_config('pds.run_target_count', COALESCE((
      SELECT target_count::text FROM todo WHERE owner_id = ${owner} AND id = ${id} AND use_yn = 'Y'
        AND (character_id IS NULL OR EXISTS (
          SELECT 1 FROM game_character c WHERE c.id = todo.character_id AND c.owner_id = ${owner} AND c.use_yn = 'Y'
        ))
      FOR UPDATE
    ), ''), true) AS target_count
  `;
}

function checkRunMode(target: unknown, mode: TodoRunMode | undefined) {
  if (target === "") throw new ValidationError("todo_id", "Choose an active todo.");
  if (mode === "plain" && target !== "1") throw new ValidationError("todo_id", "횟수를 정해서 확정하세요.");
  if (mode === "cumulative" && target === "1") throw new ValidationError("todo_id", "횟수형 할 일만 수정할 수 있습니다.");
}

function serializeRun(row: RunRow): Run {
  return {
    ...row,
    started_at: row.started_at?.toISOString() ?? null,
    ended_at: row.ended_at?.toISOString() ?? null,
    created_at: row.created_at.toISOString(),
  };
}

export async function completeTodo(
  sql: SqlClient, owner: OwnerId, todoId: string, now: Date, input?: CompleteTodoInput, mode?: TodoRunMode,
): Promise<CompletionResult> {
  const id = validateId(todoId, "todo_id");
  const runDate = todaySeoul(validateDate(now, "now"));
  const details = validateCompletion(input);
  try {
    // A separate lock statement gives the upsert a fresh snapshot after a concurrent completion.
    const [[target], [run], [todo]] = await sql.transaction((tx) => [
      lockTodoRunTarget(tx, owner, id),
      tx`
        INSERT INTO run_record (owner_id, todo_id, run_date, units, actual_minutes, started_at, ended_at)
        SELECT t.owner_id, t.id, ${runDate}, COALESCE(${details.units}::int, 1),
          ${details.actual_minutes}, ${details.started_at}, ${details.ended_at}
        FROM todo t
        WHERE t.owner_id = ${owner} AND t.id = ${id}
          AND current_setting('pds.run_target_count', true) <> ''
          AND (${mode ?? null}::text IS NULL OR ${tx.unsafe(RUN_MODE_SQL)} = ${mode ?? null})
          AND (${mode ?? null}::text IS DISTINCT FROM 'cumulative' OR COALESCE(${details.units}::int, 1) <= (
            SELECT NULLIF(current_setting('pds.run_target_count', true), '')::int - COALESCE(sum(units), 0)
            FROM run_record
            WHERE owner_id = ${owner} AND todo_id = ${id} AND run_date < ${runDate} AND use_yn = 'Y' AND done
          ))
          AND (current_setting('pds.run_target_count', true) <> '1' OR (
            COALESCE(${details.units}::int, 1) = 1 AND NOT EXISTS (
              SELECT 1 FROM run_record
              WHERE owner_id = ${owner} AND todo_id = ${id} AND run_date <> ${runDate} AND use_yn = 'Y' AND done
            )
          ))
        ON CONFLICT (todo_id, run_date) WHERE use_yn = 'Y'
        DO UPDATE SET done = true, units = COALESCE(${details.units}::int, run_record.units),
          actual_minutes = COALESCE(EXCLUDED.actual_minutes, run_record.actual_minutes),
          actual_seconds = CASE WHEN COALESCE(${details.units}::int, run_record.units) IS DISTINCT FROM run_record.units
            OR EXCLUDED.actual_minutes IS NOT NULL
            OR COALESCE(EXCLUDED.started_at, run_record.started_at) IS DISTINCT FROM run_record.started_at
            OR COALESCE(EXCLUDED.ended_at, run_record.ended_at) IS DISTINCT FROM run_record.ended_at
            THEN NULL ELSE run_record.actual_seconds END,
          started_at = COALESCE(EXCLUDED.started_at, run_record.started_at),
          ended_at = COALESCE(EXCLUDED.ended_at, run_record.ended_at)
        WHERE run_record.owner_id = ${owner}
        RETURNING id, todo_id, run_date::text, units, actual_minutes, actual_seconds, started_at, ended_at, miss_reason, done, use_yn, created_at
      `,
      tx`SELECT * FROM todo_state WHERE owner_id = ${owner} AND id = ${id}`,
    ], { isolationLevel: "ReadCommitted" });
    checkRunMode(target.target_count, mode);
    if (target.target_count === "1" && details.units !== null && details.units !== 1) {
      throw new ValidationError("units", "Use one unit for this todo.");
    }
    if (!run && mode === "cumulative") {
      throw new ValidationError("units", "이전 날짜의 기록을 포함해 목표 횟수를 넘길 수 없습니다.");
    }
    if (!run) return { alreadyDone: true };
    return { run: serializeRun(run as RunRow), todo: serializeTodo(todo as TodoStateRow) };
  } catch (error) {
    if (violatesConstraint(error, "run_record_check")) {
      throw new ValidationError("ended_at", "End must be at or after start.");
    }
    throw error;
  }
}

async function uncompleteWithMode(sql: SqlClient, owner: OwnerId, id: string, day: string, mode: TodoRunMode): Promise<boolean> {
  const [[target], [result]] = await sql.transaction((tx) => [
    lockTodoRunTarget(tx, owner, id),
    tx`
      WITH updated AS (
        UPDATE run_record SET done = false, actual_seconds = NULL
        WHERE owner_id = ${owner} AND todo_id = ${id} AND use_yn = 'Y' AND done AND run_date = ${day}
          AND ${tx.unsafe(RUN_MODE_SQL)} = ${mode}
        RETURNING id
      )
      SELECT EXISTS (SELECT 1 FROM updated) AS changed,
        (${mode} = 'plain' AND EXISTS (
          SELECT 1 FROM run_record
          WHERE owner_id = ${owner} AND todo_id = ${id} AND run_date < ${day} AND use_yn = 'Y' AND done
        )) AS locked
    `,
  ], { isolationLevel: "ReadCommitted" });
  checkRunMode(target.target_count, mode);
  if (!result.changed && result.locked) throw new ValidationError("run_date", LOCKED_RUN_MESSAGE);
  return result.changed === true;
}

export async function uncompleteTodo(sql: SqlClient, owner: OwnerId, todoId: string, runDate: string, mode?: TodoRunMode): Promise<boolean> {
  const id = validateId(todoId, "todo_id");
  const day = validateRunDate(runDate);
  if (mode !== undefined) return uncompleteWithMode(sql, owner, id, day, mode);
  const rows = await sql`
    UPDATE run_record SET done = false, actual_seconds = NULL
    WHERE owner_id = ${owner} AND todo_id = ${id} AND run_date = ${day} AND use_yn = 'Y' AND done
      AND EXISTS (SELECT 1 FROM todo t WHERE t.id = run_record.todo_id AND t.owner_id = ${owner})
    RETURNING id
  `;
  return rows.length > 0;
}

export async function setRunMinutes(
  sql: SqlClient, owner: OwnerId, todoId: string, runDate: string, minutes: number | null, now?: Date,
): Promise<Run | null> {
  const id = validateId(todoId, "todo_id");
  const day = validateRunDate(runDate);
  const actualMinutes = validateRunMinutes(minutes);
  if (now && day < todaySeoul(now)) throw new ValidationError("run_date", LOCKED_RUN_MESSAGE);
  const [row] = await sql`
    UPDATE run_record SET actual_minutes = ${actualMinutes}, actual_seconds = NULL
    WHERE owner_id = ${owner} AND todo_id = ${id} AND run_date = ${day} AND use_yn = 'Y'
      AND EXISTS (
        SELECT 1 FROM todo t LEFT JOIN game_character c ON c.id = t.character_id AND c.owner_id = ${owner}
        WHERE t.id = run_record.todo_id AND t.owner_id = ${owner}
          AND (${now === undefined} OR (t.use_yn = 'Y' AND (t.character_id IS NULL OR c.use_yn = 'Y')))
      )
    RETURNING id, todo_id, run_date::text, units, actual_minutes, actual_seconds, started_at, ended_at, miss_reason, done, use_yn, created_at
  ` as RunRow[];
  return row ? serializeRun(row) : null;
}

function parseRunTimestamp(value: string | null, field: "started_at" | "ended_at"): Date | null {
  if (value === null) return null;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    const date = new Date(value);
    const datePart = value.slice(0, 10);
    const day = new Date(`${datePart}T00:00:00Z`);
    if (Number.isFinite(date.getTime()) && Number.isFinite(day.getTime())
      && day.toISOString().slice(0, 10) === datePart && !datePart.startsWith("0000")) {
      return date;
    }
  }
  const label = field === "started_at" ? "시작 시각" : "종료 시각";
  throw new ValidationError(field, `${label}을 올바른 날짜와 시간으로 입력하세요.`);
}

export async function setRunTimes(
  sql: SqlClient, owner: OwnerId, todoId: string, day: string, startedAt: string | null, endedAt: string | null, now: Date,
  measuredSeconds?: number,
): Promise<boolean> {
  const id = validateId(todoId, "todo_id");
  const date = validateRunDate(day);
  const started = parseRunTimestamp(startedAt, "started_at");
  const ended = parseRunTimestamp(endedAt, "ended_at");
  const start = started?.getTime();
  const end = ended?.getTime();
  const minute = 60_000;
  if (start !== undefined && end !== undefined && end < start) {
    throw new ValidationError("ended_at", "종료 시각은 시작 시각보다 빠를 수 없습니다.");
  }
  if (start !== undefined && start < now.getTime() - 24 * 60 * minute) {
    throw new ValidationError("started_at", "시작 시각이 서버 시간보다 24시간 넘게 이전입니다. 기기의 시계를 확인하세요.");
  }
  if (end !== undefined && end > now.getTime() + 2 * minute) {
    throw new ValidationError("ended_at", "종료 시각이 서버 시간보다 2분 넘게 앞서 있습니다. 기기의 시계를 확인하세요.");
  }
  if (measuredSeconds !== undefined) {
    if (!Number.isSafeInteger(measuredSeconds) || measuredSeconds < 0
      || start === undefined || end === undefined || measuredSeconds > Math.floor((end - start) / 1000)) {
      throw new ValidationError("actual_seconds", "측정한 시간을 확인하세요.");
    }
  }
  const seconds = measuredSeconds ?? null;
  const minutes = seconds === null ? minutesFromTimes(started, ended) : minutesFromActiveSeconds(seconds);
  const [result] = await sql`
    WITH target AS (
      SELECT r.id FROM run_record r
      JOIN todo t ON t.id = r.todo_id AND t.owner_id = ${owner} AND t.use_yn = 'Y'
      LEFT JOIN game_character c ON c.id = t.character_id AND c.owner_id = ${owner}
      WHERE r.owner_id = ${owner} AND r.todo_id = ${id} AND r.run_date = ${date} AND r.use_yn = 'Y'
        AND (t.character_id IS NULL OR c.use_yn = 'Y')
        AND (${seconds}::int IS NULL OR r.done)
    ), updated AS (
      UPDATE run_record SET started_at = ${started}, ended_at = ${ended},
        actual_minutes = CASE WHEN ${seconds}::int IS NOT NULL THEN ${minutes}::int ELSE COALESCE(actual_minutes, ${minutes}::int) END,
        actual_seconds = ${seconds}::int
      WHERE owner_id = ${owner} AND id = (SELECT id FROM target) AND use_yn = 'Y'
        AND (${seconds}::int IS NULL OR done)
        AND (started_at IS DISTINCT FROM ${started}::timestamptz
          OR ended_at IS DISTINCT FROM ${ended}::timestamptz
          OR (actual_minutes IS NULL AND ${minutes}::int IS NOT NULL)
          OR (${seconds}::int IS NOT NULL AND
            (actual_seconds IS DISTINCT FROM ${seconds}::int OR actual_minutes IS DISTINCT FROM ${minutes}::int)))
      RETURNING id
    )
    SELECT EXISTS (SELECT 1 FROM target) AS found, EXISTS (SELECT 1 FROM updated) AS changed
  `;
  if (!result.found) throw new ValidationError("todo_id", "완료와 함께 기록하세요");
  return result.changed === true;
}

export async function setRunDetails(
  sql: SqlClient, owner: OwnerId, todoId: string, runDate: string, input: RunDetails,
): Promise<Run | null> {
  const id = validateId(todoId, "todo_id");
  const day = validateRunDate(runDate);
  const details = validateRunDetails(input);
  const [row] = await sql`
    UPDATE run_record SET actual_minutes = ${details.actual_minutes}, actual_seconds = NULL,
      started_at = ${details.started_at}, ended_at = ${details.ended_at}
    WHERE owner_id = ${owner} AND todo_id = ${id} AND run_date = ${day} AND use_yn = 'Y'
      AND EXISTS (SELECT 1 FROM todo t WHERE t.id = run_record.todo_id AND t.owner_id = ${owner})
    RETURNING id, todo_id, run_date::text, units, actual_minutes, actual_seconds, started_at, ended_at, miss_reason, done, use_yn, created_at
  ` as RunRow[];
  return row ? serializeRun(row) : null;
}

export async function deleteRun(sql: SqlClient, owner: OwnerId, todoId: string, runDate: string): Promise<boolean> {
  const id = validateId(todoId, "todo_id");
  const day = validateRunDate(runDate);
  const rows = await sql`
    UPDATE run_record SET use_yn = 'N'
    WHERE owner_id = ${owner} AND todo_id = ${id} AND run_date = ${day} AND use_yn = 'Y'
      AND EXISTS (SELECT 1 FROM todo t WHERE t.id = run_record.todo_id AND t.owner_id = ${owner})
    RETURNING id
  `;
  return rows.length > 0;
}

export async function listRuns(sql: SqlClient, owner: OwnerId, todoId: string): Promise<Run[]> {
  const id = validateId(todoId, "todo_id");
  const rows = await sql`
    SELECT id, todo_id, run_date::text, units, actual_minutes, actual_seconds, started_at, ended_at, miss_reason, done, use_yn, created_at
    FROM run_record WHERE owner_id = ${owner} AND todo_id = ${id} AND use_yn = 'Y'
      AND EXISTS (SELECT 1 FROM todo t WHERE t.id = run_record.todo_id AND t.owner_id = ${owner})
    ORDER BY run_date
  ` as RunRow[];
  return rows.map(serializeRun);
}

export async function setMissReason(
  sql: SqlClient, owner: OwnerId, todoId: string, reason: string | null, onChange?: () => void,
): Promise<TodoState | null> {
  const id = validateId(todoId, "todo_id");
  const clean = validateMissReason(reason);
  const [[updated], [state]] = await sql.transaction((tx) => [
    tx`
      UPDATE todo SET miss_reason = ${clean}
      WHERE owner_id = ${owner} AND id = ${id} AND use_yn = 'Y' AND miss_reason IS DISTINCT FROM ${clean}::text
      RETURNING id
    `,
    tx`SELECT * FROM todo_state WHERE owner_id = ${owner} AND id = ${id}`,
  ]);
  if (updated) onChange?.();
  return state ? serializeTodo(state as TodoStateRow) : null;
}
