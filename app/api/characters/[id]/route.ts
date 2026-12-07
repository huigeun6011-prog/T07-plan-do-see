import { renameCharacter } from "../../../../db/characters";
import { connectDatabase } from "../../../../db/client";
import { json, jsonBody, notFound, withOwner } from "../../_lib/handler";

export function PATCH(request: Request, { params }: RouteContext<"/api/characters/[id]">): Promise<Response> {
  return withOwner(request, async (owner) => {
    const { id } = await params;
    const { name } = await jsonBody<{ name: string }>(request);
    const character = await renameCharacter(connectDatabase(), owner, id, name);
    if (!character) return notFound("character_id", "캐릭터를 확인하세요.");
    return json({ ok: true, character }, { revalidate: "/register" });
  });
}
