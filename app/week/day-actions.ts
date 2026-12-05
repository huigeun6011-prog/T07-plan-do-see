"use server";

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { revalidatePath } from "next/cache";
import { connectDatabase } from "../../db/client";
import { confirmDayPlan, getDayPlan, getDayPlanHistory, reorderDayPlan, reviseDayPlan, type DayPlanDetail, type ReorderDayPlanInput } from "../../db/day-plan";
import { parseDopingItems, type DopingItem } from "../../lib/doping-items";
import { todaySeoul } from "../../lib/time";
import { ValidationError } from "../../lib/validate";
import { toConfirmInput, toReviseInput } from "../../lib/ui/day";
import { withRegistrationResult } from "../register/action-result";
import type { WeekActionResult } from "./types";

// Shipped by `outputFileTracingIncludes` in next.config.mjs (key "/"), so the tracer must not follow this dynamic path.
let itemsCache: DopingItem[] | null = null;
function loadItems(): { items: DopingItem[] | null; itemsProblem: string | null } {
  try {
    itemsCache ??= parseDopingItems(readFileSync(join(/*turbopackIgnore: true*/ process.cwd(), "data", "doping-items.csv"), "utf8"));
    return { items: itemsCache, itemsProblem: null };
  } catch {
    return { items: null, itemsProblem: "도핑 표를 읽지 못했습니다" }; // retried on the next call
  }
}

// Only the day screen asks for this (the home gets no extra round trip): the doping table and today's stored plan.
export async function loadDayAction(): Promise<WeekActionResult<{ items: DopingItem[] | null; itemsProblem: string | null; stored: DayPlanDetail | null; today: string }>> {
  return withRegistrationResult(async (owner) => {
    const today = todaySeoul(new Date());
    return { ok: true, ...loadItems(), stored: await getDayPlan(connectDatabase(), owner, today), today };
  });
}

// One click, once: the server takes minutes, doping and title from the database. Either way the answer is the STORED plan.
export async function confirmDayPlanAction(raw: unknown): Promise<WeekActionResult<{ stored: DayPlanDetail; alreadyConfirmed: boolean }>> {
  return withRegistrationResult(async (owner) => {
    const sql = connectDatabase();
    const now = new Date();
    const result = await confirmDayPlan(sql, owner, toConfirmInput(raw), now);
    const stored = await getDayPlan(sql, owner, todaySeoul(now));
    if (!stored) throw new Error("the confirmed plan is missing");
    revalidatePath("/");
    return { ok: true, stored, alreadyConfirmed: !!result.alreadyConfirmed };
  });
}

export async function reviseDayPlanAction(raw: unknown): Promise<WeekActionResult<{ stored: DayPlanDetail; conflict: boolean }>> {
  return withRegistrationResult(async (owner) => {
    const sql = connectDatabase();
    const now = new Date();
    const result = await reviseDayPlan(sql, owner, toReviseInput(raw), now);
    const stored = await getDayPlan(sql, owner, todaySeoul(now));
    if (!stored) throw new ValidationError("plan_id", "오늘 계획을 다시 열어 주세요.");
    revalidatePath("/");
    return { ok: true, stored, conflict: "conflict" in result };
  });
}

export async function reorderDayPlanAction(raw: ReorderDayPlanInput): Promise<WeekActionResult<{ stored: DayPlanDetail; conflict: boolean }>> {
  return withRegistrationResult(async (owner) => {
    if (!raw || typeof raw !== "object") throw new ValidationError("picks", "계획 순서를 확인하세요.");
    const sql = connectDatabase();
    const now = new Date();
    const result = await reorderDayPlan(sql, owner, raw, now);
    const stored = await getDayPlan(sql, owner, todaySeoul(now));
    if (!stored) throw new ValidationError("plan_id", "오늘 계획을 다시 열어 주세요.");
    revalidatePath("/");
    return { ok: true, stored, conflict: "conflict" in result };
  });
}

export async function loadDayPlanHistoryAction(today: string): Promise<WeekActionResult<{ history: DayPlanDetail[] }>> {
  return withRegistrationResult(async (owner) => ({ ok: true, history: await getDayPlanHistory(connectDatabase(), owner, today) }));
}
