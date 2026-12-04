"use server";

import { revalidatePath } from "next/cache";
import { setCharacterColor } from "../../db/characters";
import { applyChanges } from "../../db/changes";
import { connectDatabase } from "../../db/client";
import type { OwnerId } from "../../db/owner";
import { completeTodo, setRunMinutes, uncompleteTodo, type TodoRunMode } from "../../db/runs";
import { getTodo } from "../../db/todos";
import { loadWeek } from "../../db/week";
import type { ApplyResult, Change } from "../../lib/changes";
import { todaySeoul } from "../../lib/time";
import { validateUnitsToday, ValidationError } from "../../lib/validate";
import { withRegistrationResult } from "../register/action-result";
import type { Run, WeekActionResult, WeekData } from "./types";

export async function loadWeekAction(): Promise<WeekActionResult<{ data: WeekData }>> {
  return withRegistrationResult(async (owner) => ({ ok: true, data: await loadWeek(connectDatabase(), owner, new Date()) }));
}

// Applies the edit-mode draft in order and returns a result for each change.
export async function applyChangesAction(
  changes: Change[],
): Promise<WeekActionResult<{ data: ApplyResult }>> {
  return withRegistrationResult<{ data: ApplyResult }>(async (owner) => ({
    ok: true, data: await applyChanges(connectDatabase(), owner, changes, new Date(), () => revalidatePath("/")),
  }));
}

// The single-change actions stay available until the edit-mode UI switches to applyChangesAction.
export async function setCharacterColorAction(
  characterId: string, color: string | null,
): Promise<WeekActionResult<object>> {
  const result = await withRegistrationResult<object>(async (owner) => {
    if (await setCharacterColor(connectDatabase(), owner, characterId, color)) revalidatePath("/");
    return { ok: true };
  });
  if (result.ok) return { ok: true };
  if (result.code === "unauthenticated") return result;
  return { ok: false, message: result.message };
}

async function setProgress(
  owner: OwnerId, todoId: string, mode: TodoRunMode, done: boolean, units?: number,
): Promise<WeekActionResult<{ run: Run | null }>> {
  const sql = connectDatabase();
  const now = new Date();
  if (!done) {
    const changed = await uncompleteTodo(sql, owner, todoId, todaySeoul(now), mode);
    if (changed) revalidatePath("/");
    return { ok: true, run: null };
  }
  const result = await completeTodo(sql, owner, todoId, now, units === undefined ? undefined : { units }, mode);
  if ("alreadyDone" in result) return { ok: false, message: "이미 다른 날 완료했습니다." };
  revalidatePath("/");
  return { ok: true, run: result.run };
}

export async function setDoneAction(todoId: string, done: boolean): Promise<WeekActionResult<{ run: Run | null }>> {
  return withRegistrationResult<{ run: Run | null }>((owner) => {
    if (typeof done !== "boolean") throw new ValidationError("done", "완료 여부를 선택하세요.");
    return setProgress(owner, todoId, "plain", done);
  });
}

export async function setCountAction(todoId: string, unitsToday: number): Promise<WeekActionResult<{ run: Run | null }>> {
  return withRegistrationResult<{ run: Run | null }>((owner) => {
    const units = validateUnitsToday(unitsToday);
    return setProgress(owner, todoId, "cumulative", units > 0, units);
  });
}

export async function setMinutesAction(
  todoId: string, runDate: string, minutes: number | null,
): Promise<WeekActionResult<{ run: Run | null }>> {
  return withRegistrationResult(async (owner) => {
    const sql = connectDatabase();
    const run = await setRunMinutes(sql, owner, todoId, runDate, minutes, new Date());
    if (run) revalidatePath("/");
    if (!run && !await getTodo(sql, owner, todoId)) {
      throw new ValidationError("todo_id", "할 일을 확인하세요.");
    }
    return { ok: true, run };
  });
}
