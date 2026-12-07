import type { SqlClient } from "../../../../db/client";
import { getDayPlan, type ReviseDayPlanResult } from "../../../../db/day-plan";
import type { OwnerId } from "../../../../db/owner";
import { todaySeoul } from "../../../../lib/time";
import { json, notFound } from "../../_lib/handler";

export async function revisionResponse(sql: SqlClient, owner: OwnerId, now: Date, result: ReviseDayPlanResult) {
  const stored = await getDayPlan(sql, owner, todaySeoul(now));
  if (!stored) return notFound("plan_id", "오늘 계획을 다시 열어 주세요.");
  const conflict = "conflict" in result;
  return json({ ok: true, stored, conflict }, { status: conflict ? 409 : 200, revalidate: "/" });
}
