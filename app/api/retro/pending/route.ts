import { connectDatabase } from "../../../../db/client";
import { getPendingWeekRetro } from "../../../../db/weekly-retro";
import { decisionRows } from "../../../../lib/ui/retro";
import { json, withOwner } from "../../_lib/handler";

export function GET(request: Request): Promise<Response> {
  return withOwner(request, async (owner) => {
    const pending = await getPendingWeekRetro(connectDatabase(), owner, new Date());
    const retro = pending ? {
      planId: pending.plan.root_id, title: pending.plan.title, rows: decisionRows(pending.rows),
    } : null;
    return json({ ok: true, retro });
  });
}
