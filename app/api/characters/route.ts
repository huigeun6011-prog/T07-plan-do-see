import { createCharacter, listCharacters } from "../../../db/characters";
import { connectDatabase } from "../../../db/client";
import { json, jsonBody, withOwner } from "../_lib/handler";

export function GET(request: Request): Promise<Response> {
  return withOwner(request, async (owner) => {
    const characters = await listCharacters(connectDatabase(), owner);
    return json({ ok: true, characters });
  });
}

export function POST(request: Request): Promise<Response> {
  return withOwner(request, async (owner) => {
    const { name } = await jsonBody<{ name: string }>(request);
    const character = await createCharacter(connectDatabase(), owner, name);
    return json({ ok: true, character }, { revalidate: "/register" });
  });
}
