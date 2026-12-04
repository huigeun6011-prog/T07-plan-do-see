import type { OwnerId } from "./owner";
import { type SqlClient, violatesConstraint } from "./client";
import { lockBossCharacters } from "./entry-limits";
import { CHARACTER_COLORS } from "../lib/character-colors";
import { validateId, validateName, validateSortOrder, ValidationError } from "../lib/validate";

type CharacterRow = { id: string; name: string; sort_order: number; created_at: Date; color: string | null };
export type Character = Omit<CharacterRow, "created_at"> & { created_at: string };

function serialize(row: CharacterRow): Character {
  return { ...row, created_at: row.created_at.toISOString() };
}

function validateColor(color: unknown): string | null {
  if (color === null || (typeof color === "string" && CHARACTER_COLORS.includes(color))) return color;
  throw new ValidationError("color", "선택할 수 있는 캐릭터 색상을 확인하세요.");
}

export async function createCharacter(sql: SqlClient, owner: OwnerId, name: string, color: string | null = null): Promise<Character> {
  const cleanName = validateName(name);
  const cleanColor = validateColor(color);
  try {
    const [row] = await sql`
      INSERT INTO game_character (owner_id, name, color) VALUES (${owner}, ${cleanName}, ${cleanColor})
      RETURNING id, name, sort_order, created_at, color
    ` as CharacterRow[];
    return serialize(row);
  } catch (error) {
    if (violatesConstraint(error, "game_character_one_active_name")) {
      throw new ValidationError("name", "This name already exists.");
    }
    throw error;
  }
}

export async function listCharacters(sql: SqlClient, owner: OwnerId): Promise<Character[]> {
  const rows = await sql`
    SELECT id, name, sort_order, created_at, color FROM game_character WHERE owner_id = ${owner} AND use_yn = 'Y' ORDER BY sort_order, id
  ` as CharacterRow[];
  return rows.map(serialize);
}

export async function getCharacter(sql: SqlClient, owner: OwnerId, id: string): Promise<Character | null> {
  const characterId = validateId(id, "id");
  const [row] = await sql`
    SELECT id, name, sort_order, created_at, color FROM game_character WHERE owner_id = ${owner} AND id = ${characterId} AND use_yn = 'Y'
  ` as CharacterRow[];
  return row ? serialize(row) : null;
}

export async function renameCharacter(sql: SqlClient, owner: OwnerId, id: string, name: string): Promise<Character | null> {
  const characterId = validateId(id, "id");
  const cleanName = validateName(name);
  try {
    const [row] = await sql`
      UPDATE game_character SET name = ${cleanName} WHERE owner_id = ${owner} AND id = ${characterId} AND use_yn = 'Y'
      RETURNING id, name, sort_order, created_at, color
    ` as CharacterRow[];
    return row ? serialize(row) : null;
  } catch (error) {
    if (violatesConstraint(error, "game_character_one_active_name")) {
      throw new ValidationError("name", "This name already exists.");
    }
    throw error;
  }
}

export async function setCharacterOrder(sql: SqlClient, owner: OwnerId, id: string, order: number): Promise<Character | null> {
  const characterId = validateId(id, "id");
  const sortOrder = validateSortOrder(order);
  const [row] = await sql`
    UPDATE game_character SET sort_order = ${sortOrder} WHERE owner_id = ${owner} AND id = ${characterId} AND use_yn = 'Y'
    RETURNING id, name, sort_order, created_at, color
  ` as CharacterRow[];
  return row ? serialize(row) : null;
}

export async function setCharacterColor(sql: SqlClient, owner: OwnerId, id: string, color: unknown): Promise<boolean> {
  const idError = () => new ValidationError("character_id", "캐릭터를 확인하세요.");
  let characterId: string;
  try {
    characterId = validateId(id, "character_id");
  } catch {
    throw idError();
  }
  const cleanColor = validateColor(color);
  const [{ changed, found }] = await sql`
    WITH updated AS (
      UPDATE game_character SET color = ${cleanColor}
      WHERE owner_id = ${owner} AND id = ${characterId} AND use_yn = 'Y' AND color IS DISTINCT FROM ${cleanColor}
      RETURNING id
    )
    SELECT EXISTS (SELECT 1 FROM updated) AS changed,
      EXISTS (SELECT 1 FROM game_character WHERE owner_id = ${owner} AND id = ${characterId} AND use_yn = 'Y') AS found
  ` as { changed: boolean; found: boolean }[];
  if (!found) throw idError();
  return changed;
}

export async function hideCharacter(sql: SqlClient, owner: OwnerId, id: string): Promise<boolean> {
  const characterId = validateId(id, "character_id");
  const [, rows] = await sql.transaction((tx) => [
    lockBossCharacters(tx, owner, [characterId]),
    tx`
      UPDATE game_character SET use_yn = 'N' WHERE owner_id = ${owner} AND id = ${characterId} AND use_yn = 'Y'
      RETURNING id
    `,
  ], { isolationLevel: "ReadCommitted" });
  return rows.length > 0;
}
