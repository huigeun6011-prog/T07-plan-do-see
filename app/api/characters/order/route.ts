import { connectDatabase } from "../../../../db/client";
import { reorderCharacters } from "../../../../db/register";
import { json, jsonBody, withOwner } from "../../_lib/handler";

export function PUT(request: Request): Promise<Response> {
  return withOwner(request, async (owner) => {
    const { ids } = await jsonBody<{ ids: string[] }>(request);
    const changed = await reorderCharacters(connectDatabase(), owner, ids);
    return json({ ok: true, changed }, { revalidate: changed ? "/register" : undefined });
  });
}
