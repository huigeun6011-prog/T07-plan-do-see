import { OWNER_A, OWNER_B } from "./helpers/owners";
import { describe, expect, it } from "vitest";
import { createCharacter, hideCharacter } from "../db/characters";
import { confirmDayPlan, getDayPlan, getDayPlanHistory, reorderDayPlan, reviseDayPlan, setPickMissReason, type DayPlanPickInput } from "../db/day-plan";
import { createEntry } from "../db/entries";
import { listPlansNeedingRetro } from "../db/improvement";
import { editPlan, ensurePeriodPlan, generateTodos, listPlans } from "../db/plans";
import { getRetro, listRetroHistory } from "../db/retro";
import { completeTodo } from "../db/runs";
import { createTodo, deleteTodo, listTodos } from "../db/todos";
import { loadWeek } from "../db/week";
import { recommend, recommendWithMustDos, segmentParts } from "../lib/day-planner";
import { buildDayRuns, confirmPayload, planOrder, remainingMustDos, segmentsFromPicks } from "../lib/ui/day";
import { useTestDatabase } from "./helpers/db";

const now = new Date("2026-12-02T19:00:00.000Z");
const day = "2026-12-03";
const tomorrow = new Date("2026-12-03T15:00:00.000Z");

const pick = (todoId: string, position = 1, plannedUnits = 1): DayPlanPickInput =>
  ({ todoId, position, plannedUnits });

describe("daily plans", () => {
  const sql = useTestDatabase();
  const confirm = (picks: DayPlanPickInput[]) =>
    confirmDayPlan(sql, OWNER_A, { budgetMinutes: 40, pickSource: "own", picks }, now);

  async function setup() {
    const character = await createCharacter(sql, OWNER_A, "Hero");
    const entry = await createEntry(sql, OWNER_A, {
      character_id: character.id, period_kind: "weekly", title: "Boss",
      clear_minutes: 7, doping: "콜렉터", reward_meso: 0, party_size: 1, target_count: 3,
    });
    const weekly = await ensurePeriodPlan(sql, OWNER_A, "weekly", now);
    const [boss] = await listTodos(sql, OWNER_A, { planRootId: weekly.root_id }, now);
    const task = await createTodo(sql, OWNER_A, weekly.root_id, { title: "Improvement", expected_minutes: 0 });
    return { character, entry, weekly, boss, task };
  }

  it("stores the Seoul boundaries and snapshots picks from weekly todos", async () => {
    const { character, entry, boss, task } = await setup();
    const bossPick = {
      ...pick(boss.id, 1, 2), blockNo: 1, blockLevel: 2 as const,
      plannedMinutes: 999, doping: "fake", title: "Fake",
    };
    const created = await confirm([pick(task.id, 2), bossPick]);
    expect(created).toEqual({ plan: expect.objectContaining({
      root_id: created.plan.id, title: "12/3 일간", period_kind: "daily", priority: 2,
      success_criteria: "계획한 2개 완료", expected_minutes: 14, budget_minutes: 40,
      pick_source: "own", created_at: now.toISOString(), ends_at: tomorrow.toISOString(),
      starts_at: "2026-12-02T15:00:00.000Z",
    }) });
    await expect(getDayPlan(sql, OWNER_A, day)).resolves.toEqual({
      plan: created.plan,
      picks: [
        expect.objectContaining({
          plan_id: created.plan.id, todo_id: boss.id, title: boss.title, planned_units: 2,
          units_before: 0, planned_minutes: 14, character_id: character.id, doping: "콜렉터",
          entry_id: entry.root_id, position: 1, block_no: 1, block_level: 2, miss_reason: null,
        }),
        expect.objectContaining({
          todo_id: task.id, planned_units: 1, planned_minutes: 0, doping: "base",
          position: 2, block_no: null, block_level: null, character_id: null,
        }),
      ],
    });
    await expect(getDayPlan(sql, OWNER_A, "2026-12-02")).resolves.toBeNull();
    await expect(getDayPlan(sql, OWNER_A, "2026-12-04")).resolves.toBeNull();
  });

  it("accepts the payload the day screen sends: a doping boss, a monthly boss and a counter in one plan", async () => {
    const character = await createCharacter(sql, OWNER_A, "Hero");
    const base = { character_id: character.id, reward_meso: 0, party_size: 1, target_count: 1 };
    await createEntry(sql, OWNER_A, { ...base, period_kind: "weekly", title: "하드 스우", clear_minutes: 15, doping: "풀도핑" });
    await createEntry(sql, OWNER_A, { ...base, period_kind: "weekly", title: "사냥", clear_minutes: 30, target_count: 6, doping: "", tags: ["mission"] });
    await createEntry(sql, OWNER_A, { ...base, period_kind: "monthly", title: "하드 검은 마법사", clear_minutes: 10, doping: "콜렉터" });
    const weekly = await ensurePeriodPlan(sql, OWNER_A, "weekly", now);
    const monthly = await ensurePeriodPlan(sql, OWNER_A, "monthly", now);
    const byTitle = async (root: string) => new Map((await listTodos(sql, OWNER_A, { planRootId: root }, now)).map((t) => [t.title, t.id]));
    const w = await byTitle(weekly.root_id);
    const m = await byTitle(monthly.root_id);
    const created = await confirm([
      { todoId: w.get("하드 스우")!, position: 1, plannedUnits: 1, blockNo: 1, blockLevel: 3 },
      { todoId: m.get("하드 검은 마법사")!, position: 2, plannedUnits: 1, blockNo: 1, blockLevel: 3 },
      { todoId: w.get("사냥")!, position: 3, plannedUnits: 2, blockNo: null, blockLevel: null },
    ]);
    expect(created.plan).toMatchObject({ expected_minutes: 15 + 10 + 60, success_criteria: "계획한 3개 완료" });
    const stored = await getDayPlan(sql, OWNER_A, day);
    expect(stored?.picks.map((p) => [p.title, p.planned_units, p.block_level])).toEqual([["하드 스우", 1, 3], ["하드 검은 마법사", 1, 3], ["사냥", 2, null]]);
  });

  it("loads a leveled mission and saves it with a boss in the same doping block", async () => {
    const character = await createCharacter(sql, OWNER_A, "Hero");
    const base = { character_id: character.id, reward_meso: 0, party_size: 1, doping: "풀도핑", period_kind: "weekly" } as const;
    await createEntry(sql, OWNER_A, { ...base, title: "Boss", clear_minutes: 20, tags: ["boss"] });
    await createEntry(sql, OWNER_A, { ...base, title: "Mission", clear_minutes: 10, tags: ["mission"] });
    const { runs } = buildDayRuns(await loadWeek(sql, OWNER_A, now));
    expect(runs.find((run) => run.kind === "mission")).toMatchObject({ level: "풀도핑", mesoPerUnit: 0 });

    const payload = confirmPayload(recommend(runs, [], 30), 30, "recommended");
    const mission = payload.picks.find((pick) => pick.sequence?.kind === "mission")!;
    await expect(confirmDayPlan(sql, OWNER_A, { ...payload, picks: [{ ...mission, position: 1 }] }, now)).rejects.toMatchObject({ field: "picks" });
    await confirmDayPlan(sql, OWNER_A, payload, now);
    const stored = await getDayPlan(sql, OWNER_A, day);
    const [segment] = segmentsFromPicks(stored!.picks, () => 0);
    expect(segment.blocks).toMatchObject([{
      level: 3, minutes: 30, capacityMinutes: 30,
      runs: [{ title: "Boss", level: 3 }, { title: "Mission", kind: "mission", level: 3 }],
    }]);
  });

  it("rejects empty picks without taking the day's plan slot", async () => {
    const { boss } = await setup();
    await expect(confirm([])).rejects.toMatchObject({
      field: "picks", message: "고른 항목이 없습니다",
    });
    await expect(sql`SELECT id FROM plan WHERE period_kind = 'daily'`).resolves.toEqual([]);
    await expect(confirm([pick(boss.id)])).resolves.toEqual({
      plan: expect.objectContaining({ title: "12/3 일간", period_kind: "daily" }),
    });
  });

  it("stores a free pick without a block number from an older preview", async () => {
    const { task } = await setup();
    await confirm([{ ...pick(task.id), blockNo: 1 }]);
    expect((await getDayPlan(sql, OWNER_A, day))?.picks[0]).toMatchObject({ block_no: null, block_level: null });
  });

  it("reorders an active owner's unfinished picks and keeps prior versions and baselines", async () => {
    const character = await createCharacter(sql, OWNER_A, "Hero");
    const base = { character_id: character.id, reward_meso: 0, party_size: 1, target_count: 2, doping: "쌀먹", period_kind: "weekly" } as const;
    for (const title of ["Alpha", "Beta", "Done"]) await createEntry(sql, OWNER_A, { ...base, title, clear_minutes: 5 });
    const { runs } = buildDayRuns(await loadWeek(sql, OWNER_A, now));
    const byTitle = new Map(runs.map((run) => [run.title, run.todoId]));
    const alpha = byTitle.get("Alpha")!, beta = byTitle.get("Beta")!, done = byTitle.get("Done")!;
    await completeTodo(sql, OWNER_A, alpha, now, { units: 1 });
    const remaining = buildDayRuns(await loadWeek(sql, OWNER_A, now)).runs;
    const { plan } = await confirmDayPlan(sql, OWNER_A, confirmPayload(recommend(remaining, [], 30), 30, "recommended"), now);
    await completeTodo(sql, OWNER_A, done, now, { units: 2 });
    await setPickMissReason(sql, OWNER_A, plan.id, alpha, "Snapshot note");
    await sql`UPDATE plan_pick SET block_no = CASE WHEN todo_id = ${alpha} THEN 1 ELSE 2 END
      WHERE owner_id = ${OWNER_A} AND plan_id = ${plan.id}`;
    const original = (await getDayPlan(sql, OWNER_A, day))!.picks;
    const positions = original.map((p) => p.todo_id === alpha ? beta : p.todo_id === beta ? alpha : done);
    const reorder = { today: day, expectedVersionId: plan.id, order: positions };
    const movesDone = positions.map((id) => id === done ? alpha : id === alpha ? done : id);
    await expect(reorderDayPlan(sql, OWNER_B, reorder, now)).resolves.toEqual({ conflict: true });
    await expect(reorderDayPlan(sql, OWNER_A, { ...reorder, order: movesDone }, now))
      .rejects.toMatchObject({ field: "picks" });
    await expect(reorderDayPlan(sql, OWNER_A, reorder, now)).resolves.toMatchObject({ plan: { root_id: plan.id } });
    await expect(reorderDayPlan(sql, OWNER_A, reorder, now)).resolves.toEqual({ conflict: true });
    const [before, after] = await getDayPlanHistory(sql, OWNER_A, day);
    expect(before.picks).toEqual(original);
    expect(after.picks.map((p) => p.todo_id)).toEqual(positions);
    expect(after.picks.every((p) => p.block_no === null)).toBe(true);
    expect(after.picks.find((p) => p.todo_id === alpha)).toMatchObject({ units_before: 1, miss_reason: "Snapshot note" });
    expect(after.picks.find((p) => p.todo_id === done)).toMatchObject({ units_before: 0, units_today: 2, planned_units: 2 });
  });

  it("returns the stored result on repeat confirmation even if the original todo is done", async () => {
    const { boss, task } = await setup();
    const { plan } = await confirm([pick(boss.id)]);
    await completeTodo(sql, OWNER_A, boss.id, now, { units: 3 });
    await expect(confirmDayPlan(sql, OWNER_A, {
      budgetMinutes: 17, pickSource: "recommended", picks: [pick(boss.id), pick(task.id, 2)],
    }, now)).resolves.toEqual({ alreadyConfirmed: true, plan });
    await expect(getDayPlan(sql, OWNER_A, day)).resolves.toMatchObject({ picks: [{ todo_id: boss.id }] });
    const next = await confirmDayPlan(sql, OWNER_A, { budgetMinutes: 1, pickSource: "own", picks: [pick(task.id)] }, tomorrow);
    expect(next).toEqual({ plan: expect.objectContaining({ starts_at: tomorrow.toISOString() }) });
  });

  it("keeps exactly one plan and the winning picks for simultaneous requests", async () => {
    const { boss, task } = await setup();
    const results = await Promise.all([
      confirm([pick(boss.id, 1, 2), pick(task.id, 2)]),
      confirmDayPlan(sql, OWNER_A, {
        budgetMinutes: 80, pickSource: "recommended",
        picks: [pick(task.id), pick(boss.id, 2, 3)],
      }, now),
    ]);
    const winner = results.findIndex((result) => !result.alreadyConfirmed);
    expect(winner).toBeGreaterThanOrEqual(0);
    const { plan } = results[winner];
    expect(results[1 - winner]).toEqual({ alreadyConfirmed: true, plan });
    await expect(listPlans(sql, OWNER_A, { kind: "daily" })).resolves.toEqual([plan]);
    await expect(sql`SELECT count(*)::int AS count FROM plan_pick`).resolves.toEqual([{ count: 2 }]);
    await expect(getDayPlan(sql, OWNER_A, day)).resolves.toMatchObject({
      plan, picks: winner === 0
        ? [{ todo_id: boss.id, planned_units: 2 }, { todo_id: task.id }]
        : [{ todo_id: task.id }, { todo_id: boss.id, planned_units: 3 }],
    });
  });

  it("revises the budget twice, keeps each snapshot and its annotations, and leaves runs untouched", async () => {
    const { boss, task } = await setup();
    const { plan: first } = await confirm([pick(boss.id, 1, 3), pick(task.id, 2)]);
    await setPickMissReason(sql, OWNER_A, first.id, boss.id, "First boss reason");
    await setPickMissReason(sql, OWNER_A, first.id, task.id, "Original reason");
    await completeTodo(sql, OWNER_A, boss.id, now, { units: 1, actual_minutes: 8 });
    const runs = await sql`SELECT * FROM run_record`;
    const firstSnapshot = await getDayPlan(sql, OWNER_A, day);
    const change = { today: day, expectedVersionId: first.id, budgetMinutes: 20, pickSource: "own" as const, picks: [pick(boss.id, 1, 2)] };
    const second = await reviseDayPlan(sql, OWNER_A, change, now);
    if ("conflict" in second) throw new Error("Unexpected conflict");
    expect((await getDayPlan(sql, OWNER_A, day))?.picks[0].miss_reason).toBe("First boss reason");
    await expect(reviseDayPlan(sql, OWNER_A, change, now)).resolves.toEqual({ conflict: true });
    await expect(setPickMissReason(sql, OWNER_A, first.id, task.id, null)).rejects.toMatchObject({ field: "plan_id" });
    await setPickMissReason(sql, OWNER_A, second.plan.id, boss.id, "Revision reason");
    const third = await reviseDayPlan(sql, OWNER_A, {
      ...change, expectedVersionId: second.plan.id, budgetMinutes: 60, picks: [pick(task.id), pick(boss.id, 2, 2)],
    }, now);
    if ("conflict" in third) throw new Error("Unexpected conflict");
    await expect(confirm([pick(task.id)])).resolves.toEqual({ alreadyConfirmed: true, plan: third.plan });
    await expect(listPlans(sql, OWNER_A, { kind: "daily" })).resolves.toEqual([third.plan]);
    const history = await getDayPlanHistory(sql, OWNER_A, day);
    expect(history.map(({ plan }) => [plan.id, plan.root_id, plan.budget_minutes, plan.use_yn])).toEqual([
      [first.id, first.id, 40, "N"], [second.plan.id, first.id, 20, "N"], [third.plan.id, first.id, 60, "Y"],
    ]);
    expect(history[0].picks).toEqual(firstSnapshot?.picks);
    expect(history[1].picks).toMatchObject([{ plan_id: second.plan.id, todo_id: boss.id, units_before: 1, planned_units: 2, miss_reason: "Revision reason" }]);
    expect(history[2].picks).toMatchObject([{ todo_id: task.id, miss_reason: null }, { todo_id: boss.id, miss_reason: "Revision reason" }]);
    expect(history[2]).toEqual(await getDayPlan(sql, OWNER_A, day));
    await expect(sql`SELECT * FROM run_record`).resolves.toEqual(runs);
  });

  it("checks revision fit using registered minutes even without a preview and leaves transition minutes as slack", async () => {
    const { character, boss, weekly } = await setup();
    await createEntry(sql, OWNER_A, {
      character_id: character.id, period_kind: "weekly", title: "Another boss",
      clear_minutes: 5, doping: "base", reward_meso: 0, party_size: 1, target_count: 1,
    });
    await generateTodos(sql, OWNER_A, weekly.root_id);
    const second = (await listTodos(sql, OWNER_A, { planRootId: weekly.root_id }, now)).find((todo) => todo.title === "Another boss")!;
    const picks = [pick(boss.id), pick(second.id, 2)];
    const input = { today: day, budgetMinutes: 11, pickSource: "own" as const, picks };
    const { plan } = await confirmDayPlan(sql, OWNER_A, input, now);
    expect(plan.expected_minutes).toBe(12); // Existing first confirmations may save an over-budget own plan.
    const revision = { ...input, expectedVersionId: plan.id };
    await expect(reviseDayPlan(sql, OWNER_A, revision, now)).rejects.toMatchObject({
      field: "budget_minutes", message: "최소 12분이 필요합니다.",
    });
    expect(await getDayPlanHistory(sql, OWNER_A, day)).toHaveLength(1);
    await sql`UPDATE todo SET expected_minutes = 18 WHERE id = ${boss.id}`; // 6 min per boss unit
    await expect(reviseDayPlan(sql, OWNER_A, revision, now)).resolves.toMatchObject({ plan: { budget_minutes: 11, expected_minutes: 11 } });
    const reopened = segmentsFromPicks((await getDayPlan(sql, OWNER_A, day))!.picks, () => 0);
    expect(reopened.map((segment) => [segment.minutes, segment.transitionMinutes])).toEqual([[11, 1]]);
  });

  it("keeps the active version when a replan is stale or ineligible, and accepts an empty remainder", async () => {
    const { boss } = await setup();
    const { plan } = await confirm([pick(boss.id)]);
    const revision = { today: day, expectedVersionId: plan.id, budgetMinutes: 5, pickSource: "recommended" as const, picks: [pick(boss.id)] };
    await expect(reviseDayPlan(sql, OWNER_A, revision, tomorrow)).rejects.toMatchObject({ field: "today" });
    await expect(confirmDayPlan(sql, OWNER_A, revision, tomorrow)).rejects.toMatchObject({ field: "today" });
    await completeTodo(sql, OWNER_A, boss.id, now, { units: 3 });
    await expect(reviseDayPlan(sql, OWNER_A, revision, now)).rejects.toMatchObject({ field: "picks" });
    expect((await getDayPlanHistory(sql, OWNER_A, day)).map((version) => version.plan)).toEqual([plan]);
    await expect(reviseDayPlan(sql, OWNER_A, { ...revision, picks: [] }, now)).resolves.toMatchObject({ plan: { budget_minutes: 5 } });
    await expect(getDayPlan(sql, OWNER_A, day)).resolves.toMatchObject({ picks: [] });
    await expect(getDayPlanHistory(sql, OWNER_A, "2026-12-04")).resolves.toEqual([]);
  });

  it("allows only one revision from the same version even with disjoint picks", async () => {
    const { boss, task } = await setup();
    const { plan } = await confirm([pick(boss.id)]);
    const revision = { today: day, expectedVersionId: plan.id, budgetMinutes: 15, pickSource: "own" as const };
    const results = await Promise.all([
      reviseDayPlan(sql, OWNER_A, { ...revision, picks: [pick(boss.id)] }, now),
      reviseDayPlan(sql, OWNER_A, { ...revision, picks: [pick(task.id)] }, now),
    ]);
    expect(results.filter((result) => "conflict" in result)).toEqual([{ conflict: true }]);
    expect(await getDayPlanHistory(sql, OWNER_A, day)).toHaveLength(2);
  });

  it("reopens the previewed pin order and keeps valid pins for another replan", async () => {
    const ch = await createCharacter(sql, OWNER_A, "Hero");
    const base = { period_kind: "weekly" as const, reward_meso: 0, party_size: 1, target_count: 1 };
    await createEntry(sql, OWNER_A, { ...base, character_id: ch.id, title: "First", clear_minutes: 10, doping: "풀도핑" });
    await createEntry(sql, OWNER_A, { ...base, character_id: ch.id, title: "Middle", clear_minutes: 5, doping: "base" });
    await createEntry(sql, OWNER_A, { ...base, character_id: ch.id, title: "Last", clear_minutes: 12, doping: "콜렉터", target_count: 3 });
    const weekly = await ensurePeriodPlan(sql, OWNER_A, "weekly", now);
    const todos = await listTodos(sql, OWNER_A, { planRootId: weekly.root_id }, now);
    const byTitle = Object.fromEntries(todos.map((todo) => [todo.title, todo.id]));
    const runs = [
      { todoId: byTitle.First, characterId: ch.id, unitMinutes: 10, units: 1, level: 3 },
      { todoId: byTitle.Middle, characterId: ch.id, unitMinutes: 5, units: 1, level: 1 },
      { todoId: byTitle.Last, characterId: ch.id, unitMinutes: 12, units: 3, level: 2 },
    ].map((run) => ({ ...run, mesoPerUnit: 1, kind: "boss" as const, level: run.level as 1 | 2 | 3 }));
    const pins = { [byTitle.First]: "first" as const, [byTitle.Last]: "last" as const };
    const result = recommendWithMustDos(runs, [], 60, pins);
    if (!result.ok) throw new Error("Expected a plan");
    const payload = confirmPayload(result.plan, 60, "recommended", day);
    const reversed = payload.picks.map((p) => ({ ...p, position: payload.picks.length + 1 - p.position }));
    await expect(confirmDayPlan(sql, OWNER_A, { ...payload, picks: reversed }, now)).rejects.toMatchObject({ field: "picks" });
    await confirmDayPlan(sql, OWNER_A, payload, now);
    const stored = (await getDayPlan(sql, OWNER_A, day))!;
    const visibleOrder = (segments: typeof result.plan.segments) =>
      segments.flatMap((segment) => segmentParts(segment).flatMap((part) => part.runs.map((run) => run.todoId)));
    const expectedOrder = [byTitle.First, byTitle.Middle, byTitle.Last];
    const reopened = segmentsFromPicks(stored.picks, () => 1);
    expect(visibleOrder(result.plan.segments)).toEqual(expectedOrder);
    expect(planOrder(result.plan)).toEqual(expectedOrder);
    expect(payload.picks.map((p) => p.todoId)).toEqual(expectedOrder);
    expect(visibleOrder(reopened)).toEqual(expectedOrder);
    expect(reopened).toHaveLength(1);
    expect(reopened.map((segment) => [segment.characterId, segment.startMinute, segment.minutes])).toEqual(
      result.plan.segments.map((segment) => [segment.characterId, segment.startMinute, segment.minutes]),
    );
    expect(reopened[0].blocks[1]).toMatchObject({ level: 2, minutes: 36, capacityMinutes: 60 });
    expect(remainingMustDos(stored.picks, runs)).toEqual(pins);
    await completeTodo(sql, OWNER_A, byTitle.First, now);
    const refreshed = (await getDayPlan(sql, OWNER_A, day))!;
    expect(remainingMustDos(refreshed.picks, runs)).toEqual({ [byTitle.Last]: "last" });
  });

  it("rejects character reentry in both payload formats and preserves a historical reentry in saved order", async () => {
    const { character, boss, task, weekly } = await setup();
    await createEntry(sql, OWNER_A, {
      character_id: character.id, period_kind: "weekly", title: "Later boss",
      clear_minutes: 5, doping: "base", reward_meso: 0, party_size: 1, target_count: 1,
    });
    await generateTodos(sql, OWNER_A, weekly.root_id);
    const later = (await listTodos(sql, OWNER_A, { planRootId: weekly.root_id }, now)).find((todo) => todo.title === "Later boss")!;
    const reentry = [pick(boss.id), pick(task.id, 2), pick(later.id, 3)];
    await expect(confirm(reentry)).rejects.toMatchObject({ field: "picks" });
    const sequence = (segment: number, unitMinutes: number, level: 1 | 2) =>
      ({ segment, characterId: character.id, unitMinutes, level, kind: "boss" as const });
    await expect(confirm([
      { ...pick(boss.id), blockNo: 1, blockLevel: 2, sequence: sequence(1, 7, 2) },
      { ...pick(later.id, 2), sequence: sequence(2, 5, 1) },
    ])).rejects.toMatchObject({ field: "picks" });
    expect(await getDayPlan(sql, OWNER_A, day)).toBeNull();

    const contiguous = [pick(boss.id), pick(later.id, 2), pick(task.id, 3)];
    const { plan } = await confirm(contiguous);
    // Fixture for an older version created before the single-visit rule.
    await sql`UPDATE plan_pick SET position = 4 WHERE plan_id = ${plan.id} AND todo_id = ${later.id}`;
    const oldOrder = [boss.id, task.id, later.id];
    const revision = { today: day, expectedVersionId: plan.id, budgetMinutes: 20, pickSource: "own" as const };
    await expect(reviseDayPlan(sql, OWNER_A, { ...revision, picks: reentry }, now)).rejects.toMatchObject({ field: "picks" });
    expect((await getDayPlan(sql, OWNER_A, day))?.picks.map((p) => p.todo_id)).toEqual(oldOrder);
    await reviseDayPlan(sql, OWNER_A, { ...revision, picks: contiguous }, now);
    const history = await getDayPlanHistory(sql, OWNER_A, day);
    expect(history.map(({ picks }) => picks.map((p) => p.todo_id))).toEqual([oldOrder, contiguous.map((p) => p.todoId)]);
    expect(segmentsFromPicks(history[0].picks, () => 0).map((segment) => segment.characterId)).toEqual([
      character.id, "", character.id,
    ]);
  });

  it.each(["done todo", "too many units", "inactive character", "unknown todo", "deleted todo", "old week"] as const)(
    "rejects a %s without persisting any part of the request", async (reason) => {
      const { character, boss, task } = await setup();
      let rejected = pick(boss.id, 2);
      if (reason === "done todo") await completeTodo(sql, OWNER_A, boss.id, now, { units: 3 });
      if (reason === "too many units") {
        await completeTodo(sql, OWNER_A, boss.id, now, { units: 2 });
        rejected = pick(boss.id, 2, 2);
      }
      if (reason === "inactive character") await hideCharacter(sql, OWNER_A, character.id);
      if (reason === "unknown todo") rejected = pick("9223372036854775807", 2);
      if (reason === "deleted todo") await deleteTodo(sql, OWNER_A, boss.id);
      if (reason === "old week") {
        const week = await ensurePeriodPlan(sql, OWNER_A, "weekly", new Date("2026-11-26T00:00:00Z"));
        const [old] = await listTodos(sql, OWNER_A, { planRootId: week.root_id }, now);
        rejected = pick(old.id, 2);
      }
      await expect(confirm([pick(task.id), rejected])).rejects.toMatchObject({ field: "picks" });
      await expect(getDayPlan(sql, OWNER_A, day)).resolves.toBeNull();
      await expect(sql`SELECT count(*)::int AS count FROM plan_pick`).resolves.toEqual([{ count: 0 }]);
    },
  );

  it("captures the units already completed today and keeps that baseline after another run", async () => {
    const { boss } = await setup();
    await completeTodo(sql, OWNER_A, boss.id, now, { units: 1 });
    await confirm([pick(boss.id, 1, 2)]);
    await completeTodo(sql, OWNER_A, boss.id, now, { units: 3 });
    await expect(getDayPlan(sql, OWNER_A, day)).resolves.toMatchObject({
      picks: [{ units_before: 1, units_today: 3, done_n: 3, planned_units: 2 }],
    });
  });

  it("rejects header editing and permits updating only the pick's miss reason", async () => {
    const { boss } = await setup();
    const { plan } = await confirm([pick(boss.id)]);
    const before = await getDayPlan(sql, OWNER_A, day);
    await expect(editPlan(sql, OWNER_A, plan.root_id, plan.id, {
      title: "Edit", priority: 3, expected_minutes: 1, success_criteria: "Edit",
    })).rejects.toMatchObject({ field: "plan_id" });
    await expect(setPickMissReason(sql, OWNER_A, plan.id, boss.id, "  Missed  ")).resolves.toBe(true);
    const after = await getDayPlan(sql, OWNER_A, day);
    expect(after).toEqual({ plan, picks: [{ ...before?.picks[0], miss_reason: "Missed" }] });
    await expect(setPickMissReason(sql, OWNER_A, plan.id, boss.id, null)).resolves.toBe(true);
    await expect(getDayPlan(sql, OWNER_A, day)).resolves.toEqual(before);
  });

  it("keeps daily plans out of period retro detail, history and the queue", async () => {
    const { weekly, boss } = await setup();
    const afterWeek = new Date(weekly.ends_at);
    const before = await getRetro(sql, OWNER_A, weekly.root_id, afterWeek);
    const history = await listRetroHistory(sql, OWNER_A, {}, afterWeek);
    const queue = await listPlansNeedingRetro(sql, OWNER_A, afterWeek);
    const { plan } = await confirm([pick(boss.id)]);
    await expect(getRetro(sql, OWNER_A, plan.root_id, afterWeek)).resolves.toBeNull();
    await expect(getRetro(sql, OWNER_A, weekly.root_id, afterWeek)).resolves.toEqual(before);
    await expect(listRetroHistory(sql, OWNER_A, {}, afterWeek)).resolves.toEqual(history);
    await expect(listRetroHistory(sql, OWNER_A, { kind: "daily" }, afterWeek)).resolves.toEqual([]);
    await expect(listPlansNeedingRetro(sql, OWNER_A, afterWeek)).resolves.toEqual(queue);
  });
});
