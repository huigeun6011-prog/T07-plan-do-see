import { OWNER_A, OWNER_B } from "./helpers/owners";
import { describe, expect, it, vi } from "vitest";
import { applyChanges } from "../db/changes";
import { createCharacter, listCharacters } from "../db/characters";
import { confirmDayPlan, getDayPlan } from "../db/day-plan";
import { getActiveEntry, listEntries } from "../db/entries";
import { buildExport } from "../db/export";
import { ensurePeriodPlan } from "../db/plans";
import { listRuns } from "../db/runs";
import { createTodo, getTodo, listTodos } from "../db/todos";
import { loadWeek } from "../db/week";
import type { Change, EntryFields } from "../lib/changes";
import { recommend } from "../lib/day-planner";
import { buildDayRuns } from "../lib/ui/day";
import { applySchema, connectSchemaDatabase } from "../scripts/schema.mjs";
import { useTestDatabase } from "./helpers/db";

const before = new Date("2026-11-27T14:59:59.000Z");
const now = new Date("2026-11-27T15:00:00.000Z");
const earlierDay = "2026-11-27";
const today = "2026-11-28";
const mission: EntryFields = {
  kind: "mission", cycle: "weekly", title: "Hunt", minutes: null, partySize: 1, rewardMeso: 0,
  memo: "", doping: "", targetCount: 1,
};

describe("edit mode changes", () => {
  const sql = useTestDatabase();

  it("resolves temp IDs in order, keeps independent changes after errors, and generates the todo immediately", async () => {
    const changes: Change[] = [
      { op: "character.add", tempId: "new-character", name: "계정", color: "#b5e0c8" },
      { op: "character.add", tempId: "bad-character", name: "Failure", color: "#ff0000" },
      { op: "entry.add", tempId: "bad-mission", characterId: "bad-character", fields: mission },
      { op: "entry.add", tempId: "new-mission", characterId: "new-character", fields: mission },
      { op: "entry.edit", rootId: "new-mission", expectedVersion: "new-mission", fields: { title: "Updated" } },
      { op: "todo.done", todoId: "bad-mission", runDate: today, done: true },
      { op: "todo.done", todoId: "new-mission", runDate: today, done: true },
      { op: "character.rename", characterId: "new-character", name: "Owner" },
    ];
    expect((await applyChanges(sql, OWNER_A, changes, now)).results).toEqual([
      { index: 0, ok: true, id: expect.any(String) },
      { index: 1, ok: false, message: "선택할 수 있는 캐릭터 색상을 확인하세요." },
      { index: 2, ok: false, message: "먼저 추가해야 하는 항목이 반영되지 않았습니다." },
      { index: 3, ok: true, id: expect.any(String) },
      { index: 4, ok: true },
      { index: 5, ok: false, message: "먼저 추가해야 하는 항목이 반영되지 않았습니다." },
      { index: 6, ok: true },
      { index: 7, ok: true },
    ]);
    const [character] = await listCharacters(sql, OWNER_A);
    const [entry] = await listEntries(sql, OWNER_A);
    const [todo] = await listTodos(sql, OWNER_A, {}, now);
    expect(character).toMatchObject({ name: "Owner", color: "#b5e0c8" });
    expect(entry).toMatchObject({ character_id: character.id, title: "Updated", clear_minutes: null });
    expect(todo).toMatchObject({ entry_id: entry.root_id, title: "Updated", expected_minutes: null, is_done: true });
    const stale = await applyChanges(sql, OWNER_A, [
      { op: "entry.edit", rootId: entry.root_id, expectedVersion: entry.root_id, fields: { title: "Stale" } },
      { op: "character.color", characterId: character.id, color: "#c5cbea" },
    ], now);
    expect(stale.results).toEqual([
      { index: 0, ok: false, message: "등록이 바뀌었습니다. 새로고침 후 다시 시도하세요." },
      { index: 1, ok: true },
    ]);
    await expect(getActiveEntry(sql, OWNER_A, entry.root_id)).resolves.toMatchObject({ title: "Updated" });
    expect((await loadWeek(sql, OWNER_A, now)).summary.weekly.characters[0]).toMatchObject({
      name: "Owner", color: "#c5cbea", totalMinutes: 0, doneMinutes: 0, doneItems: 1,
    });
  }, 30_000);

  it("preserves mission doping on batch add and edit and fills a boss block with it", async () => {
    const character = await createCharacter(sql, OWNER_A, "Owner");
    const { results } = await applyChanges(sql, OWNER_A, [
      { op: "entry.add", tempId: "hunt", characterId: character.id, fields: { ...mission, minutes: 10, doping: "콜렉터" } },
      { op: "entry.add", tempId: "boss", characterId: character.id, fields: {
        ...mission, kind: "boss", title: "Boss", minutes: 20, doping: "풀도핑",
      } },
    ], now);
    expect(results.map(({ ok }) => ok)).toEqual([true, true]);
    const added = results[0];
    if (!added.ok || !added.id) throw new Error("Expected a new mission entry");
    const rootId = added.id;
    const created = await getActiveEntry(sql, OWNER_A, rootId);
    expect(created?.doping).toBe("콜렉터");
    if (!created) throw new Error("Expected the active mission entry");

    const edited = await applyChanges(sql, OWNER_A, [
      { op: "entry.edit", rootId, expectedVersion: created.id, fields: { doping: "풀도핑" } },
    ], now);
    expect(edited.results).toMatchObject([{ ok: true }]);
    await expect(getActiveEntry(sql, OWNER_A, rootId)).resolves.toMatchObject({ doping: "풀도핑" });

    const week = await loadWeek(sql, OWNER_A, now);
    expect(week.weekly.groups[0].missions[0]).toMatchObject({ doping: "풀도핑" });
    const plan = recommend(buildDayRuns(week).runs, [], 30);
    expect(plan).toMatchObject({ minutes: 30, warnings: [] });
    expect(plan.segments[0].blocks).toMatchObject([{
      level: 3, minutes: 30, capacityMinutes: 30,
      runs: [{ kind: "boss", level: 3 }, { kind: "mission", level: 3, mesoPerUnit: 0 }],
    }]);
  }, 30_000);

  it("sets only today's units, repeats safely, and resets to the earlier-day floor", async () => {
    const character = await createCharacter(sql, OWNER_A, "Owner");
    await applyChanges(sql, OWNER_A, [
      { op: "entry.add", tempId: "hunt", characterId: character.id, fields: { ...mission, minutes: 30, targetCount: 6 } },
      { op: "todo.units", todoId: "hunt", units: 2, runDate: earlierDay },
    ], before);
    const [todo] = await listTodos(sql, OWNER_A, {}, before);
    const progress: Change[] = [
      { op: "todo.units", todoId: todo.id, units: 5, runDate: today },
      { op: "todo.units", todoId: todo.id, units: 4, runDate: today },
      { op: "todo.minutes", todoId: todo.id, runDate: today, minutes: 45 },
    ];
    for (let attempt = 0; attempt < 2; attempt++) {
      expect((await applyChanges(sql, OWNER_A, progress, now)).results).toEqual([
        { index: 0, ok: false, message: "이전 날짜의 기록을 포함해 목표 횟수를 넘길 수 없습니다." },
        { index: 1, ok: true }, { index: 2, ok: true },
      ]);
      const runs = await listRuns(sql, OWNER_A, todo.id);
      expect(runs).toHaveLength(2);
      expect(runs[1]).toMatchObject({ units: 4, actual_minutes: 45, done: true });
      await expect(getTodo(sql, OWNER_A, todo.id)).resolves.toMatchObject({ done_n: 6, is_done: true });
    }
    expect((await applyChanges(sql, OWNER_A, [{ op: "todo.units", todoId: todo.id, units: 0, runDate: today }], now)).results)
      .toEqual([{ index: 0, ok: true }]);
    await expect(getTodo(sql, OWNER_A, todo.id)).resolves.toMatchObject({ done_n: 2, is_done: false });
    await expect(listRuns(sql, OWNER_A, todo.id)).resolves.toMatchObject([
      { run_date: earlierDay, units: 2, done: true }, { run_date: today, units: 4, done: false },
    ]);
    const week = await loadWeek(sql, OWNER_A, now);
    expect(week.weekly.groups[0].missions[0]).toMatchObject({
      other_days_units: 2, today_done: false, target_count: 6, expected_minutes: 180,
    });
    expect(week.summary.weekly.totals.doneMinutes).toBe(60);
  }, 30_000);

  it.each([null, 10])("freezes a counter after one unit when registration minutes become %s", async (minutes) => {
    const character = await createCharacter(sql, OWNER_A, "Owner");
    const { results } = await applyChanges(sql, OWNER_A, [
      { op: "entry.add", tempId: "hunt", characterId: character.id, fields: { ...mission, minutes: 30, targetCount: 6 } },
      { op: "todo.units", todoId: "hunt", units: 1, runDate: today },
      { op: "todo.minutes", todoId: "hunt", runDate: today, minutes: 45 },
    ], now);
    expect(results.map(({ ok }) => ok)).toEqual([true, true, true]);
    const [entry] = await listEntries(sql, OWNER_A);
    const [todo] = await listTodos(sql, OWNER_A, {}, now);
    const runs = await listRuns(sql, OWNER_A, todo.id);
    expect(todo).toMatchObject({ entry_version_id: entry.id, expected_minutes: 180, target_count: 6, done_n: 1, is_done: false });
    expect(runs).toMatchObject([{ done: true, units: 1, actual_minutes: 45 }]);

    const edited = await applyChanges(sql, OWNER_A, [
      { op: "entry.edit", rootId: entry.root_id, expectedVersion: entry.id, fields: { minutes, targetCount: 4 } },
    ], now);
    expect(edited.results).toEqual([{ index: 0, ok: true }]);
    await expect(getActiveEntry(sql, OWNER_A, entry.root_id)).resolves.toMatchObject({ clear_minutes: minutes, target_count: 4 });
    // Turning the time off clears only expected_minutes; everything else stays frozen.
    await expect(getTodo(sql, OWNER_A, todo.id)).resolves.toEqual(minutes === null ? { ...todo, expected_minutes: null } : todo);
    await expect(listRuns(sql, OWNER_A, todo.id)).resolves.toEqual(runs);
  }, 30_000);

  it("keeps a completed boss's title, version and time when editing its registration", async () => {
    const character = await createCharacter(sql, OWNER_A, "Owner");
    const { results } = await applyChanges(sql, OWNER_A, [
      {
        op: "entry.add", tempId: "boss", characterId: character.id,
        fields: { ...mission, kind: "boss", title: "Normal Lotus", minutes: 15 },
      },
      { op: "todo.done", todoId: "boss", runDate: today, done: true },
    ], now);
    expect(results.map(({ ok }) => ok)).toEqual([true, true]);
    const [entry] = await listEntries(sql, OWNER_A);
    const [todo] = await listTodos(sql, OWNER_A, {}, now);
    expect(todo).toMatchObject({ title: "Normal Lotus", entry_version_id: entry.id, expected_minutes: 15, is_done: true });

    const renamed = await applyChanges(sql, OWNER_A, [
      { op: "entry.edit", rootId: entry.root_id, expectedVersion: entry.id, fields: { title: "Hard Lotus" } },
    ], now);
    expect(renamed.results).toEqual([{ index: 0, ok: true }]);
    const [current] = await listEntries(sql, OWNER_A);
    expect(current.title).toBe("Hard Lotus");
    await expect(getTodo(sql, OWNER_A, todo.id)).resolves.toEqual(todo);

    const timed = await applyChanges(sql, OWNER_A, [
      { op: "entry.edit", rootId: entry.root_id, expectedVersion: current.id, fields: { minutes: 25 } },
    ], now);
    expect(timed.results).toEqual([{ index: 0, ok: true }]);
    await expect(getActiveEntry(sql, OWNER_A, entry.root_id)).resolves.toMatchObject({ clear_minutes: 25 });
    await expect(getTodo(sql, OWNER_A, todo.id)).resolves.toEqual(todo);
  }, 30_000);

  it("turning a recorded boss's time off clears only its expected minutes and leaves other owners alone", async () => {
    const [characterA, characterB] = await Promise.all([createCharacter(sql, OWNER_A, "A"), createCharacter(sql, OWNER_B, "B")]);
    const fields = { ...mission, kind: "boss" as const, title: "Lotus", minutes: 15 };
    const add = (tempId: string, characterId: string): Change[] => [
      { op: "entry.add", tempId, characterId, fields },
      { op: "todo.done", todoId: tempId, runDate: today, done: true },
    ];
    await applyChanges(sql, OWNER_A, [...add("a1", characterA.id), { op: "entry.add", tempId: "a2", characterId: characterA.id, fields: { ...fields, title: "Other" } }], now);
    await applyChanges(sql, OWNER_B, add("b1", characterB.id), now);
    const entriesA = await listEntries(sql, OWNER_A);
    const todosA = await listTodos(sql, OWNER_A, {}, now);
    const [todoB] = await listTodos(sql, OWNER_B, {}, now);
    const withRecord = todosA.find(({ is_done }) => is_done)!;
    const withoutRecord = todosA.find(({ is_done }) => !is_done)!;
    const entryOf = (todo: { entry_id: string | null }) => entriesA.find(({ root_id }) => root_id === todo.entry_id)!;
    for (const todo of [withRecord, withoutRecord]) {
      const entry = entryOf(todo);
      const edited = await applyChanges(sql, OWNER_A, [
        { op: "entry.edit", rootId: entry.root_id, expectedVersion: entry.id, fields: { minutes: null, title: `Renamed ${todo.id}` } },
      ], now);
      expect(edited.results).toEqual([{ index: 0, ok: true }]);
    }
    await expect(getTodo(sql, OWNER_A, withRecord.id)).resolves.toEqual({ ...withRecord, expected_minutes: null });
    await expect(getTodo(sql, OWNER_A, withoutRecord.id)).resolves.toMatchObject({
      title: `Renamed ${withoutRecord.id}`, expected_minutes: null, entry_version_id: expect.not.stringMatching(withoutRecord.entry_version_id!),
    });
    await expect(getTodo(sql, OWNER_B, todoB.id)).resolves.toEqual(todoB);
  }, 30_000);

  it("locks all three todo operations at midnight and keeps the previous records unchanged", async () => {
    const character = await createCharacter(sql, OWNER_A, "Owner");
    await applyChanges(sql, OWNER_A, [
      { op: "entry.add", tempId: "monthly", characterId: character.id, fields: { ...mission, title: "Monthly", cycle: "monthly" } },
      { op: "todo.done", todoId: "monthly", runDate: earlierDay, done: true },
      { op: "entry.add", tempId: "counter", characterId: character.id, fields: { ...mission, targetCount: 2 } },
      { op: "todo.units", todoId: "counter", runDate: earlierDay, units: 1 },
    ], before);
    const todos = await listTodos(sql, OWNER_A, {}, before);
    const monthly = todos.find(({ target_count }) => target_count === 1)!;
    const counter = todos.find(({ target_count }) => target_count === 2)!;
    const changes: Change[] = [
      { op: "todo.done", todoId: monthly.id, runDate: earlierDay, done: false },
      { op: "todo.units", todoId: counter.id, runDate: earlierDay, units: 2 },
      { op: "todo.minutes", todoId: counter.id, runDate: earlierDay, minutes: 15 },
    ];
    expect((await applyChanges(sql, OWNER_A, changes, before)).results.map(({ ok }) => ok)).toEqual([true, true, true]);
    expect((await applyChanges(sql, OWNER_A, changes, now)).results).toEqual(changes.map((_, index) => ({
      index, ok: false, message: "이전 날짜의 기록은 수정할 수 없습니다.",
    })));
    await expect(listRuns(sql, OWNER_A, monthly.id)).resolves.toMatchObject([{ done: false, run_date: earlierDay }]);
    await expect(listRuns(sql, OWNER_A, counter.id)).resolves.toMatchObject([
      { done: true, run_date: earlierDay, units: 2, actual_minutes: 15 },
    ]);
  }, 30_000);


  async function createWeeklyTodo() {
    const weekly = await ensurePeriodPlan(sql, OWNER_A, "weekly", now);
    return createTodo(sql, OWNER_A, weekly.root_id, { title: "Hunt", expected_minutes: 10 });
  }

  const startedAt = "2026-11-27T14:50:00.000Z";
  const endedAt = "2026-11-27T14:59:30.000Z";
  const times = (todoId: string): Extract<Change, { op: "run.times" }> =>
    ({ op: "run.times", todoId, runDate: today, startedAt, endedAt });

  it("saves active seconds with rounded minutes, preserves retries, and clears precision on edits or undo", async () => {
    const todo = await createWeeklyTodo();
    const measured = { ...times(todo.id), seconds: 150 };
    const checked: Change = { op: "todo.done", todoId: todo.id, runDate: today, done: true };
    const override: Change = { op: "todo.minutes", todoId: todo.id, runDate: today, minutes: 4 };
    const read = () => listRuns(sql, OWNER_A, todo.id);
    await expect(applyChanges(sql, OWNER_A, [checked, measured], now)).resolves.toEqual({
      results: [{ index: 0, ok: true }, { index: 1, ok: true }],
    });
    await expect(read()).resolves.toMatchObject([{ actual_seconds: 150, actual_minutes: 3 }]);
    expect((await buildExport(sql, OWNER_A, now)).tables.run_record).toMatchObject([{ actual_seconds: 150, actual_minutes: 3 }]);
    const invalidate = vi.fn();
    await applyChanges(sql, OWNER_A, [measured, times(todo.id)], now, invalidate);
    expect(invalidate).not.toHaveBeenCalled();
    expect((await applyChanges(sql, OWNER_B, [measured], now)).results[0].ok).toBe(false);
    expect((await applyChanges(sql, OWNER_A, [{ ...measured, seconds: 600 }], now)).results[0].ok).toBe(false);
    await expect(read()).resolves.toMatchObject([{ actual_seconds: 150, actual_minutes: 3 }]);
    await applyChanges(sql, OWNER_A, [override], now);
    await expect(read()).resolves.toMatchObject([{ actual_seconds: null, actual_minutes: 4 }]);
    await applyChanges(sql, OWNER_A, [measured, { ...times(todo.id), startedAt: null, endedAt: null }], now);
    await expect(read()).resolves.toMatchObject([{ actual_seconds: null, started_at: null, ended_at: null }]);
    await applyChanges(sql, OWNER_A, [measured, { ...checked, done: false }], now);
    await expect(read()).resolves.toMatchObject([{ actual_seconds: null, done: false }]);
  }, 30_000);

  it("stores times, rounds derived minutes, and replays or clears times without duplicate writes", async () => {
    const todo = await createWeeklyTodo();
    const timer = times(todo.id);
    const invalidate = vi.fn();
    const changes: Change[] = [{ op: "todo.done", todoId: todo.id, runDate: today, done: true }, timer];
    expect((await applyChanges(sql, OWNER_A, changes, now)).results).toEqual([{ index: 0, ok: true }, { index: 1, ok: true }]);
    expect(await listRuns(sql, OWNER_A, todo.id)).toEqual([expect.objectContaining({
      run_date: today, started_at: startedAt, ended_at: endedAt, actual_minutes: 10,
    })]);

    await expect(applyChanges(sql, OWNER_A, [timer], now, invalidate)).resolves.toEqual({ results: [{ index: 0, ok: true }] });
    expect(invalidate).not.toHaveBeenCalled();

    const clear = { ...timer, startedAt: null, endedAt: null };
    await expect(applyChanges(sql, OWNER_A, [clear], now, invalidate)).resolves.toEqual({ results: [{ index: 0, ok: true }] });
    expect(await listRuns(sql, OWNER_A, todo.id)).toEqual([expect.objectContaining({
      started_at: null, ended_at: null, actual_minutes: 10,
    })]);
    await applyChanges(sql, OWNER_A, [clear], now, invalidate);
    expect(invalidate).toHaveBeenCalledTimes(1);
  }, 30_000);

  it("keeps typed minutes in either order and resolves temporary todo references", async () => {
    const owner = await createCharacter(sql, OWNER_A, "Owner");
    const tempId = "hunt";
    const minutes: Change = { op: "todo.minutes", todoId: tempId, runDate: today, minutes: 0 };
    const result = await applyChanges(sql, OWNER_A, [
      { op: "entry.add", tempId, characterId: owner.id, fields: mission },
      { op: "todo.done", todoId: tempId, runDate: today, done: true },
      minutes,
      times(tempId),
      { op: "todo.miss", todoId: tempId, reason: "일정 변경" },
    ], now);
    expect(result.results.map(({ ok }) => ok)).toEqual([true, true, true, true, true]);
    const [todo] = await listTodos(sql, OWNER_A, {}, now);
    expect(todo.miss_reason).toBe("일정 변경");
    expect(await listRuns(sql, OWNER_A, todo.id)).toEqual([expect.objectContaining({
      started_at: startedAt, ended_at: endedAt, actual_minutes: 0,
    })]);

    await expect(applyChanges(sql, OWNER_A, [
      times(todo.id), { ...minutes, todoId: todo.id, minutes: 4 },
    ], now)).resolves.toEqual({ results: [{ index: 0, ok: true }, { index: 1, ok: true }] });
    expect(await listRuns(sql, OWNER_A, todo.id)).toEqual([expect.objectContaining({ actual_minutes: 4 })]);
  }, 30_000);

  it("rejects times without a run, on another Seoul day, in reverse order, or with clock skew", async () => {
    const todo = await createWeeklyTodo();
    const timer = times(todo.id);
    const fail = (index: number, message: string) => ({ index, ok: false, message });
    expect((await applyChanges(sql, OWNER_A, [timer], now)).results).toEqual([fail(0, "완료와 함께 기록하세요")]);
    await applyChanges(sql, OWNER_A, [{ op: "todo.done", todoId: todo.id, runDate: today, done: true }], now);
    expect((await applyChanges(sql, OWNER_A, [
      { ...timer, runDate: earlierDay },
      { ...timer, runDate: "2026-11-29" },
      { ...timer, endedAt: "2026-11-27T14:49:59.000Z" },
      { ...timer, endedAt: "2026-11-27T15:02:00.001Z" },
      { ...timer, startedAt: "2026-11-26T14:59:59.999Z" },
      { ...timer, startedAt: "2026-02-30T15:00:00.000Z" },
    ], now)).results).toEqual([
      fail(0, "이전 날짜의 기록은 수정할 수 없습니다."),
      fail(1, "오늘 날짜의 기록만 수정할 수 있습니다."),
      fail(2, "종료 시각은 시작 시각보다 빠를 수 없습니다."),
      fail(3, "종료 시각이 서버 시간보다 2분 넘게 앞서 있습니다. 기기의 시계를 확인하세요."),
      fail(4, "시작 시각이 서버 시간보다 24시간 넘게 이전입니다. 기기의 시계를 확인하세요."),
      fail(5, "시작 시각을 올바른 날짜와 시간으로 입력하세요."),
    ]);
    expect(await listRuns(sql, OWNER_A, todo.id)).toEqual([expect.objectContaining({
      started_at: null, ended_at: null, actual_minutes: null,
    })]);
  }, 30_000);

  it("keeps pick and todo reasons independent when a change in the batch fails", async () => {
    const todo = await createWeeklyTodo();
    const { plan } = await confirmDayPlan(sql, OWNER_A, {
      budgetMinutes: 20, pickSource: "own", picks: [{ todoId: todo.id, plannedUnits: 1, position: 1 }],
    }, now);
    const pickReason: Change = { op: "pick.miss", planId: plan.id, todoId: todo.id, reason: "오늘 일정 변경" };
    const weeklyReason: Change = { op: "todo.miss", todoId: todo.id, reason: "주간 일정 변경" };
    const invalidate = vi.fn();
    expect((await applyChanges(sql, OWNER_A, [pickReason, times(todo.id), weeklyReason], now, invalidate)).results).toEqual([
      { index: 0, ok: true },
      { index: 1, ok: false, message: "완료와 함께 기록하세요" },
      { index: 2, ok: true },
    ]);
    expect(invalidate).toHaveBeenCalledTimes(1);
    const tomorrow = new Date("2026-11-28T15:00:00.000Z");
    expect((await applyChanges(sql, OWNER_A, [pickReason, weeklyReason], tomorrow, invalidate)).results).toEqual([
      { index: 0, ok: true }, { index: 1, ok: true },
    ]);
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect((await getDayPlan(sql, OWNER_A, today))?.picks[0].miss_reason).toBe("오늘 일정 변경");
    expect((await getTodo(sql, OWNER_A, todo.id))?.miss_reason).toBe("주간 일정 변경");

    const clearPick = { ...pickReason, reason: null };
    const clearWeekly = { ...weeklyReason, reason: null };
    await applyChanges(sql, OWNER_A, [clearPick], now);
    expect((await getDayPlan(sql, OWNER_A, today))?.picks[0].miss_reason).toBeNull();
    expect((await getTodo(sql, OWNER_A, todo.id))?.miss_reason).toBe("주간 일정 변경");
    await applyChanges(sql, OWNER_A, [clearWeekly], now);
    expect((await getTodo(sql, OWNER_A, todo.id))?.miss_reason).toBeNull();
    await applyChanges(sql, OWNER_A, [clearPick, clearWeekly], now, invalidate);
    expect(invalidate).toHaveBeenCalledTimes(1);
  }, 30_000);

  it("rejects oversized reasons, missing picks and todos, and inactive or non-daily plans", async () => {
    const todo = await createWeeklyTodo();
    const other = await createWeeklyTodo();
    const { plan } = await confirmDayPlan(sql, OWNER_A, {
      budgetMinutes: 20, pickSource: "own", picks: [{ todoId: todo.id, plannedUnits: 1, position: 1 }],
    }, now);
    const pickReason: Change = { op: "pick.miss", planId: plan.id, todoId: todo.id, reason: "미완료" };
    const tooLong = "가".repeat(201);
    const planError = "해당 날짜의 현재 일일 계획을 확인하세요.";
    expect((await applyChanges(sql, OWNER_A, [
      { ...pickReason, reason: tooLong },
      { op: "todo.miss", todoId: todo.id, reason: tooLong },
      { ...pickReason, todoId: other.id },
      { ...pickReason, planId: todo.plan_id },
      { op: "todo.miss", todoId: "99999", reason: null },
      { ...pickReason, planId: "bad-id" },
    ], now)).results).toEqual([
      { index: 0, ok: false, message: "차단 사유는 200자까지 입력할 수 있습니다." },
      { index: 1, ok: false, message: "차단 사유는 200자까지 입력할 수 있습니다." },
      { index: 2, ok: false, message: "이 일일 계획에 포함된 할 일이 아닙니다." },
      { index: 3, ok: false, message: planError },
      { index: 4, ok: false, message: "차단 사유를 기록할 할 일이 없습니다." },
      { index: 5, ok: false, message: planError },
    ]);
    expect((await getDayPlan(sql, OWNER_A, today))?.picks[0].miss_reason).toBeNull();
    await sql`UPDATE plan SET use_yn = 'N' WHERE id = ${plan.id}`;
    expect((await applyChanges(sql, OWNER_A, [pickReason], now)).results).toEqual([
      { index: 0, ok: false, message: planError },
    ]);
  }, 30_000);

  it("reorders entries added with a new character in the same batch", async () => {
    const { results } = await applyChanges(sql, OWNER_A, [
      { op: "character.add", tempId: "owner", name: "Owner", color: null },
      { op: "entry.add", tempId: "first", characterId: "owner", fields: mission },
      { op: "entry.add", tempId: "second", characterId: "owner", fields: { ...mission, title: "Second" } },
      { op: "entries.order", characterId: "owner", rootIds: ["second", "first"] },
    ], now);
    expect(results).toEqual([
      { index: 0, ok: true, id: expect.any(String) },
      { index: 1, ok: true, id: expect.any(String) },
      { index: 2, ok: true, id: expect.any(String) },
      { index: 3, ok: true },
    ]);
    const [owner] = await listCharacters(sql, OWNER_A);
    expect((await listEntries(sql, OWNER_A, { character_id: owner.id })).map(({ title }) => title))
      .toEqual(["Second", mission.title]);
  }, 30_000);

  it("checks the exact visible order and confines entry order to its owner", async () => {
    const first = await createCharacter(sql, OWNER_A, "First");
    const second = await createCharacter(sql, OWNER_A, "Second");
    const added = (await applyChanges(sql, OWNER_A, [
      { op: "entry.add", tempId: "first", characterId: first.id, fields: mission },
      { op: "entry.add", tempId: "second", characterId: first.id, fields: { ...mission, title: "Second" } },
      { op: "entry.add", tempId: "other", characterId: second.id, fields: mission },
    ], now)).results;
    const [a, b, c] = added.map((result) => result.ok ? result.id! : "");
    expect((await applyChanges(sql, OWNER_A, [
      { op: "characters.order", ids: [second.id] },
      { op: "entries.order", characterId: first.id, rootIds: [c, b] },
      { op: "characters.order", ids: [second.id, first.id] },
      { op: "entries.order", characterId: first.id, rootIds: [b, a] },
    ], now)).results.map(({ ok }) => ok)).toEqual([false, false, true, true]);
    expect((await listCharacters(sql, OWNER_A)).map(({ id }) => id)).toEqual([second.id, first.id]);
    expect((await listEntries(sql, OWNER_A, { character_id: first.id })).map(({ id }) => id)).toEqual([b, a]);
  });

  it("does not reassign legacy characterless entries or todos when the schema is reapplied", async () => {
    const char = await createCharacter(sql, OWNER_A, "First");
    const plan = await ensurePeriodPlan(sql, OWNER_A, "monthly", now);
    const [original] = await sql`
      WITH n AS (SELECT nextval(pg_get_serial_sequence('entry', 'id')) AS id)
      INSERT INTO entry (owner_id, id, root_id, title, period_kind, use_yn)
      SELECT ${OWNER_A}, id, id, ${"Old"}, 'monthly', 'N' FROM n RETURNING id
    `;
    await sql`
      INSERT INTO entry (owner_id, root_id, title, period_kind, tags)
      VALUES (${OWNER_A}, ${original.id}, ${"Dragon Island"}, 'monthly', ARRAY['mission'])
    `;
    const [todo] = await sql`
      INSERT INTO todo (owner_id, plan_id, entry_id, title, tags, due_at)
      VALUES (${OWNER_A}, ${plan.root_id}, ${original.id}, ${"Dragon Island"}, ARRAY['mission'], ${plan.ends_at}) RETURNING id
    `;
    await sql`INSERT INTO run_record (owner_id, todo_id, run_date) VALUES (${OWNER_A}, ${todo.id}, ${today})`;

    const schema = connectSchemaDatabase({ test: true });
    await applySchema(schema);
    await applySchema(schema);
    await expect(listCharacters(sql, OWNER_A)).resolves.toEqual([char]);
    await expect(sql`SELECT character_id FROM entry ORDER BY id`).resolves.toEqual([
      { character_id: null }, { character_id: null },
    ]);
    await expect(sql`SELECT character_id FROM todo WHERE id = ${todo.id}`).resolves.toEqual([{ character_id: null }]);
    expect((await loadWeek(sql, OWNER_A, now)).summary.monthly.characters).toEqual([]);
  }, 30_000);
});

describe("hide and restore through the batch", () => {
  const sql = useTestDatabase();
  it("hides with a rename in one request, drops the todo, restores it, and refuses bosses and other owners", async () => {
    const c = await createCharacter(sql, OWNER_A, "A");
    const applied = await applyChanges(sql, OWNER_A, [
      { op: "entry.add", tempId: "m", characterId: c.id, fields: mission },
      { op: "entry.add", tempId: "b", characterId: c.id, fields: { ...mission, kind: "boss", title: "Boss" } },
    ], now);
    const [m, b] = applied.results.map((r) => (r.ok ? r.id! : ""));
    const todos = async () => (await listTodos(sql, OWNER_A, {}, now)).map((t) => t.title).sort();
    expect(await todos()).toEqual(["Boss", "Hunt"]);
    const hide = await applyChanges(sql, OWNER_A, [
      { op: "character.rename", characterId: c.id, name: "Renamed" },
      { op: "entry.hide", rootId: m },
      { op: "entry.hide", rootId: b },
    ], now);
    expect(hide.results.map((r) => r.ok)).toEqual([true, true, false]);
    expect(await todos()).toEqual(["Boss"]);
    expect((await listEntries(sql, OWNER_A)).map((e) => e.title)).toEqual(["Boss"]);
    const foreign = await applyChanges(sql, OWNER_B, [{ op: "entry.restore", rootId: m }], now);
    expect(foreign.results[0].ok).toBe(false);
    const restore = await applyChanges(sql, OWNER_A, [{ op: "entry.restore", rootId: m }, { op: "entry.restore", rootId: m }], now);
    expect(restore.results.map((r) => r.ok)).toEqual([true, false]);
    expect(await todos()).toEqual(["Boss", "Hunt"]);
  }, 30_000);
});
