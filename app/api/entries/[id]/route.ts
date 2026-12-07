import { connectDatabase } from "../../../../db/client";
import { deleteEntry, editEntry, getActiveEntry } from "../../../../db/entries";
import { type EntryInput, validateId, ValidationError } from "../../../../lib/validate";
import { json, jsonBody, notFound, withOwner } from "../../_lib/handler";

function missingEntry(): Response {
  return notFound("root_id", "등록을 확인하세요.");
}

export function GET(request: Request, { params }: RouteContext<"/api/entries/[id]">): Promise<Response> {
  return withOwner(request, async (owner) => {
    const { id } = await params;
    const entry = await getActiveEntry(connectDatabase(), owner, id);
    return entry ? json({ ok: true, entry }) : missingEntry();
  });
}

export function PATCH(request: Request, { params }: RouteContext<"/api/entries/[id]">): Promise<Response> {
  return withOwner(request, async (owner) => {
    const { id } = await params;
    const { expectedVersionId, input } = await jsonBody<{ expectedVersionId: string; input: EntryInput }>(request);
    const rootId = validateId(id, "root_id");
    validateId(expectedVersionId, "id");
    if (input === null || typeof input !== "object" || Array.isArray(input)) {
      throw new ValidationError("input", "Send an entry object.");
    }
    const sql = connectDatabase();
    if (!await getActiveEntry(sql, owner, rootId)) return missingEntry();
    const result = await editEntry(sql, owner, rootId, expectedVersionId, input);
    if ("conflict" in result) {
      return json({ message: "다른 곳에서 먼저 수정되었습니다. 새로고침하세요." }, { status: 409 });
    }
    return json({ ok: true, id: result.id }, { revalidate: "/register" });
  });
}

export function DELETE(request: Request, { params }: RouteContext<"/api/entries/[id]">): Promise<Response> {
  return withOwner(request, async (owner) => {
    const { id } = await params;
    const removed = await deleteEntry(connectDatabase(), owner, id);
    if (!removed) return missingEntry();
    return json({ ok: true, removed }, { revalidate: "/register" });
  });
}
