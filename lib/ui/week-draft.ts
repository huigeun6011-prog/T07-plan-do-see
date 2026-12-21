import type { EntryFields } from "../changes";
import { entryKind, MAX_WEEKLY_BOSSES_PER_CHARACTER } from "../limits";
import { buildWeekSummary, type WeekSummaryItem } from "../week-summary";
import type { WeekData, WeekGroup, WeekPeriod, WeekTodo } from "../../db/week";
import type { RegistrationData, RegistrationEntry } from "../../db/register";
import { isStaleTodo, type Baseline, type BaseEntry, type Draft } from "./draft";
import { catalogTitle, rewardFor, type CatalogRow } from "../catalog";
import { cycleCount, unitsToSend } from "./pizza";

export const entryFields = (e: RegistrationEntry): EntryFields => ({
  kind: entryKind(e.tags), title: e.title, minutes: e.clear_minutes, partySize: e.party_size, rewardMeso: Number(e.reward_meso),
  doping: e.doping, memo: e.memo, targetCount: e.target_count, cycle: e.period_kind,
});

export function baselineOf(week: WeekData, reg: RegistrationData): Baseline {
  const todos: Baseline["todos"] = {};
  for (const p of [week.weekly, week.monthly]) {
    for (const g of p.groups) {
      for (const t of [...g.bosses, ...g.missions, ...g.others]) {
        todos[t.id] = { is_done: t.is_done, target_count: t.target_count, today_units: t.today_units, minutes: t.last_run_date === week.today ? t.last_run_minutes : null };
      }
    }
  }
  const entries: BaseEntry[] = reg.characters.flatMap(({ character, entries }) =>
    entries.map((e) => ({ rootId: e.root_id, version: e.version_id, ownerId: character.id, fields: entryFields(e) })),
  );
  entries.push(...reg.hidden.filter((e) => e.character_id !== null).map((e) => ({ rootId: e.root_id, version: e.id, ownerId: String(e.character_id), fields: entryFields({ ...e, version_id: e.id }), hidden: true })));
  return { today: week.today, chars: reg.characters.map((g) => ({ id: g.character.id, name: g.character.name, color: g.character.color })), entries, todos };
}

// Done on an earlier Seoul day: shown fixed, not clickable (the server refuses it as well).
export const isLockedDone = (t: Pick<WeekTodo, "is_done" | "today_done" | "target_count">): boolean => t.target_count === 1 && t.is_done && !t.today_done;

export function todoClickProgress(todo: Pick<WeekTodo, "target_count" | "other_days_units" | "today_units" | "is_done">) {
  const { target_count: target, other_days_units: floor } = todo;
  if (target < 2) return { done: !todo.is_done };
  const count = Math.min(target, floor + todo.today_units);
  return { units: unitsToSend(floor, cycleCount(floor, count, target)) };
}

function withDraft(t: WeekTodo, d: Draft["todos"][string] | undefined, today: string): WeekTodo {
  if (!d) return t;
  let out = t;
  if (d.done !== undefined && t.target_count === 1) out = { ...out, is_done: d.done, done_n: d.done ? 1 : 0, today_done: d.done, last_run_date: d.done ? today : out.last_run_date };
  if (d.units !== undefined && t.target_count > 1) {
    const count = Math.min(t.target_count, t.other_days_units + d.units);
    out = { ...out, today_units: d.units, done_n: count, is_done: count >= t.target_count, today_done: d.units > 0, last_run_date: d.units > 0 ? today : out.last_run_date };
  }
  return out;
}

// The week data as it would look with the draft applied; the summary is rebuilt in the browser.
export function applyDraftToWeek(data: WeekData, draft: Draft): WeekData {
  const items: WeekSummaryItem[] = [];
  const period = (p: WeekPeriod, key: "w" | "m"): WeekPeriod => ({
    ...p,
    groups: p.groups.map((g): WeekGroup => {
      const map = (list: WeekTodo[]) => list.map((t) => withDraft(t, isStaleTodo(draft, t.id, data.today) ? undefined : draft.todos[t.id], data.today));
      const next = { ...g, bosses: map(g.bosses), missions: map(g.missions), others: map(g.others) };
      for (const t of [...next.bosses, ...next.missions, ...next.others]) {
        items.push({ ...t, period: key, characterId: g.character?.id ?? null, characterName: g.character?.name ?? null, characterColor: g.character?.color ?? null });
      }
      return next;
    }),
  });
  const weekly = period(data.weekly, "w");
  const monthly = period(data.monthly, "m");
  return { ...data, weekly, monthly, summary: buildWeekSummary(items) };
}

// Weekly bosses of one owner that still count toward the limit (a deleted draft frees its place at once).
export function weeklyBossCount(fields: EntryFields[]): number {
  return fields.filter((f) => f.kind === "boss" && f.cycle === "weekly").length;
}
export const bossLimitReached = (fields: EntryFields[]): boolean => weeklyBossCount(fields) >= MAX_WEEKLY_BOSSES_PER_CHARACTER;

// Validation as in the sample: a timer needs at least 1 minute, a catalog boss stops at its maximum party.
export function validateFields(f: EntryFields, maxParty: number | null, timer = true): string | null {
  if (!f.title.trim()) return "이름을 입력하세요";
  if (timer && f.minutes !== null && f.minutes < 1) return "시간은 1분 이상";
  if (f.partySize < 1) return "파티는 1명 이상";
  if (maxParty !== null && f.partySize > maxParty) return `파티는 최대 ${maxParty}명`;
  if (f.targetCount < 1) return "횟수는 1 이상";
  return null;
}

export type PickCtx = {
  weeklyCount: number; // live weekly bosses of the character
  taken: ReadonlySet<string>; // boss names (without difficulty) the character already has, live entries only
  replacing?: { boss: string; cycle: "weekly" | "monthly" } | null; // swap mode: the entry being replaced
};

// Can this catalog row be picked? A boss is cleared once a week: any registered boss is closed for all its difficulties
// (except the one being swapped). Only weekly bosses count toward the limit; a swap keeps the slot of a weekly boss.
export function canPickBoss(cand: { boss: string; cycle: "weekly" | "monthly" }, c: PickCtx): boolean {
  if (c.taken.has(cand.boss) && cand.boss !== c.replacing?.boss) return false;
  if (cand.cycle !== "weekly") return true;
  return c.weeklyCount - (c.replacing?.cycle === "weekly" ? 1 : 0) < MAX_WEEKLY_BOSSES_PER_CHARACTER;
}

// Is there any catalog boss left to pick for this character? When not, the add cell is hidden.
export const hasPickableBoss = (catalog: { boss: string; cycle: "weekly" | "monthly" }[], c: PickCtx): boolean => catalog.some((r) => canPickBoss(r, c));

// Swap an entry to another catalog row: title, cycle, party (capped) and reward follow the row; minutes, doping and memo stay.
export const swapFields = (cur: Pick<EntryFields, "partySize">, r: CatalogRow): Partial<EntryFields> => {
  const party = Math.min(cur.partySize, r.maxParty);
  return { title: catalogTitle(r), cycle: r.cycle, partySize: party, rewardMeso: rewardFor(r.price, party) };
};

// The other difficulties of the same boss that may be picked in place of the entry (the same rule as the picker's swap).
export const sameBossRows = (catalog: CatalogRow[], row: CatalogRow, c: PickCtx): CatalogRow[] =>
  catalog.filter((r) => r.boss === row.boss && canPickBoss(r, c));
