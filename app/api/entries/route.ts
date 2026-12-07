import { connectDatabase } from "../../../db/client";
import { createEntry } from "../../../db/entries";
import type { EntryInput } from "../../../lib/validate";
import { json, jsonBody, withOwner } from "../_lib/handler";

export function POST(request: Request): Promise<Response> {
  return withOwner(request, async (owner) => {
    const input = await jsonBody<EntryInput>(request);
    const entry = await createEntry(connectDatabase(), owner, input);
    return json({ ok: true, entry }, { revalidate: "/register" });
  });
}
