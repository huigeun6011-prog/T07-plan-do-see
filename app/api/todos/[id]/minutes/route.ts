import { connectDatabase } from "../../../../../db/client";
import { setRunMinutes } from "../../../../../db/runs";
import { getTodo } from "../../../../../db/todos";
import { validateId, validateRunDate, validateRunMinutes } from "../../../../../lib/validate";
import { json, jsonBody, withOwner } from "../../../_lib/handler";
import { missingTodo } from "../../_lib/progress";

export function PUT(request: Request, { params }: RouteContext<"/api/todos/[id]/minutes">): Promise<Response> {
  return withOwner(request, async (owner) => {
    const { id } = await params;
    const { runDate, minutes } = await jsonBody<{ runDate: unknown; minutes: unknown }>(request);
    const todoId = validateId(id, "todo_id");
    const day = validateRunDate(runDate);
    const actualMinutes = validateRunMinutes(minutes);
    const sql = connectDatabase();
    if (!await getTodo(sql, owner, todoId)) return missingTodo();
    const run = await setRunMinutes(sql, owner, todoId, day, actualMinutes, new Date());
    return json({ ok: true, run }, { revalidate: run ? "/" : undefined });
  });
}
