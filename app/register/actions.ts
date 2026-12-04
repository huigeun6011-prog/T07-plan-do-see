"use server";

import { revalidatePath } from "next/cache";
import { createCharacter, renameCharacter } from "../../db/characters";
import { connectDatabase } from "../../db/client";
import { bossSlotRequests, checkBossSlots } from "../../db/entry-limits";
import { createEntry, deleteEntry, editEntry } from "../../db/entries";
import { commitEntryLines, reorderCharacters, reorderEntries } from "../../db/register";
import { parseEntryLines } from "../../lib/entry-lines";
import { ValidationError } from "../../lib/validate";
import { entryEditActionResult, withRegistrationResult } from "./action-result";
import type {
  Character, Entry, EntryInput, EntryLineDefaults, EntryLinePreview, RegistrationActionResult,
} from "./types";

export async function addCharacterAction(name: string): Promise<RegistrationActionResult<{ character: Character }>> {
  return withRegistrationResult(async (owner) => {
    const character = await createCharacter(connectDatabase(), owner, name);
    revalidatePath("/register");
    return { ok: true, character };
  });
}

export async function renameCharacterAction(id: string, name: string): Promise<RegistrationActionResult<{ character: Character }>> {
  return withRegistrationResult(async (owner) => {
    const character = await renameCharacter(connectDatabase(), owner, id, name);
    if (!character) throw new ValidationError("character_id", "캐릭터를 확인하세요.");
    revalidatePath("/register");
    return { ok: true, character };
  });
}

export async function reorderCharactersAction(ids: string[]): Promise<RegistrationActionResult<{ changed: number }>> {
  return withRegistrationResult(async (owner) => {
    const changed = await reorderCharacters(connectDatabase(), owner, ids);
    if (changed) revalidatePath("/register");
    return { ok: true, changed };
  });
}

export async function addEntryAction(input: EntryInput): Promise<RegistrationActionResult<{ entry: Entry }>> {
  return withRegistrationResult(async (owner) => {
    const entry = await createEntry(connectDatabase(), owner, input);
    revalidatePath("/register");
    return { ok: true, entry };
  });
}

export async function saveEntryAction(
  rootId: string, expectedVersionId: string, input: EntryInput,
): Promise<RegistrationActionResult<{ id: string }>> {
  return withRegistrationResult(async (owner) => {
    const result = entryEditActionResult(await editEntry(connectDatabase(), owner, rootId, expectedVersionId, input));
    if (result.ok) revalidatePath("/register");
    return result;
  });
}

export async function removeEntryAction(rootId: string): Promise<RegistrationActionResult<{ removed: boolean }>> {
  return withRegistrationResult(async (owner) => {
    const removed = await deleteEntry(connectDatabase(), owner, rootId);
    if (!removed) throw new ValidationError("root_id", "등록을 확인하세요.");
    revalidatePath("/register");
    return { ok: true, removed };
  });
}

export async function reorderEntriesAction(ids: string[]): Promise<RegistrationActionResult<{ changed: number }>> {
  return withRegistrationResult(async (owner) => {
    const changed = await reorderEntries(connectDatabase(), owner, ids);
    if (changed) revalidatePath("/register");
    return { ok: true, changed };
  });
}

export async function previewEntryLinesAction(
  text: string, defaults: EntryLineDefaults,
): Promise<RegistrationActionResult<EntryLinePreview>> {
  return withRegistrationResult<EntryLinePreview>(async (owner) => {
    const preview = parseEntryLines(text, defaults);
    try {
      const requests = bossSlotRequests(preview.rows.map(({ input }) => input));
      if (requests.length) await checkBossSlots(connectDatabase(), owner, requests);
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
      preview.errors.push({ line: 0, field: error.field, message: error.message });
    }
    return { ok: true, ...preview };
  });
}

export async function commitEntryLinesAction(
  text: string, defaults: EntryLineDefaults,
): Promise<RegistrationActionResult<{ entries: Entry[] }>> {
  return withRegistrationResult<{ entries: Entry[] }>(async (owner) => {
    const { rows, errors } = parseEntryLines(text, defaults);
    if (errors.length) return { ok: false, field: "text", message: errors[0].message, errors };
    if (!rows.length) return { ok: false, field: "text", message: "등록할 줄을 입력하세요." };
    const { entries, conflictingLines } = await commitEntryLines(connectDatabase(), owner, rows, new Date());
    if (conflictingLines.length) {
      return { ok: false, field: "title", message: "이미 등록된 제목이 있습니다.", conflictingLines };
    }
    revalidatePath("/register");
    return { ok: true, entries };
  });
}
