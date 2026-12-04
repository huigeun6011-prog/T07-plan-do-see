import type { SqlClient } from "./client";
import type { OwnerId } from "./owner";

const tables = ["game_character", "entry", "plan", "todo", "plan_pick", "run_record"] as const;
type Table = (typeof tables)[number];
type CountRow = { table_name: Table; total: string; unowned: string };

const countsSql = tables.map((table) => `
  SELECT '${table}' AS table_name, count(*) AS total,
         count(*) FILTER (WHERE owner_id IS NULL) AS unowned
  FROM ${table}
`).join(" UNION ALL ") + " ORDER BY table_name";
const hasUnowned = tables.map((table) =>
  `EXISTS (SELECT 1 FROM ${table} WHERE owner_id IS NULL)`,
).join(" OR ");

const ownerLinks = [
  ["entry", "root_id", "entry"],
  ["entry", "character_id", "game_character"],
  ["plan", "root_id", "plan"],
  ["todo", "plan_id", "plan"],
  ["todo", "source_plan_id", "plan"],
  ["todo", "entry_id", "entry"],
  ["todo", "entry_version_id", "entry"],
  ["todo", "character_id", "game_character"],
  ["plan_pick", "plan_id", "plan"],
  ["plan_pick", "todo_id", "todo"],
  ["plan_pick", "character_id", "game_character"],
  ["run_record", "todo_id", "todo"],
];
const mismatchedOwners = ownerLinks.map(([child, fk, parent]) => `
  SELECT 1 FROM ${child} c JOIN ${parent} p ON p.id = c.${fk}
  WHERE c.owner_id IS DISTINCT FROM p.owner_id
`).join(" UNION ALL ");

const claimErrors = new Map([
  ["PDS01", "Claim refused: the account already owns diary content."],
  ["PDS02", "Claim rolled back: rows without owners remain."],
  ["PDS03", "Claim rolled back: a related row belongs to a different owner."],
]);

export class ClaimError extends Error {}

export async function claim(sql: SqlClient, ownerId: OwnerId, { apply }: { apply: boolean }) {
  if (!ownerId.trim()) throw new ClaimError("A non-empty owner id is required.");

  let before: CountRow[];
  let after: CountRow[];
  if (!apply) {
    before = await sql.query(countsSql, []) as CountRow[];
    after = before;
  } else {
    try {
      // Lock out writes, including concurrent page loads that generate plans, until commit.
      const [, beforeRows, , , ...results] = await sql.transaction((tx) => [
        tx.query(`LOCK TABLE ${tables.join(", ")} IN SHARE ROW EXCLUSIVE MODE`, []),
        tx.query(countsSql, []),
        tx`SELECT set_config('pds.claim_owner', ${ownerId}, true)`,
        tx.query(`
          DO $$
          DECLARE claimant text := current_setting('pds.claim_owner');
          BEGIN
            -- A successful claim can be repeated even though the owner now has content.
            IF NOT (${hasUnowned}) THEN
              RETURN;
            END IF;
            IF EXISTS (SELECT 1 FROM game_character WHERE owner_id = claimant)
              OR EXISTS (SELECT 1 FROM entry WHERE owner_id = claimant)
              OR EXISTS (SELECT 1 FROM run_record WHERE owner_id = claimant)
              OR EXISTS (SELECT 1 FROM plan_pick WHERE owner_id = claimant)
              OR EXISTS (
                SELECT 1 FROM plan WHERE owner_id = claimant AND (
                  period_kind NOT IN ('weekly', 'monthly') OR id <> root_id OR use_yn <> 'Y'
                  OR retro_decision IS NOT NULL OR expected_minutes <> 0
                )
              )
              OR EXISTS (
                SELECT 1 FROM todo WHERE owner_id = claimant
                  AND (entry_id IS NULL OR source_plan_id IS NOT NULL)
              )
            THEN
              RAISE EXCEPTION USING ERRCODE = 'PDS01';
            END IF;

            DELETE FROM todo WHERE owner_id = claimant;
            DELETE FROM plan WHERE owner_id = claimant;
          END $$;
        `, []),
        ...tables.map((table) =>
          tx.query(`UPDATE ${table} SET owner_id = $1 WHERE owner_id IS NULL`, [ownerId]),
        ),
        tx.query(`
          DO $$
          BEGIN
            IF ${hasUnowned} THEN
              RAISE EXCEPTION USING ERRCODE = 'PDS02';
            END IF;
            IF EXISTS (${mismatchedOwners}) THEN
              RAISE EXCEPTION USING ERRCODE = 'PDS03';
            END IF;
          END $$;
        `, []),
        tx.query(countsSql, []),
      ]);
      before = beforeRows as CountRow[];
      after = results.at(-1) as CountRow[];
    } catch (error) {
      const code = error instanceof Error && "code" in error ? error.code : undefined;
      const message = typeof code === "string" ? claimErrors.get(code) : undefined;
      if (message) throw new ClaimError(message);
      throw error;
    }
  }

  return before.map((row, index) => ({
    table: row.table_name,
    before: Number(row.total),
    toMove: Number(row.unowned),
    after: Number(after[index].total),
  }));
}
