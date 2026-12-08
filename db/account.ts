import type { SqlClient } from "./client";
import type { OwnerId } from "./owner";

export async function deleteOwnerData(sql: SqlClient, owner: OwnerId) {
  // The HTTP transaction API takes a fixed list of queries. Resolve the schema
  // first so the batch never references missing relations on a branch without auth.
  const [schema] = await sql`SELECT to_regclass('neon_auth."user"') IS NOT NULL AS has_auth`;
  const [
    [runs], [picks], [todos], [plans], [entries], [characters],
    [sessions] = [], [accounts] = [], [members] = [], [invitations] = [], [users] = [],
  ] = await sql.transaction((tx) => [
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
    ...(schema.has_auth ? [
      tx`WITH deleted AS (DELETE FROM neon_auth.session WHERE "userId"::text = ${owner} RETURNING 1)
         SELECT count(*)::int AS count FROM deleted`,
      tx`WITH deleted AS (DELETE FROM neon_auth.account WHERE "userId"::text = ${owner} RETURNING 1)
         SELECT count(*)::int AS count FROM deleted`,
      tx`WITH deleted AS (DELETE FROM neon_auth.member WHERE "userId"::text = ${owner} RETURNING 1)
         SELECT count(*)::int AS count FROM deleted`,
      tx`WITH deleted AS (DELETE FROM neon_auth.invitation WHERE "inviterId"::text = ${owner} RETURNING 1)
         SELECT count(*)::int AS count FROM deleted`,
      tx`WITH deleted AS (DELETE FROM neon_auth."user" WHERE id::text = ${owner} RETURNING 1)
         SELECT count(*)::int AS count FROM deleted`,
    ] : []),
  ]);
  return {
    run_record: runs.count as number,
    plan_pick: picks.count as number,
    todo: todos.count as number,
    plan: plans.count as number,
    entry: entries.count as number,
    game_character: characters.count as number,
    auth_session: (sessions?.count ?? 0) as number,
    auth_account: (accounts?.count ?? 0) as number,
    auth_member: (members?.count ?? 0) as number,
    auth_invitation: (invitations?.count ?? 0) as number,
    auth_user: (users?.count ?? 0) as number,
  };
}
