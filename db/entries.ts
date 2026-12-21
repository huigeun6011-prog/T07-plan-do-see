import type { OwnerId } from "./owner";
import { type SqlClient, violatesConstraint } from "./client";
import { bossLimitError, CURRENT_WEEKLY_BOSS_SQL, lockBossCharacters, weeklyBossCharacter } from "./entry-limits";
import { ensurePeriodPlan } from "./plans";
import { lockRegistrationTodos, syncRecurringTodos } from "./registration-sync";
import { MAX_WEEKLY_BOSSES_PER_CHARACTER } from "../lib/limits";
import { type EntryInput, type PeriodKind, validateEntry, validateId, validatePeriodKind, validateSortOrder, ValidationError } from "../lib/validate";

export type EntryRow = ReturnType<typeof validateEntry> & {
  id: string;
  root_id: string;
  use_yn: "Y" | "N" | "H";
  created_at: Date;
};

export type Entry = Omit<EntryRow, "created_at"> & { created_at: string };
export type EntryEditResult = { id: string } | { conflict: true };

export function serializeEntry({ owner_id: _owner, ...row }: EntryRow & { owner_id?: OwnerId }): Entry {
  return { ...row, created_at: row.created_at.toISOString() };
}

function throwEntryError(error: unknown): never {
  if (violatesConstraint(error, "entry_one_per_title")) {
    throw new ValidationError("title", "이미 등록된 제목이 있습니다.");
  }
  if (violatesConstraint(error, "entry_character_id_fkey")) {
    throw new ValidationError("character_id", "Choose an existing character.");
  }
  throw error;
}

export async function createEntry(sql: SqlClient, owner: OwnerId, input: EntryInput, now?: Date): Promise<Entry> {
  const entry = validateEntry(input);
  const bossCharacter = weeklyBossCharacter(entry);
  const characterId = entry.character_id;
  const plan = now === undefined ? null : await ensurePeriodPlan(sql, owner, entry.period_kind, now);
  try {
    const [, [status], rows] = await sql.transaction((tx) => [
      lockBossCharacters(tx, owner, characterId === null ? [] : [characterId]),
      tx`
        SELECT ${characterId}::bigint IS NULL OR EXISTS (
          SELECT 1 FROM game_character WHERE id = ${characterId} AND owner_id = ${owner} AND use_yn = 'Y'
        ) AS active
      `,
      tx`
      WITH n AS (SELECT nextval(pg_get_serial_sequence('entry', 'id')) AS id), inserted AS (
      INSERT INTO entry (owner_id, id, root_id, character_id, title, period_kind, clear_minutes,
                         reward_meso, party_size, doping, memo, target_count, tags, sort_order)
      SELECT c.owner_id, n.id, n.id, c.id, ${entry.title}, ${entry.period_kind},
             ${entry.clear_minutes}, ${entry.reward_meso}, ${entry.party_size}, ${entry.doping},
             ${entry.memo}, ${entry.target_count}, ${entry.tags},
             COALESCE(${input.sort_order === undefined ? null : entry.sort_order}::int, (
               SELECT LEAST(COALESCE(max(sort_order)::bigint + 1, 0), 2147483647)
               FROM entry WHERE owner_id = ${owner} AND use_yn = 'Y' AND character_id IS NOT DISTINCT FROM ${entry.character_id}::bigint
             ))
      FROM n JOIN game_character c ON c.id = ${characterId}
      WHERE c.owner_id = ${owner} AND c.use_yn = 'Y' AND (${bossCharacter}::bigint IS NULL OR (
        SELECT count(*) FROM entry e WHERE e.owner_id = ${owner} AND e.character_id = ${bossCharacter}::bigint
          AND (${tx.unsafe(CURRENT_WEEKLY_BOSS_SQL)})
      ) < ${MAX_WEEKLY_BOSSES_PER_CHARACTER})
      RETURNING *
      ), generated AS (
        INSERT INTO todo (owner_id, plan_id, entry_id, entry_version_id, title, note, character_id, due_at, tags, expected_minutes, target_count)
        SELECT p.owner_id, p.root_id, e.root_id, e.id, e.title, e.memo, e.character_id,
          p.ends_at, e.tags, e.clear_minutes * e.target_count, e.target_count
        FROM inserted e JOIN plan p ON p.root_id = ${plan?.root_id ?? null}
        WHERE p.owner_id = ${owner} AND p.use_yn = 'Y'
        ON CONFLICT (plan_id, entry_id) DO NOTHING
      )
      SELECT * FROM inserted
      `,
    ], { isolationLevel: "ReadCommitted" });
    if (!status.active) throw new ValidationError("character_id", "Choose an existing character.");
    const [row] = rows as EntryRow[];
    if (!row) throw bossLimitError();
    return serializeEntry(row);
  } catch (error) {
    throwEntryError(error);
  }
}

export async function editEntry(
  sql: SqlClient, owner: OwnerId,
  rootId: string,
  expectedVersionId: string,
  input: EntryInput,
  now?: Date,
): Promise<EntryEditResult> {
  const root = validateId(rootId, "root_id");
  const version = validateId(expectedVersionId, "id");
  const entry = validateEntry(input);
  const bossCharacter = weeklyBossCharacter(entry);
  const characterId = entry.character_id;
  if (now !== undefined) await ensurePeriodPlan(sql, owner, entry.period_kind, now);

  try {
    // The HTTP batch cannot branch in JS. Pass the UPDATE result within this transaction.
    const [, [check], inserted] = await sql.transaction((tx) => [
      lockBossCharacters(tx, owner, characterId === null ? [] : [characterId]),
      tx`
        WITH capacity AS (
          SELECT ${bossCharacter}::bigint IS NULL OR (
            SELECT count(*) FROM entry e WHERE e.owner_id = ${owner} AND e.character_id = ${bossCharacter}::bigint
              AND e.root_id <> ${root} AND (${tx.unsafe(CURRENT_WEEKLY_BOSS_SQL)})
          ) < ${MAX_WEEKLY_BOSSES_PER_CHARACTER} AS available,
          ${characterId}::bigint IS NULL OR EXISTS (
            SELECT 1 FROM game_character WHERE id = ${characterId} AND owner_id = ${owner} AND use_yn = 'Y'
          ) AS active
        ), retired AS (
          UPDATE entry SET use_yn = 'N'
          WHERE owner_id = ${owner} AND root_id = ${root} AND id = ${version} AND use_yn = 'Y'
            AND (SELECT available AND active FROM capacity)
            AND EXISTS (
              SELECT 1 FROM game_character c WHERE c.id = entry.character_id AND c.owner_id = ${owner} AND c.use_yn = 'Y'
            )
          RETURNING id
        )
        SELECT active, set_config('pds.entry_retired', (SELECT count(*)::text FROM retired), true),
          NOT available AND EXISTS (
            SELECT 1 FROM entry WHERE owner_id = ${owner} AND root_id = ${root} AND id = ${version} AND use_yn = 'Y'
          ) AS at_limit
        FROM capacity
      `,
      tx`
        INSERT INTO entry (owner_id, root_id, character_id, title, period_kind, clear_minutes,
                           reward_meso, party_size, doping, memo, target_count, tags, sort_order)
        SELECT c.owner_id, ${root}, c.id, ${entry.title}, ${entry.period_kind},
               ${entry.clear_minutes}, ${entry.reward_meso}, ${entry.party_size}, ${entry.doping},
               ${entry.memo}, ${entry.target_count}, ${entry.tags},
               COALESCE(${input.sort_order === undefined ? null : entry.sort_order}::int, (
                 SELECT sort_order FROM entry WHERE id = ${version} AND owner_id = ${owner}
               ))
        FROM game_character c
        WHERE c.id = ${characterId} AND c.owner_id = ${owner} AND c.use_yn = 'Y'
          AND current_setting('pds.entry_retired', true) = '1'
          AND NOT EXISTS (SELECT 1 FROM entry WHERE owner_id = ${owner} AND root_id = ${root} AND use_yn = 'Y')
        RETURNING id
      `,
      ...(now === undefined ? [] : [lockRegistrationTodos(tx, owner, root, now), syncRecurringTodos(tx, owner, root, now)]),
    ], { isolationLevel: "ReadCommitted" });
    if (!check.active) throw new ValidationError("character_id", "Choose an existing character.");
    if (check.at_limit) throw bossLimitError();
    const [row] = inserted as { id: string }[];
    return row ? { id: row.id } : { conflict: true };
  } catch (error) {
    throwEntryError(error);
  }
}

// Missions only (the same test as entryKind). 'H' = hidden: no read sees it, like 'N', but restoreEntry can bring it back.
const MISSION_SQL = `tags @> ARRAY['mission'] AND NOT tags @> ARRAY['boss']`;

async function retireEntry(sql: SqlClient, owner: OwnerId, rootId: string, to: "N" | "H", now?: Date): Promise<boolean> {
  const root = validateId(rootId, "root_id");
  const [[result]] = await sql.transaction((tx) => [
    tx`
      WITH retired AS (
        UPDATE entry SET use_yn = ${to} WHERE owner_id = ${owner} AND root_id = ${root} AND use_yn = 'Y'
          AND (${tx.unsafe(to === "H" ? MISSION_SQL : "true")})
          AND EXISTS (
            SELECT 1 FROM game_character c WHERE c.id = entry.character_id AND c.owner_id = ${owner} AND c.use_yn = 'Y'
          )
        RETURNING id
      )
      SELECT set_config('pds.entry_retired', (SELECT count(*)::text FROM retired), true) AS retired
    `,
    ...(now === undefined ? [] : [lockRegistrationTodos(tx, owner, root, now), syncRecurringTodos(tx, owner, root, now)]),
  ], { isolationLevel: "ReadCommitted" });
  return result.retired === "1";
}

export async function deleteEntry(sql: SqlClient, owner: OwnerId, rootId: string, now?: Date): Promise<boolean> {
  return retireEntry(sql, owner, rootId, "N", now);
}

export async function hideEntry(sql: SqlClient, owner: OwnerId, rootId: string, now?: Date): Promise<boolean> {
  return retireEntry(sql, owner, rootId, "H", now);
}

export async function restoreEntry(sql: SqlClient, owner: OwnerId, rootId: string, now?: Date): Promise<boolean> {
  const root = validateId(rootId, "root_id");
  try {
    const [[result]] = await sql.transaction((tx) => [
      tx`
        WITH restored AS (
          UPDATE entry SET use_yn = 'Y' WHERE owner_id = ${owner} AND root_id = ${root} AND use_yn = 'H'
            AND EXISTS (
              SELECT 1 FROM game_character c WHERE c.id = entry.character_id AND c.owner_id = ${owner} AND c.use_yn = 'Y'
            )
          RETURNING id
        )
        SELECT set_config('pds.entry_retired', (SELECT count(*)::text FROM restored), true) AS restored
      `,
      ...(now === undefined ? [] : [lockRegistrationTodos(tx, owner, root, now), syncRecurringTodos(tx, owner, root, now)]),
    ], { isolationLevel: "ReadCommitted" });
    return result.restored === "1";
  } catch (error) {
    throwEntryError(error);
  }
}

export async function listHiddenEntries(sql: SqlClient, owner: OwnerId): Promise<Entry[]> {
  const rows = await sql`
    SELECT * FROM entry
    WHERE owner_id = ${owner} AND use_yn = 'H'
      AND EXISTS (
        SELECT 1 FROM game_character c WHERE c.id = entry.character_id AND c.owner_id = ${owner} AND c.use_yn = 'Y'
      )
    ORDER BY character_id, sort_order, id
  ` as EntryRow[];
  return rows.map(serializeEntry);
}

export async function getActiveEntry(sql: SqlClient, owner: OwnerId, rootId: string): Promise<Entry | null> {
  const root = validateId(rootId, "root_id");
  const [row] = await sql`
    SELECT * FROM entry WHERE owner_id = ${owner} AND root_id = ${root} AND use_yn = 'Y'
      AND EXISTS (
        SELECT 1 FROM game_character c WHERE c.id = entry.character_id AND c.owner_id = ${owner} AND c.use_yn = 'Y'
      )
  ` as EntryRow[];
  return row ? serializeEntry(row) : null;
}

export async function setEntryOrder(sql: SqlClient, owner: OwnerId, rootId: string, order: number): Promise<boolean> {
  const root = validateId(rootId, "root_id");
  const sortOrder = validateSortOrder(order);
  const rows = await sql`
    UPDATE entry SET sort_order = ${sortOrder} WHERE owner_id = ${owner} AND root_id = ${root} AND use_yn = 'Y'
      AND EXISTS (
        SELECT 1 FROM game_character c WHERE c.id = entry.character_id AND c.owner_id = ${owner} AND c.use_yn = 'Y'
      )
    RETURNING id
  `;
  return rows.length > 0;
}

export async function listEntries(
  sql: SqlClient, owner: OwnerId,
  filters: { period_kind?: PeriodKind; character_id?: string | null } = {},
): Promise<Entry[]> {
  const period = filters.period_kind === undefined ? null : validatePeriodKind(filters.period_kind);
  const character = filters.character_id == null ? null : validateId(filters.character_id, "character_id");
  const rows = await sql`
    SELECT * FROM entry
    WHERE owner_id = ${owner} AND use_yn = 'Y'
      AND EXISTS (
        SELECT 1 FROM game_character c WHERE c.id = entry.character_id AND c.owner_id = ${owner} AND c.use_yn = 'Y'
      )
      AND (${period}::text IS NULL OR period_kind = ${period})
      AND (${filters.character_id === undefined} OR character_id IS NOT DISTINCT FROM ${character}::bigint)
    ORDER BY sort_order, id
  ` as EntryRow[];
  return rows.map(serializeEntry);
}

export async function getEntryHistory(sql: SqlClient, owner: OwnerId, rootId: string): Promise<Entry[]> {
  const root = validateId(rootId, "root_id");
  const rows = await sql`SELECT * FROM entry WHERE owner_id = ${owner} AND root_id = ${root} ORDER BY id` as EntryRow[];
  return rows.map(serializeEntry);
}
