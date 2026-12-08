import type { Plan } from "../lib/day-planner";
import type { Pins } from "../lib/ui/day-narrow";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DayPanel, useDayPlanner, type DayLoad } from "../app/week/DayPanel";
import type { DayPlan, DayPlanPick } from "../db/day-plan";
import type { WeekData, WeekTodo } from "../db/week";
import { arrange, arrangeWithMustDos, mustDoCandidates, recommend, recommendWithMustDos } from "../lib/day-planner";
import type { DopingItem } from "../lib/doping-items";
import { keepRecommendation, planAvailability, buildDayRuns, confirmPayload, cyclePick, moveDaySegments, pickSource, picksFromPlan, planOrder, reorderedDayPicks, runsFromPicks, segmentsFromPicks, segmentView, toConfirmInput } from "../lib/ui/day";

const z = { gold: 0, silver: 0, bronze: 0 };
const todo = (o: Partial<WeekTodo>): WeekTodo => ({
  id: "t", entry_id: "e", title: "하드 스우", tags: [], party_size: 1, memo: "", actual_minutes: 0, kind: "boss", due_at: "", meso: 100, cubes: z, bossImageUrl: null, doping: "base",
  expected_minutes: 10, target_count: 1, done_n: 0, is_done: false, today_units: 0, today_done: false, other_days_units: 0, last_run_date: null, last_run_minutes: null, ...o,
} as WeekTodo);
const group = (id: string, todos: WeekTodo[]) => ({ character: { id, name: id, color: null }, bosses: todos.filter((t) => t.kind === "boss"), missions: todos.filter((t) => t.kind === "mission"), others: [], totals: {} });
const week = (weekly: WeekTodo[], cutIds: string[] = []): WeekData => ({
  today: "2026-12-02", weekly: { plan: {}, groups: [group("c1", weekly)] }, monthly: { plan: {}, groups: [] },
  summary: { weekly: { cutEntryIds: cutIds }, monthly: { cutEntryIds: [] } },
} as unknown as WeekData);

describe("buildDayRuns", () => {
  it("undone items with minutes become runs; done and no-minutes ones are skipped", () => {
    const w = week([
      todo({ id: "a", doping: "풀도핑", meso: 300 }),
      todo({ id: "done", is_done: true, done_n: 1 }),
      todo({ id: "nomin", expected_minutes: null }),
      todo({ id: "hunt", kind: "mission", entry_id: "e2", expected_minutes: 180, target_count: 6, done_n: 2, meso: 0 }),
    ]);
    const { runs } = buildDayRuns(w);
    expect(runs.map((r) => r.todoId)).toEqual(["a", "hunt"]);
    expect(runs[0]).toMatchObject({ unitMinutes: 10, units: 1, mesoPerUnit: 300, level: "풀도핑", kind: "boss" });
    expect(runs[1]).toMatchObject({ unitMinutes: 30, units: 4, mesoPerUnit: 0, level: "쌀먹", kind: "mission" });
  });
  it("legacy doping text reads as 쌀먹 and a cut entry counts 0 meso", () => {
    const { runs } = buildDayRuns(week([todo({ id: "a", doping: "아무 글자", entry_id: "cut", meso: 500 })], ["cut"]));
    expect(runs[0]).toMatchObject({ level: "쌀먹", mesoPerUnit: 0 });
  });
  it("passes a mission's doping level and zero meso to the planner", () => {
    const { runs } = buildDayRuns(week([todo({ id: "mission", kind: "mission", doping: "풀도핑" })]));
    expect(runs[0]).toMatchObject({ kind: "mission", level: "풀도핑", mesoPerUnit: 0 });
  });
});

describe("cyclePick", () => {
  it("a boss toggles", () => {
    const on = cyclePick({}, "a", 1);
    expect(on).toEqual({ a: 1 });
    expect(cyclePick(on, "a", 1)).toEqual({});
  });
  it("a counter adds one unit per tap and wraps to 0 after the remaining ones", () => {
    let p = cyclePick({}, "h", 3);
    p = cyclePick(p, "h", 3);
    expect(p).toEqual({ h: 2 });
    p = cyclePick(cyclePick(p, "h", 3), "h", 3);
    expect(p).toEqual({});
  });
});

const items: DopingItem[] = [
  { name: "가호", icon: "g.png", level: "콜렉터", durationMinutes: 30, note: "", row: 2 },
  { name: "영약", icon: "y.png", level: "콜렉터", durationMinutes: 8, note: "", row: 3 },
];
const bossRun = (id: string, minutes: number, meso: number, level: "쌀먹" | "콜렉터" | "풀도핑" = "콜렉터", characterId = "c1") =>
  ({ todoId: id, characterId, title: id, unitMinutes: minutes, units: 1, mesoPerUnit: meso, level, kind: "boss" as const });

describe("recommendation packing and user order", () => {
  const durations = [20, 1, 1, 1, 1, 18, 8, 10];
  const runs = durations.map((minutes, i) => bossRun(String(i + 1), minutes, 1, "쌀먹"));
  const recommended = recommend(runs, items, 60);
  const snapshots = (p: Plan) => confirmPayload(p, 60, "own").picks.map((pick): DayPlanPick => ({
    id: pick.todoId, plan_id: "p", todo_id: pick.todoId, position: pick.position, segment_no: pick.sequence!.segment,
    must_do: pick.mustDo ?? null, is_boss: pick.sequence!.kind === "boss", block_no: pick.blockNo ?? null, block_level: pick.blockLevel ?? null,
    planned_units: pick.plannedUnits, units_before: 0, planned_minutes: pick.sequence!.unitMinutes * pick.plannedUnits,
    doping: ["쌀먹", "콜렉터", "풀도핑"][pick.sequence!.level - 1], title: pick.todoId, character_id: pick.sequence!.characterId,
    miss_reason: null, created_at: "", entry_id: pick.todoId, tags: [], done_n: 0, target_count: pick.plannedUnits, units_today: 0,
  }));
  const chunks = (segments: Plan["segments"]) => segments.flatMap((segment) => segmentView(segment, items).cols.map((col) => col.minutes));

  it("caps initial groups by boss count and preserves only their order on save", () => {
    const saved = snapshots(recommended);
    expect(recommended.minutes).toBe(59);
    expect(confirmPayload(recommended, 60, "recommended").budgetMinutes).toBe(60);
    expect(chunks(recommended.segments)).toEqual([30, 29]);
    expect(saved.every((pick) => pick.block_no === null)).toBe(true);
    expect(saved.map((pick) => pick.planned_minutes).sort((a, b) => a - b)).toEqual([1, 1, 1, 8, 10, 18, 20]);
    const restored = segmentsFromPicks(saved, () => 0);
    expect(chunks(restored)).toEqual([59]);
    expect(planOrder({ ...recommended, segments: restored })).toEqual(planOrder(recommended));

    const manual = arrange(runs, items);
    expect(chunks(manual.segments)).toEqual([60]);
    expect(planOrder(manual)).toEqual(runs.map((run) => run.todoId));
  });

  it("restores the recommended 29-minute capacity and keeps a saved 30-minute block intact", () => {
    const plan = recommend([
      { ...bossRun("counted", 9, 1), units: 2 },
      bossRun("last", 11, 1),
    ], items, 30);
    const saved = snapshots(plan);
    const [restored] = segmentsFromPicks(saved, () => 1);
    expect(restored.blocks[0]).toMatchObject({ capacityMinutes: 29, fill: 1, blockCount: 1, underfilled: false });
    expect(segmentView(restored, items).blocks).toEqual(segmentView(plan.segments[0], items).blocks);
    expect(segmentView(restored, items).cols[0].label).toBe("29/29");

    const previous = saved.map((pick) => pick.todo_id === "last" ? { ...pick, planned_minutes: 12 } : pick);
    const [legacy] = segmentsFromPicks(previous, () => 0);
    expect(legacy.blocks[0]).toMatchObject({ minutes: 30, capacityMinutes: 30, fill: 1, blockCount: 1 });
    expect(planOrder({ ...plan, segments: [legacy] })).toEqual(planOrder(plan));
  });

  it("moves across recommendation and legacy free groups, respecting pins, completions and character rows", () => {
    const [first, second, third, ...rest] = planOrder(recommended);
    const moved = [second, third, first, ...rest];
    const staged = moveDaySegments(recommended.segments, first, third);
    expect(planOrder({ ...recommended, segments: staged })).toEqual(moved);
    const saved = snapshots(recommended).map((pick, i) => ({ ...pick, block_no: i < 2 ? 1 : 2 }));
    const reordered = reorderedDayPicks(saved, moved);
    expect(reordered?.map((pick) => pick.todo_id)).toEqual(moved);
    expect(reordered?.every((pick) => pick.block_no === null)).toBe(true);
    expect(moveDaySegments(recommended.segments, first, third, { [first]: "first" })).toBe(recommended.segments);
    expect(reorderedDayPicks(saved.map((pick) => pick.todo_id === first ? { ...pick, units_today: 1 } : pick), moved)).toBeNull();

    const separate = arrange([...runs, bossRun("other", 3, 1, "쌀먹", "c2")], items);
    const picks = snapshots(separate);
    const crossed = [...planOrder(separate)];
    [crossed[0], crossed[crossed.length - 1]] = [crossed[crossed.length - 1], crossed[0]];
    expect(reorderedDayPicks(picks, crossed)).toBeNull();
  });

  it("retains doping requirements after one boss moves between two previously separate blocks", () => {
    const plan = arrange([bossRun("alpha", 15, 1), bossRun("beta", 15, 1), bossRun("last", 20, 1)], items);
    const original = snapshots(plan);
    const [first, second, third] = original;
    expect(first.block_no).not.toBe(second.block_no);
    expect(second.block_no).toBe(third.block_no);
    const moved = moveDaySegments(plan.segments, first.todo_id, second.todo_id);
    const movedPlan = { ...plan, segments: moved };
    const expected = [second.todo_id, first.todo_id, third.todo_id];
    expect(planOrder(movedPlan)).toEqual(expected);
    const result = snapshots(movedPlan);
    expect(result.map((pick) => pick.block_no)).toEqual([1, 2, 3]);
    expect(result.map((pick) => pick.block_level)).toEqual([2, 2, 2]);
    expect(reorderedDayPicks(original, expected)).toEqual(result);
  });
});

describe("must-do recommendations", () => {
  const first = bossRun("first", 5, 0, "쌀먹");
  const last = bossRun("last", 8, 0, "콜렉터");
  const weekly = bossRun("weekly", 25, 100, "풀도핑");
  const monthly = bossRun("monthly", 10, 1, "쌀먹", "c2");
  const mission = { ...monthly, todoId: "mission", kind: "mission" as const, mesoPerUnit: 0 };
  const untimed = bossRun("untimed", 0, 0);
  const done = { ...first, todoId: "done", units: 0 };
  const runs = [weekly, first, monthly, mission, untimed, done, last];
  const monthlyIds = new Set(["monthly"]);
  const pins = { first: "first", monthly: "any", last: "last" } as const;

  it("narrows candidates by character, skips unavailable runs and preserves the no-pin recommendation", () => {
    expect(mustDoCandidates(runs, "c2").map((run) => run.todoId)).toEqual(["monthly"]);
    expect(mustDoCandidates(runs, "c1").map((run) => run.todoId)).toEqual(["weekly", "first", "last"]);
    expect(recommendWithMustDos(runs, items, 35, {}, monthlyIds)).toEqual({
      ok: true, plan: recommend(runs.filter((run) => !monthlyIds.has(run.todoId)), items, 35),
    });
    expect(recommendWithMustDos(runs, items, 60, { done: "last", mission: "first" })).toEqual({
      ok: false, unavailableTodoIds: ["done", "mission"],
    });
  });

  it("requires the whole must-do set, including a picked monthly boss, before spending on optional runs", () => {
    const candidates = [weekly, first, { ...monthly, characterId: "c1" }, mission, last];
    expect(recommendWithMustDos(candidates, items, 22, pins, monthlyIds)).toEqual({ ok: false, requiredMinutes: 23 });
    const exact = recommendWithMustDos(candidates, items, 23, pins, monthlyIds);
    expect(exact.ok && planOrder(exact.plan)).toEqual(["first", "monthly", "last"]);
    const result = recommendWithMustDos(candidates, items, 48, pins, monthlyIds);
    expect(result.ok && planOrder(result.plan)).toEqual(["first", "monthly", "weekly", "last"]);
    expect(arrangeWithMustDos(candidates, [weekly], items, 40, pins)).toEqual({ ok: false, requiredMinutes: 48 });
    expect(recommendWithMustDos(runs, items, 60, pins, monthlyIds)).toMatchObject({
      ok: false, pinConflict: { characterIds: ["c1", "c2"] },
    });
  });

  it("keeps an optional counted boss at one position, including when manually picking fewer units", () => {
    const counted = { ...bossRun("counted", 10, 10, "쌀먹"), units: 3 };
    const runs = [first, counted];
    const mustDos = { first: "first" } as const;
    const recommended = recommendWithMustDos(runs, items, 15, mustDos);
    expect(recommended.ok && picksFromPlan(recommended.plan)).toEqual({ first: 1 });
    const manual = arrangeWithMustDos(runs, [{ ...counted, units: 1 }], items, 15, mustDos);
    if (!manual.ok) throw new Error("Expected a plan");
    expect(confirmPayload(manual.plan, 15, "own").picks).toMatchObject([
      { todoId: "first", position: 1, plannedUnits: 1 },
      { todoId: "counted", position: 2, plannedUnits: 1 },
    ]);
  });

  it("reopens one character visit in the same visible order with the same block timing", () => {
    const opt = bossRun("opt", 5, 0, "쌀먹");
    const result = arrangeWithMustDos([first, weekly, opt, last], [weekly, opt], items, 50, { first: "first", last: "last" });
    if (!result.ok) throw new Error("Expected a plan");
    const payload = confirmPayload(result.plan, 50, "own");
    const snapshot = payload.picks.map((p): DayPlanPick => ({
      id: p.todoId, plan_id: "p", todo_id: p.todoId, position: p.position, segment_no: p.sequence!.segment,
      must_do: p.mustDo ?? null, is_boss: true, block_no: p.blockNo ?? null, block_level: p.blockLevel ?? null,
      planned_units: p.plannedUnits, units_before: 0, planned_minutes: p.sequence!.unitMinutes,
      doping: ["base", "콜렉터", "풀도핑"][p.sequence!.level - 1], title: p.todoId, character_id: "c1",
      miss_reason: null, created_at: "", entry_id: p.todoId, tags: [], done_n: 0, target_count: 1, units_today: 0,
    }));
    const reopened = segmentsFromPicks(snapshot, () => 0);
    const visibleOrder = (segments: typeof reopened) =>
      segments.flatMap((seg) => segmentView(seg, items).cols.flatMap((col) => col.runs.map((g) => g.run.todoId)));
    const expected = ["first", "weekly", "opt", "last"];
    expect(result.plan.segments).toHaveLength(1);
    expect(reopened).toHaveLength(1);
    expect(payload.picks.map((p) => p.sequence?.segment)).toEqual([1, 1, 1, 1]);
    expect(visibleOrder(result.plan.segments)).toEqual(expected);
    expect(planOrder(result.plan)).toEqual(expected);
    expect(payload.picks.map((p) => p.todoId)).toEqual(expected);
    expect(visibleOrder(reopened)).toEqual(expected);
    const timing = (segments: typeof reopened) => segments.map((seg) => {
      const view = segmentView(seg, items);
      return [seg.startMinute, view.cols.map((col) => [col.label, col.minutes, col.drinks])];
    });
    expect(timing(reopened)).toEqual(timing(result.plan.segments));
  });
});

describe("plan to picks, order, source and confirm payload", () => {
  const runs = [bossRun("a", 15, 5), bossRun("b", 15, 4), bossRun("x", 20, 1, "쌀먹", "c2"), { ...bossRun("m", 5, 0, "쌀먹"), kind: "mission" as const, units: 2 }];
  const plan = recommend(runs, items, 70);
  it("picks come back from the plan; order and payload follow the segments", () => {
    const picks = picksFromPlan(plan);
    expect(picks.a).toBe(1);
    const order = planOrder(plan);
    expect(new Set(order)).toEqual(new Set(Object.keys(picks)));
    const payload = confirmPayload(plan, 70, "recommended");
    expect(payload.budgetMinutes).toBe(70);
    expect(payload.picks.map((p) => p.todoId)).toEqual(order);
    expect(payload.picks.map((p) => p.position)).toEqual(order.map((_, i) => i + 1));
    expect(payload.picks.find((p) => p.todoId === "a")).toMatchObject({ plannedUnits: 1, blockLevel: 2, blockNo: 1 });
    expect(payload.picks.find((p) => p.todoId === "x")).toMatchObject({ blockNo: null, blockLevel: null });
    expect(payload.picks[0]).toMatchObject({
      mustDo: null, sequence: { segment: 1, characterId: "c1", unitMinutes: 15, level: 2, kind: "boss" },
    });
  });
  it("recommended only while the picks equal the recommendation", () => {
    const rec = picksFromPlan(plan);
    expect(pickSource(rec, rec)).toBe("recommended");
    expect(pickSource({ ...rec, a: 2 }, rec)).toBe("own");
    expect(pickSource(rec, null)).toBe("own");
    const { a: _a, ...less } = rec;
    void _a;
    expect(pickSource(less, rec)).toBe("own");
  });
  it("own picks are arranged from the runs that were picked", () => {
    const own = arrange(runsFromPicks(runs, { b: 1, m: 1 }), items);
    expect(picksFromPlan(own)).toEqual({ b: 1, m: 1 });
  });
});

describe("toConfirmInput", () => {
  it("passes a well-formed object and refuses the rest", () => {
    expect(toConfirmInput({ budgetMinutes: 60, pickSource: "own", picks: [] }).budgetMinutes).toBe(60);
    for (const bad of [null, undefined, 3, "x", {}, { picks: "no" }]) expect(() => toConfirmInput(bad)).toThrow();
  });
});

describe("segment view and the stored plan", () => {
  const plan = recommend([bossRun("a", 15, 5), bossRun("b", 15, 4)], items, 30);
  it("start drinks and the block fill of a segment", () => {
    const v = segmentView(plan.segments[0], items);
    expect(v.start.map((i) => i.name)).toEqual(expect.arrayContaining(["가호", "영약"]));
    expect(v.rail.every((r) => r.pct > 0 && r.pct < 100)).toBe(true);
    expect(v).toMatchObject({ minutes: 30, transitionMinutes: 1, slackMinutes: 1 });
    expect(v.blocks[0]).toMatchObject({ level: 2, label: "30/30", minutes: 30, transitionMinutes: 1, slackMinutes: 1, underfilled: false });
  });
  it("the stored picks rebuild the same segments and blocks", () => {
    const stored: DayPlanPick[] = confirmPayload(plan, 30, "recommended").picks.map((p, i) => ({
      id: String(i), plan_id: "p", todo_id: p.todoId, position: p.position, block_no: p.blockNo ?? null, block_level: p.blockLevel ?? null,
      segment_no: null, must_do: null, is_boss: null,
      planned_units: p.plannedUnits, units_before: 0, planned_minutes: 15 * p.plannedUnits, doping: "콜렉터", title: p.todoId, character_id: "c1", miss_reason: null,
      created_at: "", entry_id: p.todoId, tags: ["boss"], done_n: 0, target_count: 1, units_today: 0,
    }));
    stored.push({
      ...stored[0], id: "2", todo_id: "mission", position: 3, block_no: null, block_level: null,
      character_id: "c2", tags: ["mission"], planned_units: 2, planned_minutes: 10,
    });
    const segs = segmentsFromPicks(stored, () => 4.5);
    expect(segs).toHaveLength(2);
    expect(segs[0]).toMatchObject({ startMinute: 0, minutes: 30, transitionMinutes: 1, slackMinutes: 1 });
    expect(segs[0].blocks).toHaveLength(1);
    expect(segs[0].blocks[0]).toMatchObject({
      level: 2, minutes: 30, transitionMinutes: 1, slackMinutes: 1, capacityMinutes: 30, underfilled: false,
    });
    expect(segs[1]).toMatchObject({ startMinute: 31, minutes: 10, transitionMinutes: 0, slackMinutes: 0 });
    expect(segmentView(segs[0], items).start.length).toBeGreaterThan(0);
  });
});

import { readFileSync } from "node:fs";
import { parseDopingItems } from "../lib/doping-items";
it("the real doping table parses and the planner runs with it", () => {
  const real = parseDopingItems(readFileSync("data/doping-items.csv", "utf8"));
  expect(real.length).toBeGreaterThan(5);
  const plan = recommend([bossRun("a", 15, 5), bossRun("b", 15, 4, "풀도핑")], real, 60);
  expect(plan.segments.length).toBeGreaterThan(0);
  expect(segmentView(plan.segments[0], real).start.length).toBeGreaterThan(0);
});

import { badgeFor, chipText, keepRevisionOrder, pickDone, picksDoneCount, remainingRevisionPicks, storedPickState, tapMeaning, unitsDoneToday } from "../lib/ui/day";

describe("the day panel on the home", () => {
  it("a tap picks only while the panel is open and no plan is stored", () => {
    expect(tapMeaning(true, false)).toBe("pick");
    expect(tapMeaning(false, false)).toBe("done");
    expect(tapMeaning(true, true)).toBe("done");
    expect(tapMeaning(false, true)).toBe("done");
  });

  const pk = (todo_id: string, o: Partial<DayPlanPick> = {}): DayPlanPick => ({
    id: todo_id, plan_id: "p", todo_id, position: 1, block_no: null, block_level: null, planned_units: 1, units_before: 0, planned_minutes: 10, doping: "base",
    segment_no: null, must_do: null, is_boss: null,
    title: todo_id, character_id: "c1", miss_reason: null, created_at: "", entry_id: null, tags: [], done_n: 0, target_count: 1, units_today: 0, ...o,
  });

  it("units done today: a plain check counts one, a counter its units", () => {
    expect(unitsDoneToday(todo({ target_count: 1, today_done: true }))).toBe(1);
    expect(unitsDoneToday(todo({ target_count: 1, today_done: false }))).toBe(0);
    expect(unitsDoneToday(todo({ target_count: 6, today_units: 3 }))).toBe(3);
  });

  it("starts a revision with the unfinished selection and keeps saved order when adding a boss", () => {
    const saved = [
      pk("b"), pk("a", { position: 2, planned_units: 3, units_before: 1, units_today: 2 }),
      pk("done", { position: 3, units_today: 1 }),
    ];
    const { runs } = buildDayRuns(week([
      todo({ id: "a", target_count: 6, done_n: 2 }), todo({ id: "b" }), todo({ id: "new" }),
      todo({ id: "done", target_count: 2, done_n: 1 }),
    ]));
    const picks = remainingRevisionPicks(saved, runs);
    expect(picks).toEqual({ b: 1, a: 2 });
    const plan = arrange(runsFromPicks(runs, { ...picks, new: 1 }), []);
    expect(planOrder(keepRevisionOrder(plan, saved))).toEqual(["b", "a", "new"]);
  });

  it("a pick is done when today's units minus the units before reach the planned units", () => {
    const hunt = pk("h", { planned_units: 3, units_before: 2, target_count: 6 });
    expect(pickDone(hunt, todo({ id: "h", target_count: 6, today_units: 4 }))).toBe(false); // 4 - 2 = 2 < 3
    expect(pickDone(hunt, todo({ id: "h", target_count: 6, today_units: 5 }))).toBe(true);
    expect(pickDone(pk("a"), todo({ id: "a", today_done: true }))).toBe(true);
    expect(pickDone(pk("a"), undefined)).toBe(false);
    expect(pickDone(pk("a", { units_today: 1 }), undefined)).toBe(true); // falls back to the stored count
  });

  it("the chip text: minutes and picks done / picks, empty without a plan", () => {
    const stored = { plan: { budget_minutes: 90 }, picks: [pk("a"), pk("b", { position: 2 }), pk("c", { position: 3 })] };
    const todos = new Map([["a", todo({ id: "a", today_done: true })], ["b", todo({ id: "b" })]]);
    expect(chipText(stored, todos)).toBe("오늘 90분 · 1/3");
    expect(chipText(null, todos)).toBe("");
    expect(picksDoneCount(stored.picks, todos)).toBe(1);
  });

  it("only picked cells carry a badge, numbered by the stored position", () => {
    const state = storedPickState([pk("b", { position: 2 }), pk("a", { position: 1 })]);
    expect(badgeFor("a", state)).toBe(1);
    expect(badgeFor("b", state)).toBe(2);
    expect(badgeFor("z", state)).toBeUndefined();
  });

  it("renders timers for picked timed items and a safe snapshot for an unlinked pick", () => {
    const boss = todo({ id: "boss", meso: 3_834_000_000, bossImageUrl: "/boss.png", doping: "풀도핑", memo: "공략 메모", party_size: 3 });
    const mission = todo({ id: "hunt", title: "사냥", kind: "mission", target_count: 6, today_units: 3, expected_minutes: 60 });
    const w = week([boss, mission]);
    const data: DayLoad = {
      today: w.today, items: [], itemsProblem: null,
      stored: {
        plan: { root_id: "p", budget_minutes: 60 } as DayPlan,
        picks: [
          pk("hunt", { position: 3, title: mission.title, tags: ["mission"], planned_units: 3, planned_minutes: 30 }),
          pk("boss", { title: boss.title }),
          pk("old", { position: 2, title: "<옛 기록>", units_today: 1 }),
        ],
      },
    };
    function Fixture({ open }: { open: boolean }) {
      const planner = useDayPlanner(w, data, false, () => {});
      return createElement(DayPanel, { icons: {}, view: w, saved: w,
        planner, data, loading: false, open, onToggle: () => {}, colors: new Map(),
        ctx: { base: { today: w.today, chars: [], entries: [], todos: {} }, cut: new Set<string>(), pick: planner.pickMode(open), setDraft: () => {}, failed: {} },
        timers: { get: () => undefined, toggle: () => {}, reset: () => {} },
      });
    }
    const html = renderToStaticMarkup(createElement(Fixture, { open: true }));
    expect(html).toContain("오늘 60분 · 2/3");
    expect(html).toContain("38.34억");
    expect(html).toContain('src="/boss.png"');
    expect(html).toContain("공략 메모");
    expect(html).toContain("3인");
    expect(html).toContain("champion_blessing");
    expect(html).toContain("3/6");
    expect(html.match(/class="pd-timer"/g)).toHaveLength(2);
    expect(html).toContain("하드 스우 타이머 시작");
    expect(html).toContain("사냥 타이머 시작");
    expect(html).toContain("&lt;옛 기록&gt;");
    expect(html).toContain("원래 항목 없음");
    expect(html.indexOf("하드 스우 타이머 시작")).toBeLessThan(html.indexOf("&lt;옛 기록&gt;"));
    expect(html.indexOf("&lt;옛 기록&gt;")).toBeLessThan(html.indexOf("사냥"));
    const collapsed = renderToStaticMarkup(createElement(Fixture, { open: false }));
    expect(collapsed).toContain("오늘 60분 · 2/3");
    expect(collapsed).toContain("38.34억");
    expect(collapsed).toContain('aria-label="오늘 계획, 60분 · 2/3 완료, 38.34억, 확정됨"');
    expect(collapsed).not.toContain('aria-label="확정됨"');
  });
});

import { recommendRuns } from "../lib/ui/day";
describe("monthly items are never recommended but can be picked by hand", () => {
  const w = {
    today: "2026-12-02",
    weekly: { plan: {}, groups: [group("c1", [todo({ id: "w1", doping: "base", meso: 100 })])] },
    monthly: { plan: {}, groups: [group("c1", [todo({ id: "bm", entry_id: "e9", title: "하드 검은 마법사", doping: "콜렉터", meso: 9000 })])] },
    summary: { weekly: { cutEntryIds: [] }, monthly: { cutEntryIds: [] } },
  } as unknown as WeekData;
  const built = buildDayRuns(w);

  it("the run builder knows which todos are monthly; the recommendation skips them", () => {
    expect([...built.monthly]).toEqual(["bm"]);
    expect(built.runs.map((r) => r.todoId)).toEqual(["w1", "bm"]);
    expect(recommendRuns(built.runs, built.monthly).map((r) => r.todoId)).toEqual(["w1"]);
    const plan = recommend(recommendRuns(built.runs, built.monthly), items, 600);
    expect(Object.keys(picksFromPlan(plan))).toEqual(["w1"]); // plenty of time, still no monthly boss
  });

  it("a hand pick of the monthly boss is arranged and produces a confirmable payload", () => {
    const own = arrange(runsFromPicks(built.runs, { bm: 1 }), items);
    expect(picksFromPlan(own)).toEqual({ bm: 1 });
    const payload = confirmPayload(own, 30, pickSource({ bm: 1 }, null));
    expect(payload).toMatchObject({ budgetMinutes: 30, pickSource: "own", picks: [{ todoId: "bm", position: 1, plannedUnits: 1 }] });
  });
});

import { segmentTotal } from "../lib/ui/day";
describe("the horizontal plan: totals and columns", () => {
  it("a sequence total is its minutes plus the transition time, which may be absent", () => {
    expect(segmentTotal({ minutes: 10 })).toBe(10);
    expect(segmentTotal({ minutes: 10, transitionMinutes: 20 })).toBe(30);
    expect(segmentTotal({ minutes: 10.4, transitionMinutes: 20.4 })).toBe(31); // rounded like the display
  });

  const real = [
    { name: "가호", icon: "g.png", level: "콜렉터" as const, durationMinutes: 30, note: "", row: 2 },
    { name: "영약", icon: "y.png", level: "콜렉터" as const, durationMinutes: 8, note: "", row: 3 },
  ];
  it("a block and the free runs become columns in time order; the drinks land in the column that contains them", () => {
    const plan = recommend([bossRun("a", 15, 5), bossRun("b", 15, 4), bossRun("x", 5, 1, "쌀먹")], real, 40);
    const v = segmentView(plan.segments[0], real);
    expect(v.cols.map((c) => c.kind)).toEqual(["block", "free"]);
    expect(v.cols[0]).toMatchObject({ level: 2, label: "30/30", startMinute: 0, minutes: 30 });
    expect(v.cols[1]).toMatchObject({ level: null, label: null, startMinute: 30, minutes: 5 });
    expect(v.cols[0].drinks.map((d) => d.item.name)).toEqual(expect.arrayContaining(["가호", "영약"]));
    expect(v.cols[0].drinks.every((d) => d.minute >= 0 && d.minute < 30)).toBe(true);
    expect(v.cols.flatMap((c) => c.drinks).length).toBe(v.start.length + v.rail.length); // nothing lost, nothing twice
    expect(v.cols[0].runs.map((g) => g.run.todoId).sort()).toEqual(["a", "b"]);
  });

  it("with no block there is one free column", () => {
    const plan = recommend([bossRun("x", 5, 1, "쌀먹")], real, 10);
    const v = segmentView(plan.segments[0], real);
    expect(v.cols).toHaveLength(1);
    expect(v.cols[0].kind).toBe("free");
  });
});

import { historyDefaultId } from "../lib/ui/day";
describe("historyDefaultId", () => {
  it("prefers the latest previous version", () => {
    expect(historyDefaultId([])).toBeNull();
    expect(historyDefaultId(["1"])).toBe("1");
    expect(historyDefaultId(["1", "2", "3"])).toBe("2");
  });
});

describe("segmentTotalMinutes", () => {
  it("is the picks' minutes, rounded, without the doping slack", async () => {
    const { segmentTotalMinutes } = await import("../lib/ui/day");
    expect(segmentTotalMinutes({ minutes: 32 })).toBe(32);
    expect(segmentTotalMinutes({ minutes: 29.6 })).toBe(30);
  });
  it("the visits add up to the plan total", () => {
    const run = (id: string, c: string) => ({ todoId: id, characterId: c, title: id, unitMinutes: 10, units: 1, mesoPerUnit: 1, level: "base" as const, kind: "mission" as const });
    const plan = arrange([run("a", "x"), run("b", "y")], []);
    expect(plan.segments.reduce((n, s) => n + s.minutes, 0)).toBeLessThanOrEqual(plan.minutes);
  });
});

describe("a failed plan lookup", () => {
  const w = { today: "2026-12-02", weekly: { plan: {}, groups: [group("c1", [todo({ id: "w1", doping: "base", meso: 100 })])] }, monthly: { plan: {}, groups: [] },
    summary: { weekly: { cutEntryIds: [] }, monthly: { cutEntryIds: [] } } } as unknown as WeekData;
  const render = (data: DayLoad | null, failed: boolean) => {
    function Fixture() {
      const planner = useDayPlanner(w, data, false, () => {});
      return createElement(DayPanel, { icons: {}, view: w, saved: w, planner, data, loading: false, failed, onRetry: () => {}, open: true, onToggle: () => {}, colors: new Map(),
        ctx: { base: { today: w.today, chars: [], entries: [], todos: {} }, cut: new Set<string>(), pick: planner.pickMode(true), setDraft: () => {}, failed: {} },
        timers: { get: () => undefined, toggle: () => {}, reset: () => {} } });
    }
    return renderToStaticMarkup(createElement(Fixture));
  };
  it("shows an error and a retry, and no confirm or recommend actions", () => {
    const html = render(null, true);
    expect(html).toContain("오늘 계획을 불러오지 못했습니다");
    expect(html).toContain('aria-label="다시 불러오기"');
    expect(html).not.toContain("확정");
    expect(html).not.toContain('aria-label="추천"');
  });
  it("shows the normal panel once a lookup succeeded", () => {
    const html = render({ today: w.today, items: [], itemsProblem: null, stored: null }, false);
    expect(html).not.toContain("불러오지 못했습니다");
    expect(html).toContain('aria-label="추천"');
  });
});

describe("keepRecommendation", () => {
  const plan = { minutes: 80, segments: [] } as unknown as Plan;
  const rec = { plan, picks: { a: 1 }, pins: { a: "any" } as Pins };
  it("keeps the plan while picks and pins match, whatever the minutes", () => {
    expect(keepRecommendation(rec, { a: 1 }, { a: "any" })).toBe(plan);
    expect(keepRecommendation({ ...rec, pins: {} }, { a: 1 }, {})).toBe(plan);
  });
  it("falls back on a pick or pin change, or without a recommendation", () => {
    expect(keepRecommendation(rec, { a: 2 }, { a: "any" })).toBeNull();
    expect(keepRecommendation(rec, { a: 1 }, { a: "first" })).toBeNull();
    expect(keepRecommendation(null, {}, {})).toBeNull();
  });
});

describe("planAvailability", () => {
  const withSeg = { minutes: 80, segments: [{}] } as unknown as Plan;
  const empty = { minutes: 0, segments: [] } as unknown as Plan;
  it("shows an over-budget plan but blocks confirm", () => {
    expect(planAvailability({ a: 1 }, withSeg, 80)).toEqual({ show: true, canConfirm: false });
  });
  it("allows confirm within budget", () => {
    expect(planAvailability({ a: 1 }, withSeg, null)).toEqual({ show: true, canConfirm: true });
  });
  it("shows nothing without picks or without a plan", () => {
    expect(planAvailability({}, empty, null)).toEqual({ show: false, canConfirm: false });
    expect(planAvailability({ a: 1 }, empty, 120)).toEqual({ show: false, canConfirm: false });
  });
});
