import { connectDatabase } from "../../../db/client";
import { listTodos } from "../../../db/todos";
import { json, withOwner } from "../_lib/handler";

export function GET(request: Request): Promise<Response> {
  return withOwner(request, async (owner) => {
    const params = new URL(request.url).searchParams;
    const todos = await listTodos(connectDatabase(), owner, {
      limit: params.has("limit") ? Number(params.get("limit")) : undefined,
      offset: params.has("offset") ? Number(params.get("offset")) : undefined,
    }, new Date());
    return json({ ok: true, todos });
  });
}
