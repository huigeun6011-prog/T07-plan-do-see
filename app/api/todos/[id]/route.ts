import { connectDatabase } from "../../../../db/client";
import { deleteTodo, getTodo, updateTodo } from "../../../../db/todos";
import { validateDate, validateRunDate, ValidationError, type TodoPatch } from "../../../../lib/validate";
import { json, jsonBody, withOwner } from "../../_lib/handler";
import { missingTodo } from "../_lib/progress";

type TodoPatchBody = Omit<TodoPatch, "due_at"> & {
  due_at?: string;
  owner?: unknown;
  owner_id?: unknown;
  ownerId?: unknown;
};

function parseDueAt(value: unknown): Date {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    throw new ValidationError("due_at", "Use an ISO timestamp.");
  }
  try {
    validateRunDate(value.slice(0, 10));
  } catch {
    throw new ValidationError("due_at", "Use a valid date.");
  }
  return validateDate(new Date(value), "due_at");
}

export function GET(request: Request, { params }: RouteContext<"/api/todos/[id]">): Promise<Response> {
  return withOwner(request, async (owner) => {
    const { id } = await params;
    const todo = await getTodo(connectDatabase(), owner, id);
    return todo ? json({ ok: true, todo }) : missingTodo();
  });
}

export function PATCH(request: Request, { params }: RouteContext<"/api/todos/[id]">): Promise<Response> {
  return withOwner(request, async (owner) => {
    const { id } = await params;
    const { owner: _owner, owner_id: _ownerId, ownerId: _ownerHint, due_at, ...fields } =
      await jsonBody<TodoPatchBody>(request);
    const patch = due_at === undefined ? fields : { ...fields, due_at: parseDueAt(due_at) };
    const todo = await updateTodo(connectDatabase(), owner, id, patch);
    return todo ? json({ ok: true, todo }, { revalidate: "/" }) : missingTodo();
  });
}

export function DELETE(request: Request, { params }: RouteContext<"/api/todos/[id]">): Promise<Response> {
  return withOwner(request, async (owner) => {
    const { id } = await params;
    const removed = await deleteTodo(connectDatabase(), owner, id);
    return removed ? json({ ok: true, removed }, { revalidate: "/" }) : missingTodo();
  });
}
