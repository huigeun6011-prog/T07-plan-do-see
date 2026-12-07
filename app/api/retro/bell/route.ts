import { connectDatabase } from "../../../../db/client";
import { getLatestClosedWeekRetro } from "../../../../db/weekly-retro";
import { json, withOwner } from "../../_lib/handler";

export function GET(request: Request): Promise<Response> {
  return withOwner(request, async (owner) => {
    const bell = await getLatestClosedWeekRetro(connectDatabase(), owner, new Date());
    return json({ ok: true, bell });
  });
}
