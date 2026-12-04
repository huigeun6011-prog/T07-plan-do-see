import { describe, expect, it } from "vitest";
import { createCharacter } from "../db/characters";
import { claim } from "../db/claim";
import { buildExport } from "../db/export";
import { asOwner } from "../db/owner";
import { ensureCurrentPlans } from "../db/plans";
import { useTestDatabase } from "./helpers/db";
import {
  createOwnerFixture, OWNER_A, OWNER_B, OWNER_TEST_NOW as now, ownerSnapshot,
} from "./helpers/owners";

describe("claim legacy diary rows", () => {
  const sql = useTestDatabase({ allowUnclaimed: true });
  const legacy = asOwner("legacy-fixture");

  async function createLegacyRows() {
    const fixture = await createOwnerFixture(sql, legacy);
    const { todo, character, run, plans } = fixture;
    await sql.transaction((tx) => [
      tx`
        WITH n AS (SELECT nextval(pg_get_serial_sequence('plan', 'id')) AS id),
        daily AS (
          INSERT INTO plan (id, root_id, owner_id, period_kind, title, starts_at, ends_at,
                            success_criteria, budget_minutes, pick_source)
          SELECT id, id, ${legacy}, 'daily', 'Daily plan', '2026-11-26 00:00+09',
                 '2026-11-27 00:00+09', 'Complete the pick', 60, 'own'
          FROM n RETURNING id
        )
        INSERT INTO plan_pick (plan_id, todo_id, owner_id, position, planned_units,
                               planned_minutes, title, character_id, miss_reason)
        SELECT id, ${todo.id}, ${legacy}, 1, 1, 5, 'Weekly boss', ${character.id}, 'Rescheduled'
        FROM daily
      `,
      tx`
        UPDATE run_record
        SET started_at = '2026-11-26 20:00+09', ended_at = '2026-11-26 20:06+09',
            actual_minutes = 6, miss_reason = 'Late start'
        WHERE id = ${run.id}
      `,
      tx`
        UPDATE plan SET retro_decision = '{"decision":"skip"}'::jsonb
        WHERE id = ${plans.weekly.id}
      `,
    ]);
    const expected = await buildExport(sql, legacy, now);
    await sql.transaction((tx) => [
      tx`UPDATE game_character SET owner_id = NULL WHERE owner_id = ${legacy}`,
      tx`UPDATE entry SET owner_id = NULL WHERE owner_id = ${legacy}`,
      tx`UPDATE plan SET owner_id = NULL WHERE owner_id = ${legacy}`,
      tx`UPDATE todo SET owner_id = NULL WHERE owner_id = ${legacy}`,
      tx`UPDATE plan_pick SET owner_id = NULL WHERE owner_id = ${legacy}`,
      tx`UPDATE run_record SET owner_id = NULL WHERE owner_id = ${legacy}`,
    ]);
    return { ...fixture, expected };
  }

  it("previews then preserves every legacy row, scopes it to A, and can be repeated", async () => {
    const { expected, todo } = await createLegacyRows();
    const dryRun = await claim(sql, OWNER_A, { apply: false });
    expect(dryRun).toEqual(Object.entries(expected.tables).sort(([a], [b]) => a.localeCompare(b))
      .map(([table, rows]) => ({ table, before: rows.length, toMove: rows.length, after: rows.length })));
    expect(Object.values((await buildExport(sql, OWNER_A, now)).tables).flat()).toEqual([]);

    await expect(claim(sql, OWNER_A, { apply: true })).resolves.toEqual(dryRun);
    await expect(buildExport(sql, OWNER_A, now)).resolves.toEqual(expected);
    expect(Object.values((await buildExport(sql, OWNER_B, now)).tables).flat()).toEqual([]);
    expect(await sql`SELECT id, owner_id FROM todo_state WHERE owner_id = ${OWNER_A}`).toEqual([
      { id: todo.id, owner_id: OWNER_A },
    ]);

    await expect(claim(sql, OWNER_A, { apply: true })).resolves.toEqual(
      dryRun.map((row) => ({ ...row, toMove: 0 })),
    );
    await expect(buildExport(sql, OWNER_A, now)).resolves.toEqual(expected);
  });

  it("replaces the empty recurring plans created when the claimant opens the diary", async () => {
    const { expected, plans } = await createLegacyRows();
    const empty = await ensureCurrentPlans(sql, OWNER_A, now);
    for (const period of ["weekly", "monthly"] as const) {
      expect(empty[period].starts_at).toBe(plans[period].starts_at);
      expect(empty[period].id).not.toBe(plans[period].id);
    }
    const counts = await claim(sql, OWNER_A, { apply: true });
    expect(counts.find(({ table }) => table === "plan")).toEqual({
      table: "plan", before: 5, toMove: 3, after: 3,
    });
    await expect(buildExport(sql, OWNER_A, now)).resolves.toEqual(expected);
    await expect(ensureCurrentPlans(sql, OWNER_A, now)).resolves.toEqual(plans);
  });

  it("refuses to replace plans when the claimant already owns content", async () => {
    await createLegacyRows();
    await ensureCurrentPlans(sql, OWNER_A, now);
    await createCharacter(sql, OWNER_A, "Existing character");
    const before = await claim(sql, OWNER_A, { apply: false });
    const ownRows = await ownerSnapshot(sql, OWNER_A);

    await expect(claim(sql, OWNER_A, { apply: true })).rejects.toThrow("already owns diary content");
    await expect(claim(sql, OWNER_A, { apply: false })).resolves.toEqual(before);
    await expect(ownerSnapshot(sql, OWNER_A)).resolves.toEqual(ownRows);
  });

  it("rolls back both cleanup and ownership changes if a child would have a different owner", async () => {
    const { entry } = await createLegacyRows();
    await ensureCurrentPlans(sql, OWNER_A, now);
    const foreign = await createCharacter(sql, OWNER_B, "Foreign character");
    await sql`UPDATE entry SET character_id = ${foreign.id} WHERE id = ${entry.id}`;
    const before = await claim(sql, OWNER_A, { apply: false });
    const ownRows = await ownerSnapshot(sql, OWNER_A);
    const foreignRows = await ownerSnapshot(sql, OWNER_B);

    await expect(claim(sql, OWNER_A, { apply: true })).rejects.toThrow("related row belongs to a different owner");
    await expect(claim(sql, OWNER_A, { apply: false })).resolves.toEqual(before);
    await expect(ownerSnapshot(sql, OWNER_A)).resolves.toEqual(ownRows);
    await expect(ownerSnapshot(sql, OWNER_B)).resolves.toEqual(foreignRows);
  });
});
