import { listCharacters } from "../../../../db/characters";
import { connectDatabase } from "../../../../db/client";
import { reorderCharacters } from "../../../../db/register";
import { json, notFound, withOwner } from "../../_lib/handler";
import { orderIds } from "../../_lib/order";

export function PUT(request: Request): Promise<Response> {
  return withOwner(request, async (owner) => {
    const ids = await orderIds(request, "id");
    if (!ids.length) return json({ ok: true, changed: 0 });
    const sql = connectDatabase();
    const owned = new Set((await listCharacters(sql, owner)).map(({ id }) => id));
    if (ids.some((id) => !owned.has(id))) return notFound("character_id", "캐릭터를 확인하세요.");
    const changed = await reorderCharacters(sql, owner, ids);
    return json({ ok: true, changed }, { revalidate: changed ? "/register" : undefined });
  });
}
