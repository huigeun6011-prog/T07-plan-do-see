import { connectDatabase } from "../../../../db/client";
import type { OwnerId } from "../../../../db/owner";
import { completeTodo, uncompleteTodo, type TodoRunMode } from "../../../../db/runs";
import { getTodo } from "../../../../db/todos";
import { todaySeoul } from "../../../../lib/time";
import { validateId } from "../../../../lib/validate";
import { json, notFound } from "../../_lib/handler";

export function missingTodo(): Response {
  return notFound("todo_id", "할 일을 확인하세요.");
}

export async function setProgress(
  owner: OwnerId, todoId: string, mode: TodoRunMode, done: boolean, units?: number,
): Promise<Response> {
  const id = validateId(todoId, "todo_id");
  const sql = connectDatabase();
  if (!await getTodo(sql, owner, id)) return missingTodo();
  const now = new Date();
  if (!done) {
    const changed = await uncompleteTodo(sql, owner, id, todaySeoul(now), mode);
    return json({ ok: true, run: null }, { revalidate: changed ? "/" : undefined });
  }
  const result = await completeTodo(sql, owner, id, now, units === undefined ? undefined : { units }, mode);
  if ("alreadyDone" in result) return json({ message: "이미 다른 날 완료했습니다." }, { status: 409 });
  return json({ ok: true, run: result.run }, { revalidate: "/" });
}
