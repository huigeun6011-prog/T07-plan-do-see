import { revalidatePath } from "next/cache";
import { applyChanges } from "../../../db/changes";
import { connectDatabase } from "../../../db/client";
import type { Change } from "../../../lib/changes";
import { json, jsonBody, withOwner } from "../_lib/handler";

export function POST(request: Request): Promise<Response> {
  return withOwner(request, async (owner) => {
    const { changes } = await jsonBody<{ changes: Change[] }>(request);
    const data = await applyChanges(connectDatabase(), owner, changes, new Date(), () => revalidatePath("/"));
    return json({ ok: true, data });
  });
}
