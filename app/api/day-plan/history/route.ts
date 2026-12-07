import { connectDatabase } from "../../../../db/client";
import { getDayPlanHistory } from "../../../../db/day-plan";
import { validateRunDate } from "../../../../lib/validate";
import { json, withOwner } from "../../_lib/handler";

export function GET(request: Request): Promise<Response> {
  return withOwner(request, async (owner) => {
    const today = validateRunDate(new URL(request.url).searchParams.get("today"));
    const history = await getDayPlanHistory(connectDatabase(), owner, today);
    return json({ ok: true, history });
  });
}
