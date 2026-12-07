import { connectDatabase } from "../../../db/client";
import { confirmDayPlan, getDayPlan, reviseDayPlan } from "../../../db/day-plan";
import { todaySeoul } from "../../../lib/time";
import { toConfirmInput, toReviseInput } from "../../../lib/ui/day";
import { ValidationError } from "../../../lib/validate";
import { json, jsonBody, withOwner } from "../_lib/handler";
import { revisionResponse } from "./_lib/result";

async function parsePlan<T>(request: Request, parse: (raw: unknown) => T): Promise<T> {
  const raw = await jsonBody(request, "picks");
  try {
    return parse(raw);
  } catch (error) {
    if (error instanceof TypeError) throw new ValidationError("picks", "고른 항목을 확인하세요.");
    throw error;
  }
}

export function POST(request: Request): Promise<Response> {
  return withOwner(request, async (owner) => {
    const input = await parsePlan(request, toConfirmInput);
    const sql = connectDatabase();
    const now = new Date();
    const result = await confirmDayPlan(sql, owner, input, now);
    const stored = await getDayPlan(sql, owner, todaySeoul(now));
    if (!stored) throw new Error("the confirmed plan is missing");
    return json({ ok: true, stored, alreadyConfirmed: !!result.alreadyConfirmed }, { revalidate: "/" });
  });
}

export function PUT(request: Request): Promise<Response> {
  return withOwner(request, async (owner) => {
    const input = await parsePlan(request, toReviseInput);
    const sql = connectDatabase();
    const now = new Date();
    const result = await reviseDayPlan(sql, owner, input, now);
    return revisionResponse(sql, owner, now, result);
  });
}
