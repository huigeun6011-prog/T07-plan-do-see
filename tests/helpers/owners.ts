import type { SqlClient } from "../../db/client";
import { createCharacter } from "../../db/characters";
import { createEntry } from "../../db/entries";
import { asOwner, type OwnerId } from "../../db/owner";
import { ensureCurrentPlans } from "../../db/plans";
import { completeTodo } from "../../db/runs";
import { listTodos } from "../../db/todos";

export const OWNER_A = asOwner("test-owner-a");
export const OWNER_B = asOwner("test-owner-b");
export const OWNER_TEST_NOW = new Date("2026-11-26T12:00:00.000Z");
export const OWNER_TEST_DAY = "2026-11-26";

export async function createOwnerFixture(sql: SqlClient, owner: OwnerId) {
  const character = await createCharacter(sql, owner, "Same character name");
  const entry = await createEntry(sql, owner, {
    character_id: character.id, title: "Weekly boss", period_kind: "weekly",
    clear_minutes: 5, reward_meso: 0, party_size: 1,
  });
  const plans = await ensureCurrentPlans(sql, owner, OWNER_TEST_NOW);
  const [todo] = await listTodos(sql, owner, { planRootId: plans.weekly.root_id }, OWNER_TEST_NOW);
  if (!todo) throw new Error("The owner fixture did not generate a todo.");
  const completion = await completeTodo(sql, owner, todo.id, OWNER_TEST_NOW);
  if (!("run" in completion)) throw new Error("The owner fixture did not generate a run.");
  return { owner, character, entry, plans, todo, run: completion.run };
}

export type OwnerFixture = Awaited<ReturnType<typeof createOwnerFixture>>;

export function ownerSnapshot(sql: SqlClient, owner: OwnerId) {
  return sql`
    SELECT
      (SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM game_character c WHERE c.owner_id = ${owner}) AS characters,
      (SELECT jsonb_agg(to_jsonb(e) ORDER BY id) FROM entry e WHERE e.owner_id = ${owner}) AS entries,
      (SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM plan p WHERE p.owner_id = ${owner}) AS plans,
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM todo t WHERE t.owner_id = ${owner}) AS todos,
      (SELECT jsonb_agg(to_jsonb(pick) ORDER BY id) FROM plan_pick pick WHERE pick.owner_id = ${owner}) AS picks,
      (SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM run_record r WHERE r.owner_id = ${owner}) AS runs
  `;
}
