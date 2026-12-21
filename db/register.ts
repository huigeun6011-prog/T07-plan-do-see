import type { OwnerId } from "./owner";
import { listCharacters, type Character } from "./characters";
import { type SqlClient, violatesConstraint } from "./client";
import { bossLimitError, bossSlotRequests, BOSS_OVERFLOW_SQL, lockBossCharacters } from "./entry-limits";
import { listEntries, listHiddenEntries, serializeEntry, type Entry, type EntryRow } from "./entries";
import { MAX_ENTRY_LINES, type EntryLine } from "../lib/entry-lines";
import { MAX_WEEKLY_BOSSES_PER_CHARACTER } from "../lib/limits";
import { validateDate, validateEntry, validateId, ValidationError } from "../lib/validate";

export type RegistrationEntry = Entry & { version_id: string };
export type RegistrationCharacterGroup = { character: Character; entries: RegistrationEntry[] };
export type RegistrationData = {
  characters: RegistrationCharacterGroup[];
  hidden: Entry[]; // hidden missions, restorable from the edit tab
};
export type CommitEntryLinesResult = { entries: Entry[]; conflictingLines: number[] };

export async function loadRegistration(sql: SqlClient, owner: OwnerId): Promise<RegistrationData> {
  const [characters, entries, hidden] = await Promise.all([listCharacters(sql, owner), listEntries(sql, owner), listHiddenEntries(sql, owner)]);
  const grouped = new Map<string, RegistrationEntry[]>();
  for (const entry of entries) {
    if (entry.character_id === null) continue;
    const group = grouped.get(entry.character_id) ?? [];
    group.push({ ...entry, version_id: entry.id });
    grouped.set(entry.character_id, group);
  }
  return {
    characters: characters.map((character) => ({ character, entries: grouped.get(character.id) ?? [] })),
    hidden,
  };
}

function validateOrder(ids: string[], field: string): string[] {
  if (!Array.isArray(ids)) throw new ValidationError(field, "Send an ordered list of IDs.");
  const clean = Array.from(ids, (id) => validateId(id, field));
  if (new Set(clean).size !== clean.length) throw new ValidationError(field, "Include each ID once.");
  return clean;
}

export async function reorderEntries(sql: SqlClient, owner: OwnerId, orderedRootIds: string[]): Promise<number> {
  const ids = validateOrder(orderedRootIds, "root_id");
  if (!ids.length) return 0;
  const rows = await sql`
    UPDATE entry e SET sort_order = (ordered.position - 1)::int
    FROM unnest(${ids}::bigint[]) WITH ORDINALITY AS ordered(id, position)
    WHERE e.owner_id = ${owner} AND e.root_id = ordered.id AND e.use_yn = 'Y' AND e.sort_order IS DISTINCT FROM ordered.position - 1
      AND (e.character_id IS NULL OR EXISTS (
        SELECT 1 FROM game_character c WHERE c.id = e.character_id AND c.owner_id = ${owner} AND c.use_yn = 'Y'
      ))
    RETURNING e.id
  `;
  return rows.length;
}

export async function reorderOwnerEntries(sql: SqlClient, owner: OwnerId, characterId: string, rootIds: string[]): Promise<number> {
  const id = validateId(characterId, "character_id");
  const ids = validateOrder(rootIds, "root_id");
  const [result] = await sql`
    WITH owned AS (
      SELECT id, root_id FROM entry WHERE owner_id = ${owner} AND use_yn = 'Y' AND character_id = ${id}
    ), checked AS (
      SELECT EXISTS (
        SELECT 1 FROM game_character WHERE id = ${id} AND owner_id = ${owner} AND use_yn = 'Y'
      ) AND (SELECT array_agg(root_id ORDER BY root_id) FROM owned) IS NOT DISTINCT FROM (
        SELECT array_agg(id ORDER BY id) FROM unnest(${ids}::bigint[]) AS requested(id)
      ) AS valid
    ), updated AS (
      UPDATE entry e SET sort_order = (ordered.position - 1)::int
      FROM owned JOIN unnest(${ids}::bigint[]) WITH ORDINALITY AS ordered(id, position) ON owned.root_id = ordered.id
      WHERE e.owner_id = ${owner} AND e.id = owned.id AND e.use_yn = 'Y' AND (SELECT valid FROM checked)
        AND e.sort_order IS DISTINCT FROM ordered.position - 1
      RETURNING e.id
    )
    SELECT valid, (SELECT count(*)::int FROM updated) AS changed FROM checked
  ` as { valid: boolean; changed: number }[];
  if (!result.valid) throw new ValidationError("root_id", "등록 목록이 바뀌었습니다. 새로고침 후 다시 시도하세요.");
  return result.changed;
}

export async function reorderCharacters(sql: SqlClient, owner: OwnerId, orderedIds: string[], requireAll = false): Promise<number> {
  const ids = validateOrder(orderedIds, "id");
  if (requireAll) {
    const [result] = await sql`
      WITH checked AS (
        SELECT (SELECT array_agg(id ORDER BY id) FROM game_character WHERE owner_id = ${owner} AND use_yn = 'Y') IS NOT DISTINCT FROM (
          SELECT array_agg(id ORDER BY id) FROM unnest(${ids}::bigint[]) AS requested(id)
        ) AS valid
      ), updated AS (
        UPDATE game_character c SET sort_order = (ordered.position - 1)::int
        FROM unnest(${ids}::bigint[]) WITH ORDINALITY AS ordered(id, position)
        WHERE c.owner_id = ${owner} AND c.id = ordered.id AND c.use_yn = 'Y' AND (SELECT valid FROM checked)
          AND c.sort_order IS DISTINCT FROM ordered.position - 1
        RETURNING c.id
      )
      SELECT valid, (SELECT count(*)::int FROM updated) AS changed FROM checked
    ` as { valid: boolean; changed: number }[];
    if (!result.valid) throw new ValidationError("id", "캐릭터 목록이 바뀌었습니다. 새로고침 후 다시 시도하세요.");
    return result.changed;
  }
  if (!ids.length) return 0;
  const rows = await sql`
    UPDATE game_character c SET sort_order = (ordered.position - 1)::int
    FROM unnest(${ids}::bigint[]) WITH ORDINALITY AS ordered(id, position)
    WHERE c.owner_id = ${owner} AND c.id = ordered.id AND c.use_yn = 'Y' AND c.sort_order IS DISTINCT FROM ordered.position - 1
    RETURNING c.id
  `;
  return rows.length;
}

export async function commitEntryLines(sql: SqlClient, owner: OwnerId, rows: EntryLine[], now: Date): Promise<CommitEntryLinesResult> {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > MAX_ENTRY_LINES) {
    throw new ValidationError("text", "Send 1 to 200 valid entry lines.");
  }
  const timestamp = validateDate(now, "now");
  const inputs = Array.from(rows, ({ line, input }) => {
    if (!Number.isInteger(line) || line < 1 || line > MAX_ENTRY_LINES) {
      throw new ValidationError("line", "Use original line numbers from 1 to 200.");
    }
    const entry = validateEntry(input);
    return { ...entry, line, sort_order: input.sort_order === undefined ? null : entry.sort_order };
  });
  if (new Set(inputs.map(({ line }) => line)).size !== inputs.length) {
    throw new ValidationError("line", "Include each line once.");
  }
  const requests = bossSlotRequests(inputs);
  const characterIds = inputs.flatMap(({ character_id }) => character_id === null ? [] : [character_id]);

  try {
    // Take character locks before the table lock, matching the order used by single writes.
    const [, , [owners], results] = await sql.transaction((tx) => [
      lockBossCharacters(tx, owner, characterIds),
      tx`LOCK TABLE entry IN SHARE ROW EXCLUSIVE MODE`,
      tx`
        WITH owners AS (
          SELECT NOT EXISTS (
            SELECT 1 FROM unnest(${characterIds}::bigint[]) ids(id)
            WHERE NOT EXISTS (SELECT 1 FROM game_character c WHERE c.id = ids.id AND c.owner_id = ${owner} AND c.use_yn = 'Y')
          ) AS active
        )
        SELECT active, set_config('pds.entry_batch_valid', active::text, true) FROM owners
      `,
      tx.query(`
        WITH capacity AS (${BOSS_OVERFLOW_SQL}), inputs AS (
          SELECT * FROM jsonb_to_recordset($4::jsonb) AS input(
            line int, character_id bigint, title text, period_kind text, clear_minutes int,
            reward_meso bigint, party_size int, doping text, memo text, target_count int, tags text[], sort_order int
          )
        ), conflicts AS (
          SELECT i.line FROM inputs i JOIN entry e
            ON e.owner_id = $3 AND COALESCE(e.character_id, 0) = COALESCE(i.character_id, 0) AND e.title = i.title AND e.use_yn = 'Y'
          UNION
          SELECT i.line FROM inputs i JOIN inputs prior
            ON prior.line < i.line AND prior.character_id IS NOT DISTINCT FROM i.character_id AND prior.title = i.title
        ), numbered AS (
          SELECT nextval(pg_get_serial_sequence('entry', 'id')) AS id, i.*,
            COALESCE(i.sort_order, LEAST(
              COALESCE((
                SELECT max(e.sort_order)::bigint + 1 FROM entry e
                WHERE e.owner_id = $3 AND e.use_yn = 'Y' AND e.character_id IS NOT DISTINCT FROM i.character_id
              ), 0)
              + count(*) FILTER (WHERE i.sort_order IS NULL) OVER (PARTITION BY i.character_id ORDER BY i.line) - 1,
              2147483647
            )) AS new_sort_order
          FROM inputs i
          WHERE NOT EXISTS (SELECT 1 FROM conflicts) AND NOT EXISTS (SELECT 1 FROM capacity)
            AND current_setting('pds.entry_batch_valid', true) = 'true'
          ORDER BY i.line
        ), inserted AS (
          INSERT INTO entry (owner_id, id, root_id, character_id, title, period_kind, clear_minutes, reward_meso,
                             party_size, doping, memo, target_count, tags, sort_order, created_at)
          SELECT c.owner_id, i.id, i.id, i.character_id, i.title, i.period_kind, i.clear_minutes, i.reward_meso,
                 i.party_size, i.doping, i.memo, i.target_count, i.tags, i.new_sort_order, $5::timestamptz
          FROM numbered i JOIN game_character c ON c.id = i.character_id AND c.owner_id = $3 AND c.use_yn = 'Y'
          RETURNING *
        )
        SELECT conflicts.line AS conflict_line, capacity.remaining, inserted.*
        FROM inserted FULL JOIN conflicts ON false FULL JOIN capacity ON false
        ORDER BY inserted.id, conflicts.line
      `, [JSON.stringify(requests), MAX_WEEKLY_BOSSES_PER_CHARACTER, owner, JSON.stringify(inputs), timestamp]),
    ], { isolationLevel: "ReadCommitted" });
    if (!owners.active) throw new ValidationError("character_id", "Choose an existing character.");
    const entries: Entry[] = [];
    const conflictingLines: number[] = [];
    for (const { conflict_line, remaining, ...row } of results as
      (EntryRow & { conflict_line: number | null; remaining: number | null })[]) {
      if (remaining !== null) throw bossLimitError(remaining);
      if (conflict_line === null) entries.push(serializeEntry(row));
      else conflictingLines.push(conflict_line);
    }
    return { entries, conflictingLines };
  } catch (error) {
    if (violatesConstraint(error, "entry_character_id_fkey")) {
      throw new ValidationError("character_id", "Choose an existing character.");
    }
    throw error;
  }
}
