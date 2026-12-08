import type { SqlClient } from "./client";
import type { OwnerId } from "./owner";

export async function deleteOwnerData(sql: SqlClient, owner: OwnerId) {
  const [[runs], [picks], [todos], [plans], [entries], [characters]] = await sql.transaction((tx) => [
    tx`WITH deleted AS (DELETE FROM run_record WHERE owner_id = ${owner} RETURNING 1)
       SELECT count(*)::int AS count FROM deleted`,
    tx`WITH deleted AS (DELETE FROM plan_pick WHERE owner_id = ${owner} RETURNING 1)
       SELECT count(*)::int AS count FROM deleted`,
    tx`WITH deleted AS (DELETE FROM todo WHERE owner_id = ${owner} RETURNING 1)
       SELECT count(*)::int AS count FROM deleted`,
    tx`WITH deleted AS (DELETE FROM plan WHERE owner_id = ${owner} RETURNING 1)
       SELECT count(*)::int AS count FROM deleted`,
    tx`WITH deleted AS (DELETE FROM entry WHERE owner_id = ${owner} RETURNING 1)
       SELECT count(*)::int AS count FROM deleted`,
    tx`WITH deleted AS (DELETE FROM game_character WHERE owner_id = ${owner} RETURNING 1)
       SELECT count(*)::int AS count FROM deleted`,
  ]);
  return {
    run_record: runs.count as number,
    plan_pick: picks.count as number,
    todo: todos.count as number,
    plan: plans.count as number,
    entry: entries.count as number,
    game_character: characters.count as number,
  };
}
