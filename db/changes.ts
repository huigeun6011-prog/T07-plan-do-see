import type { OwnerId } from "./owner";
import type { ApplyResult, Change, ChangeResult, EntryFields } from "../lib/changes";
import { entryKind } from "../lib/limits";
import { todaySeoul } from "../lib/time";
import { koMessage } from "../lib/ui/messages";
import { type EntryInput, validateDate, validateId, validateName, validateRunDate, validateUnitsToday, ValidationError } from "../lib/validate";
import {
  createCharacter, getCharacter, hideCharacter, renameCharacter, setCharacterColor,
} from "./characters";
import type { SqlClient } from "./client";
import { decideWeekRetro } from "./weekly-retro";
import { setPickMissReason } from "./day-plan";
import { createEntry, deleteEntry, editEntry, getActiveEntry, hideEntry, restoreEntry, type Entry } from "./entries";
import { reorderCharacters, reorderOwnerEntries } from "./register";
import { completeTodo, LOCKED_RUN_MESSAGE, setMissReason, setRunMinutes, setRunTimes, uncompleteTodo, type TodoRunMode } from "./runs";

const DEPENDENCY_MESSAGE = "먼저 추가해야 하는 항목이 반영되지 않았습니다.";
const STALE_ENTRY_MESSAGE = "등록이 바뀌었습니다. 새로고침 후 다시 시도하세요.";

function inputFields(fields: EntryFields, characterId: string): EntryInput {
  if (fields.kind !== "boss" && fields.kind !== "mission") {
    throw new ValidationError("kind", "등록할 항목의 종류를 확인하세요.");
  }
  const boss = fields.kind === "boss";
  if (fields.targetCount === undefined) throw new ValidationError("target_count", "목표 횟수를 입력하세요.");
  if (typeof fields.memo !== "string") throw new ValidationError("memo", "메모는 글로 입력하세요.");
  if (boss && typeof fields.rewardMeso !== "number") throw new ValidationError("reward_meso", "보상은 숫자로 입력하세요.");
  if (boss && typeof fields.doping !== "string") throw new ValidationError("doping", "도핑은 글로 입력하세요.");
  return {
    character_id: characterId,
    title: fields.title,
    period_kind: fields.cycle,
    clear_minutes: fields.minutes,
    party_size: boss ? fields.partySize : 1,
    reward_meso: boss ? Math.floor(fields.rewardMeso) : 0,
    doping: boss ? fields.doping || "base" : fields.doping,
    memo: fields.memo,
    target_count: fields.targetCount,
    tags: [fields.kind],
  };
}

function savedFields(entry: Entry): EntryFields {
  return {
    kind: entryKind(entry.tags), title: entry.title, cycle: entry.period_kind, minutes: entry.clear_minutes,
    partySize: entry.party_size, rewardMeso: Number(entry.reward_meso), doping: entry.doping,
    memo: entry.memo, targetCount: entry.target_count,
  };
}

type TempKind = "character" | "entry";
type TempRef = { kind: TempKind; id: string | null; version?: string };

export async function applyChanges(
  sql: SqlClient, owner: OwnerId, changes: Change[], now: Date, onChange?: () => void,
): Promise<ApplyResult> {
  if (!Array.isArray(changes)) throw new ValidationError("changes", "반영할 변경 목록을 확인하세요.");
  const today = todaySeoul(validateDate(now, "now"));
  const refs = new Map<string, TempRef>();
  const results: ChangeResult[] = [];

  function reserve(value: string, kind: TempKind): TempRef {
    if (typeof value !== "string" || !value.trim() || value.length > 200 || /^\d+$/.test(value) || refs.has(value)) {
      throw new ValidationError("temp_id", "임시 항목 식별자를 확인하세요.");
    }
    const ref: TempRef = { kind, id: null };
    refs.set(value, ref);
    return ref;
  }

  function resolve(value: string, kind: TempKind, version = false): string {
    const ref = refs.get(value);
    if (ref?.kind === kind && ref.id !== null) return version ? ref.version ?? ref.id : ref.id;
    if (typeof value === "string" && /^\d+$/.test(value)) return validateId(value, kind);
    throw new ValidationError(kind, DEPENDENCY_MESSAGE);
  }

  async function todoId(value: string): Promise<string> {
    if (!refs.has(value)) return validateId(value, "todo_id");
    const root = resolve(value, "entry");
    const [todo] = await sql`
      SELECT t.id FROM todo t
      JOIN plan p ON p.root_id = t.plan_id AND p.owner_id = ${owner} AND p.use_yn = 'Y'
      JOIN entry e ON e.root_id = t.entry_id AND e.owner_id = ${owner} AND e.use_yn = 'Y' AND e.period_kind = p.period_kind
      JOIN game_character c ON c.id = t.character_id AND c.owner_id = ${owner} AND c.use_yn = 'Y'
      WHERE t.owner_id = ${owner} AND t.entry_id = ${root} AND t.use_yn = 'Y' AND p.starts_at <= ${now} AND p.ends_at > ${now}
    `;
    if (typeof todo?.id !== "string") throw new ValidationError("todo_id", DEPENDENCY_MESSAGE);
    return todo.id;
  }

  function runDate(value: string): string {
    const day = validateRunDate(value);
    if (day < today) throw new ValidationError("run_date", LOCKED_RUN_MESSAGE);
    if (day !== today) throw new ValidationError("run_date", "오늘 날짜의 기록만 수정할 수 있습니다.");
    return day;
  }

  async function setProgress(id: string, day: string, mode: TodoRunMode, units: number): Promise<boolean> {
    if (units === 0) return uncompleteTodo(sql, owner, id, day, mode);
    const result = await completeTodo(sql, owner, id, now, { units }, mode);
    if ("alreadyDone" in result) throw new ValidationError("run_date", LOCKED_RUN_MESSAGE);
    return true;
  }

  async function apply(change: Change): Promise<{ changed: boolean; id?: string }> {
    switch (change.op) {
      case "character.add": {
        const ref = reserve(change.tempId, "character");
        if (change.color === undefined) throw new ValidationError("color", "캐릭터 색상을 확인하세요.");
        const character = await createCharacter(sql, owner, change.name, change.color);
        ref.id = character.id;
        return { changed: true, id: ref.id };
      }
      case "character.rename": {
        const id = resolve(change.characterId, "character");
        const name = validateName(change.name);
        const character = await getCharacter(sql, owner, id);
        if (!character) throw new ValidationError("character_id", "캐릭터를 확인하세요.");
        if (character.name === name) return { changed: false };
        if (!await renameCharacter(sql, owner, id, name)) throw new ValidationError("character_id", "캐릭터를 확인하세요.");
        return { changed: true };
      }
      case "character.color":
        return { changed: await setCharacterColor(sql, owner, resolve(change.characterId, "character"), change.color) };
      case "character.hide":
        return { changed: await hideCharacter(sql, owner, resolve(change.characterId, "character")) };
      case "characters.order":
        return { changed: await reorderCharacters(sql, owner, change.ids.map((id) => resolve(id, "character")), true) > 0 };
      case "entry.add": {
        const ref = reserve(change.tempId, "entry");
        const entry = await createEntry(sql, owner, inputFields(change.fields, resolve(change.characterId, "character")), now);
        ref.id = entry.root_id;
        return { changed: true, id: ref.id };
      }
      case "entry.edit": {
        const root = resolve(change.rootId, "entry");
        const expected = resolve(change.expectedVersion, "entry", true);
        const entry = await getActiveEntry(sql, owner, root);
        if (!entry || entry.id !== expected) throw new ValidationError("entry", STALE_ENTRY_MESSAGE);
        if (entry.character_id === null) throw new ValidationError("character_id", "캐릭터를 선택하세요.");
        if (!change.fields || typeof change.fields !== "object" || Array.isArray(change.fields)) {
          throw new ValidationError("fields", "수정할 등록 정보를 확인하세요.");
        }
        const previous = savedFields(entry);
        const fields = { ...previous, ...change.fields };
        const input = inputFields(fields, entry.character_id);
        // Keep unrelated tags (used by retros) while replacing the kind marker.
        input.tags = fields.kind === previous.kind
          ? entry.tags : [...entry.tags.filter((tag) => tag !== "boss" && tag !== "mission"), fields.kind];
        const result = await editEntry(sql, owner, root, expected, input, now);
        if ("conflict" in result) throw new ValidationError("entry", STALE_ENTRY_MESSAGE);
        const ref = refs.get(change.rootId);
        if (ref) ref.version = result.id;
        return { changed: true };
      }
      case "entry.delete":
        return { changed: await deleteEntry(sql, owner, resolve(change.rootId, "entry"), now) };
      case "entry.hide":
        if (!await hideEntry(sql, owner, resolve(change.rootId, "entry"), now)) throw new ValidationError("entry", "숨길 수 있는 미션이 아닙니다.");
        return { changed: true };
      case "entry.restore":
        if (!await restoreEntry(sql, owner, resolve(change.rootId, "entry"), now)) throw new ValidationError("entry", "숨긴 미션이 아닙니다.");
        return { changed: true };
      case "entries.order": {
        const id = resolve(change.characterId, "character");
        return { changed: await reorderOwnerEntries(sql, owner, id, change.rootIds.map((root) => resolve(root, "entry"))) > 0 };
      }
      case "todo.done": {
        const day = runDate(change.runDate);
        if (typeof change.done !== "boolean") throw new ValidationError("done", "완료 여부를 확인하세요.");
        return { changed: await setProgress(await todoId(change.todoId), day, "plain", Number(change.done)) };
      }
      case "todo.units": {
        const day = runDate(change.runDate);
        return { changed: await setProgress(await todoId(change.todoId), day, "cumulative", validateUnitsToday(change.units)) };
      }
      case "todo.minutes": {
        const day = runDate(change.runDate);
        const run = await setRunMinutes(sql, owner, await todoId(change.todoId), day, change.minutes, now);
        if (!run && change.minutes !== null) {
          throw new ValidationError("todo_id", "소요 시간을 입력할 오늘의 기록이 없습니다.");
        }
        return { changed: run !== null };
      }
      case "run.times": {
        const day = runDate(change.runDate);
        return { changed: await setRunTimes(sql, owner, await todoId(change.todoId), day, change.startedAt, change.endedAt, now, change.seconds) };
      }
      case "pick.miss":
        return { changed: await setPickMissReason(sql, owner, change.planId, await todoId(change.todoId), change.reason) };
      case "todo.miss": {
        let changed = false;
        const todo = await setMissReason(sql, owner, await todoId(change.todoId), change.reason, () => { changed = true; });
        if (!todo) throw new ValidationError("todo_id", "차단 사유를 기록할 할 일이 없습니다.");
        return { changed };
      }
      case "retro.decide":
        return { changed: await decideWeekRetro(sql, owner, change.planId, change.changes, now) };
      default:
        throw new ValidationError("op", "반영할 변경의 종류를 확인하세요.");
    }
  }

  let changed = false;
  for (const [index, change] of changes.entries()) {
    try {
      const result = await apply(change);
      changed ||= result.changed;
      results.push(result.id === undefined ? { index, ok: true } : { index, ok: true, id: result.id });
    } catch (error) {
      const message = error instanceof ValidationError
        ? koMessage(error.field, error.message, "입력값을 확인하세요.")
        : "변경을 반영하지 못했습니다. 다시 시도하세요.";
      results.push({ index, ok: false, message });
    }
  }
  if (changed) onChange?.();
  return { results };
}
