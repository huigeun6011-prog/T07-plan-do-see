import { connectDatabase } from "../../../../db/client";
import { listEntries } from "../../../../db/entries";
import { reorderEntries } from "../../../../db/register";
import { json, notFound, withOwner } from "../../_lib/handler";
import { orderIds } from "../../_lib/order";

export function PUT(request: Request): Promise<Response> {
  return withOwner(request, async (owner) => {
    const ids = await orderIds(request, "root_id");
    if (!ids.length) return json({ ok: true, changed: 0 });
    const sql = connectDatabase();
    const owned = new Set((await listEntries(sql, owner)).map(({ root_id }) => root_id));
    if (ids.some((id) => !owned.has(id))) return notFound("root_id", "등록을 확인하세요.");
    const changed = await reorderEntries(sql, owner, ids);
    return json({ ok: true, changed }, { revalidate: changed ? "/register" : undefined });
  });
}
