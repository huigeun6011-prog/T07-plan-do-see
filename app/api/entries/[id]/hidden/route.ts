import { connectDatabase } from "../../../../../db/client";
import { hideEntry, restoreEntry } from "../../../../../db/entries";
import { ValidationError } from "../../../../../lib/validate";
import { json, jsonBody, notFound, withOwner } from "../../../_lib/handler";

// { hidden: true } hides a mission, { hidden: false } restores it (ADR 0019).
export function PUT(request: Request, { params }: RouteContext<"/api/entries/[id]/hidden">): Promise<Response> {
  return withOwner(request, async (owner) => {
    const { hidden } = await jsonBody<{ hidden: unknown }>(request);
    if (typeof hidden !== "boolean") throw new ValidationError("hidden", "숨김 여부를 선택하세요.");
    const { id } = await params;
    const sql = connectDatabase();
    const now = new Date();
    const changed = hidden ? await hideEntry(sql, owner, id, now) : await restoreEntry(sql, owner, id, now);
    if (!changed) return notFound("root_id", "등록을 확인하세요.");
    return json({ ok: true }, { revalidate: "/register" });
  });
}
