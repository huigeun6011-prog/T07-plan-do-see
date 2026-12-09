import type { ObservationRange, ObservationRows } from "../lib/observation/compute";
import { DATE_OVERRIDES } from "../lib/observation/record";
import type { SqlClient } from "./client";
import type { OwnerId } from "./owner";

export async function loadObservation(sql: SqlClient, owner: OwnerId, { from, to }: ObservationRange): Promise<ObservationRows> {
  const overridden = Object.keys(DATE_OVERRIDES);
  const [versions, picks, runs] = await sql.transaction((tx) => [
    tx`
      SELECT id, (starts_at AT TIME ZONE 'Asia/Seoul')::date::text AS date, created_at
      FROM plan
      WHERE owner_id = ${owner} AND period_kind = 'daily'
        AND starts_at >= (${from}::date::timestamp AT TIME ZONE 'Asia/Seoul')
        AND starts_at < ((${to}::date + 1)::timestamp AT TIME ZONE 'Asia/Seoul')
        AND (starts_at AT TIME ZONE 'Asia/Seoul')::date <> ALL(${overridden}::date[])
      ORDER BY starts_at, created_at, id
    `,
    tx`
      SELECT p.plan_id, p.todo_id, p.block_no, p.planned_minutes, p.title, p.character_id
      FROM plan_pick p JOIN plan v ON v.id = p.plan_id AND v.owner_id = ${owner}
      WHERE p.owner_id = ${owner} AND v.period_kind = 'daily'
        AND v.starts_at >= (${from}::date::timestamp AT TIME ZONE 'Asia/Seoul')
        AND v.starts_at < ((${to}::date + 1)::timestamp AT TIME ZONE 'Asia/Seoul')
        AND (v.starts_at AT TIME ZONE 'Asia/Seoul')::date <> ALL(${overridden}::date[])
      ORDER BY p.plan_id, p.position
    `,
    tx`
      SELECT todo_id, run_date::text AS run_date, started_at, ended_at, actual_seconds, done, use_yn
      FROM run_record
      WHERE owner_id = ${owner} AND run_date BETWEEN ${from}::date AND ${to}::date
        AND run_date <> ALL(${overridden}::date[])
    `,
  ], { isolationLevel: "RepeatableRead" });
  return {
    versions: versions as ObservationRows["versions"],
    picks: picks as ObservationRows["picks"],
    runs: runs as ObservationRows["runs"],
  };
}
