import { describe, expect, it } from "vitest";
import type { EntryFields } from "../lib/changes";
import { emptyDraft, setTodo } from "../lib/ui/draft";
import { applyDraftToWeek, baselineOf, bossLimitReached, isLockedDone, validateFields } from "../lib/ui/week-draft";
import { hasPickableBoss, sameBossRows, swapFields } from "../lib/ui/week-draft";
import type { WeekData } from "../db/week";
import type { RegistrationData } from "../db/register";

const z = { gold: 0, silver: 0, bronze: 0 };
const todo = (o: object) => ({ id: "t", entry_id: "e", title: "하드 스우", tags: [], party_size: 1, memo: "", actual_minutes: 0, kind: "boss", due_at: "", meso: 100_000_000, cubes: z, bossImageUrl: null,
  expected_minutes: 10, target_count: 1, done_n: 0, is_done: false, today_units: 0, today_done: false, other_days_units: 0, last_run_date: null, last_run_minutes: null, ...o });
const group = (todos: object[]) => ({ character: { id: "c1", name: "비숍", color: null }, bosses: todos, missions: [], others: [], totals: {} });
const week = { today: "2026-12-01", weekly: { plan: {}, groups: [group([todo({ id: "t1" }), todo({ id: "t2", kind: "mission", target_count: 4, other_days_units: 1, entry_id: "e2", meso: 0 })])] }, monthly: { plan: {}, groups: [] }, totals: {}, summary: {} } as unknown as WeekData;
const reg = { characters: [{ character: { id: "c1", name: "비숍", color: null }, entries: [] }], hidden: [] } as unknown as RegistrationData;
const base = baselineOf(week, reg);

describe("summary recompute", () => {
  it("moves with a check and a counter without a server call", () => {
    expect(applyDraftToWeek(week, emptyDraft()).summary.weekly.totals.doneItems).toBe(0);
    let d = setTodo(emptyDraft(), base, "t1", { done: true });
    const s = applyDraftToWeek(week, d).summary.weekly.totals;
    expect(s.doneItems).toBe(1);
    expect(s.earnedMeso).toBe(100_000_000);
    d = setTodo(d, base, "t2", { units: 3 });
    expect(applyDraftToWeek(week, d).summary.weekly.totals.doneItems).toBe(2);
    expect(applyDraftToWeek(week, d).weekly.groups[0].missions.length).toBe(0);
  });
  it("baseline remembers today's minutes only", () => expect(base.todos.t1.minutes).toBeNull());
});

it("an earlier-day check is locked", () => {
  expect(isLockedDone({ is_done: true, today_done: false, target_count: 1 })).toBe(true);
  expect(isLockedDone({ is_done: true, today_done: true, target_count: 1 })).toBe(false);
  expect(isLockedDone({ is_done: true, today_done: false, target_count: 3 })).toBe(false);
});

describe("rules", () => {
  const f = (o: Partial<EntryFields> = {}): EntryFields => ({ kind: "boss", title: "하드 스우", minutes: 10, partySize: 1, rewardMeso: 1, doping: "base", memo: "", targetCount: 1, cycle: "weekly", ...o });
  it("the 12 weekly bosses limit ignores monthly bosses and missions", () => {
    const eleven = Array.from({ length: 11 }, () => f());
    expect(bossLimitReached(eleven)).toBe(false);
    expect(bossLimitReached([...eleven, f()])).toBe(true);
    expect(bossLimitReached([...eleven, f({ cycle: "monthly" }), f({ kind: "mission" })])).toBe(false);
  });
  it("validation", () => {
    expect(validateFields(f(), 6)).toBeNull();
    expect(validateFields(f({ minutes: 0 }), 6)).toMatch("1분");
    expect(validateFields(f({ minutes: null }), 6)).toBeNull();
    expect(validateFields(f({ partySize: 7 }), 6)).toMatch("6");
    expect(validateFields(f({ title: " " }), null)).not.toBeNull();
  });
});

import { canPickBoss } from "../lib/ui/week-draft";
describe("canPickBoss", () => {
  const W = { boss: "스우", cycle: "weekly" as const }, M = { boss: "검은 마법사", cycle: "monthly" as const };
  const ctx = (weeklyCount: number, taken: string[] = [], replacing: { boss: string; cycle: "weekly" | "monthly" } | null = null) => ({ weeklyCount, taken: new Set(taken), replacing });
  it("weekly stops at 12, monthly never does", () => {
    expect(canPickBoss(W, ctx(11))).toBe(true);
    expect(canPickBoss(W, ctx(12))).toBe(false);
    expect(canPickBoss(M, ctx(12))).toBe(true);
  });
  it("a registered boss is closed for every difficulty, weekly or monthly", () => {
    expect(canPickBoss(W, ctx(3, ["스우"]))).toBe(false);
    expect(canPickBoss(M, ctx(3, ["검은 마법사"]))).toBe(false);
    expect(canPickBoss(W, ctx(3, ["자쿰"]))).toBe(true);
  });
  it("swap: own boss stays open, others stay closed, weekly keeps its slot at 12", () => {
    const own = { boss: "스우", cycle: "weekly" as const };
    expect(canPickBoss(W, ctx(12, ["스우", "자쿰"], own))).toBe(true);
    expect(canPickBoss({ boss: "자쿰", cycle: "weekly" }, ctx(12, ["스우", "자쿰"], own))).toBe(false);
    expect(canPickBoss({ boss: "윌", cycle: "weekly" }, ctx(12, ["스우"], own))).toBe(true);
    expect(canPickBoss({ boss: "윌", cycle: "weekly" }, ctx(12, ["검은 마법사"], { boss: "검은 마법사", cycle: "monthly" }))).toBe(false);
  });
});

describe("counter minutes are per unit", () => {
  const counter = { ...week, weekly: { plan: {}, groups: [group([todo({ id: "c", kind: "mission", meso: 0, target_count: 6, expected_minutes: 180 })])] } } as unknown as WeekData;
  const b = baselineOf(counter, reg);
  it("total 180 for 30 x 6; two units done leave 120 and count 60 as done", () => {
    const t = applyDraftToWeek(counter, setTodo(emptyDraft(), b, "c", { units: 2 })).summary.weekly.totals;
    expect(t.totalMinutes).toBe(180);
    expect(t.doneMinutes).toBe(60);
    expect(t.totalMinutes - t.doneMinutes).toBe(120);
  });
});

describe("counter clicks move the totals one unit at a time", () => {
  const counter = { ...week, weekly: { plan: {}, groups: [group([todo({ id: "c", kind: "mission", meso: 0, target_count: 6, expected_minutes: 180 })])] } } as unknown as WeekData;
  const b = baselineOf(counter, reg);
  it.each([1, 2, 3, 4, 5, 6])("after %i unit(s)", (n) => {
    const s = applyDraftToWeek(counter, setTodo(emptyDraft(), b, "c", { units: n })).summary.weekly;
    expect(s.totals.doneMinutes).toBe(30 * n);
    expect(s.totals.progress / s.totals.items).toBeCloseTo(n / 6); // the rings move per unit too
    expect(s.totals.totalMinutes - s.totals.doneMinutes).toBe(180 - 30 * n);
    expect(s.characters[0].doneMinutes).toBe(30 * n);
  });
});

describe("hasPickableBoss", () => {
  const cat = [{ boss: "스우", cycle: "weekly" as const }, { boss: "윌", cycle: "weekly" as const }, { boss: "검은 마법사", cycle: "monthly" as const }];
  const ctx = (weeklyCount: number, taken: string[]) => ({ weeklyCount, taken: new Set(taken) });
  it("false when 12 weekly are registered and the monthly boss is taken", () => {
    expect(hasPickableBoss(cat, ctx(12, ["스우", "윌", "검은 마법사"]))).toBe(false);
    expect(hasPickableBoss(cat, ctx(12, ["스우", "검은 마법사"]))).toBe(false); // the weekly limit closes 윌 too
  });
  it("true while the monthly boss is free at 12, or an unregistered boss is left below 12", () => {
    expect(hasPickableBoss(cat, ctx(12, ["스우", "윌"]))).toBe(true);
    expect(hasPickableBoss(cat, ctx(2, ["스우"]))).toBe(true);
  });
});

describe("difficulty swap", () => {
  const row = (difficulty: string, o: object = {}): never => ({ boss: "카링", difficulty, cycle: "weekly", maxParty: 3, price: 900_000_000, bronze: 0, silver: 0, gold: 0, ...o }) as never;
  const rows = [row("이지", { price: 300_000_000, maxParty: 2 }), row("노멀"), row("하드"), row("노멀", { boss: "스우" })] as never[];
  const ctx = { weeklyCount: 1, taken: new Set(["카링"]), replacing: { boss: "카링", cycle: "weekly" as const } };
  it("keeps only the same boss and caps party and reward", () => {
    expect(sameBossRows(rows, rows[1], ctx).map((r) => r.difficulty)).toEqual(["이지", "노멀", "하드"]);
    expect(swapFields({ partySize: 3 }, rows[0])).toEqual({ title: "이지 카링", cycle: "weekly", partySize: 2, rewardMeso: 150_000_000 });
  });
});
