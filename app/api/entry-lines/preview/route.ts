import { connectDatabase } from "../../../../db/client";
import { bossSlotRequests, checkBossSlots } from "../../../../db/entry-limits";
import { type EntryLineDefaults, parseEntryLines } from "../../../../lib/entry-lines";
import { ValidationError } from "../../../../lib/validate";
import { json, jsonBody, withOwner } from "../../_lib/handler";

export function POST(request: Request): Promise<Response> {
  return withOwner(request, async (owner) => {
    const { text, defaults } = await jsonBody<{ text: string; defaults: EntryLineDefaults }>(request);
    const preview = parseEntryLines(text, defaults);
    try {
      const requests = bossSlotRequests(preview.rows.map(({ input }) => input));
      if (requests.length) await checkBossSlots(connectDatabase(), owner, requests);
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
      preview.errors.push({ line: 0, field: error.field, message: error.message });
    }
    return json({ ok: true, ...preview });
  });
}
