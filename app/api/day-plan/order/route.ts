import { connectDatabase } from "../../../../db/client";
import { reorderDayPlan, type ReorderDayPlanInput } from "../../../../db/day-plan";
import { jsonBody, withOwner } from "../../_lib/handler";
import { revisionResponse } from "../_lib/result";

export function PUT(request: Request): Promise<Response> {
  return withOwner(request, async (owner) => {
    const raw = await jsonBody<ReorderDayPlanInput>(request, "picks");
    const sql = connectDatabase();
    const now = new Date();
    const result = await reorderDayPlan(sql, owner, raw, now);
    return revisionResponse(sql, owner, now, result);
  });
}
