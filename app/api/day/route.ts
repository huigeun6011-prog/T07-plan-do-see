import { readFileSync } from "node:fs";
import { join } from "node:path";
import { connectDatabase } from "../../../db/client";
import { getDayPlan } from "../../../db/day-plan";
import { parseDopingItems, type DopingItem } from "../../../lib/doping-items";
import { todaySeoul } from "../../../lib/time";
import { json, withOwner } from "../_lib/handler";

let itemsCache: DopingItem[] | null = null;

function loadItems(): { items: DopingItem[] | null; itemsProblem: string | null } {
  try {
    itemsCache ??= parseDopingItems(readFileSync(join(/*turbopackIgnore: true*/ process.cwd(), "data", "doping-items.csv"), "utf8"));
    return { items: itemsCache, itemsProblem: null };
  } catch {
    return { items: null, itemsProblem: "도핑 표를 읽지 못했습니다" }; // retried on the next call
  }
}

export function GET(request: Request): Promise<Response> {
  return withOwner(request, async (owner) => {
    const today = todaySeoul(new Date());
    return json({ ok: true, ...loadItems(), stored: await getDayPlan(connectDatabase(), owner, today), today });
  });
}
