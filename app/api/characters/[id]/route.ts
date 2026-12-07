import { renameCharacter, setCharacterColor } from "../../../../db/characters";
import { connectDatabase } from "../../../../db/client";
import { validateId, ValidationError } from "../../../../lib/validate";
import { json, jsonBody, notFound, withOwner } from "../../_lib/handler";

export function PATCH(request: Request, { params }: RouteContext<"/api/characters/[id]">): Promise<Response> {
  return withOwner(request, async (owner) => {
    const { id } = await params;
    const { name, color } = await jsonBody<{ name?: string; color?: unknown }>(request);
    const oneField = () => new ValidationError("body", "캐릭터 이름 또는 색상 중 하나를 선택하세요.");
    if (name !== undefined) {
      if (color !== undefined) throw oneField();
      const character = await renameCharacter(connectDatabase(), owner, id, name);
      if (!character) return notFound("character_id", "캐릭터를 확인하세요.");
      return json({ ok: true, character }, { revalidate: "/register" });
    }
    if (color === undefined) throw oneField();
    const characterId = validateId(id, "character_id", "캐릭터를 확인하세요.");
    try {
      const changed = await setCharacterColor(connectDatabase(), owner, characterId, color);
      return json({ ok: true }, { revalidate: changed ? "/" : undefined });
    } catch (error) {
      if (error instanceof ValidationError && error.field === "character_id") {
        return notFound("character_id", "캐릭터를 확인하세요.");
      }
      throw error;
    }
  });
}
