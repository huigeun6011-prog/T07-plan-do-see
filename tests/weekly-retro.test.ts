import { requireOwner } from "../app/auth/server";
import { OWNER_A, OWNER_B } from "./helpers/owners";
import { describe, expect, it, vi } from "vitest";
import { GET as getBell } from "../app/api/retro/bell/route";
import { GET as getOverlay } from "../app/api/retro/overlay/route";
import { GET as getPending } from "../app/api/retro/pending/route";
import { applyChanges } from "../db/changes";
import { createCharacter } from "../db/characters";
import { connectDatabase } from "../db/client";
import { createEntry, editEntry, getEntryHistory } from "../db/entries";
import { buildExport } from "../db/export";
import { listPlansNeedingRetro } from "../db/improvement";
import { editPlan, ensurePeriodPlan } from "../db/plans";
import { completeTodo, listRuns, uncompleteTodo } from "../db/runs";
import { getTodo, listTodos } from "../db/todos";
import { getLatestClosedWeekRetro, getPendingWeekRetro, getWeeklyRetro, getWeekRetroImprovement } from "../db/weekly-retro";
import { todaySeoul } from "../lib/time";
import { decisionRows, matchesRetroDrill } from "../lib/ui/retro";
import type { Change } from "../lib/changes";
import { useTestDatabase } from "./helpers/db";

vi.mock("../app/auth/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../app/auth/server")>()),
  requireOwner: vi.fn(),
}));
vi.mock("../db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../db/client")>()),
  connectDatabase: vi.fn(),
}));

const now = new Date("2026-12-02T13:30:00.000Z");
const reset = new Date("2026-12-02T15:00:00.000Z");
const runDate = todaySeoul(now);
const success = { results: [{ index: 0, ok: true }] };
const apiOrigin = "https://diary.example";

async function routeBody(response: Promise<Response>, status = 200) {
  const result = await response;
  expect(result.status).toBe(status);
  return result.json();
}

const loadRetroBell = () => routeBody(getBell(new Request(apiOrigin + "/api/retro/bell")));
const loadRetroOverlay = (id?: string) =>
  routeBody(getOverlay(new Request(apiOrigin + "/api/retro/overlay" + (id ? "?planId=" + id : ""))));

describe("weekly retro", () => {
  const sql = useTestDatabase();

  async function setup() {
    const owner = await createCharacter(sql, OWNER_A, "Hero");
    const add = (title: string, target_count = 1) => createEntry(sql, OWNER_A, {
      title, period_kind: "weekly", clear_minutes: 10, reward_meso: 125,
      party_size: 1, character_id: owner.id, tags: ["boss"], target_count,
    }, now);
    const caught = await add("Caught");
    const missed = await add("Missed");
    const noted = await add("Noted");
    const week = await ensurePeriodPlan(sql, OWNER_A, "weekly", now);
    const todos = await listTodos(sql, OWNER_A, { planRootId: week.root_id }, now);
    const todo = (entryId: string) => todos.find((t) => t.entry_id === entryId)!;
    return { owner, week, caught, missed, noted, caughtTodo: todo(caught.id), missedTodo: todo(missed.id), notedTodo: todo(noted.id), add };
  }

  it("reads during the week and prompts from the exact Seoul reset; only an ended read stores missed reasons", async () => {
    const { week, caught, caughtTodo, missedTodo, notedTodo } = await setup();
    await completeTodo(sql, OWNER_A, caughtTodo.id, now, { actual_minutes: 12 });
    await applyChanges(sql, OWNER_A, [{ op: "todo.miss", todoId: notedTodo.id, reason: "직접 기록" }], now);

    const justBefore = new Date(reset.getTime() - 1);
    await expect(getLatestClosedWeekRetro(sql, OWNER_A, justBefore)).resolves.toBeNull();
    await expect(getPendingWeekRetro(sql, OWNER_A, justBefore)).resolves.toBeNull();
    const retro = await getWeeklyRetro(sql, OWNER_A, week.root_id, justBefore);
    expect(retro).toMatchObject({
      plan_count: 3, done_count: 1, late_count: 0, blocked_count: 2,
      expected_minutes: 30, actual_minutes: 12, diff_minutes: -18, decision: null,
      rows: expect.arrayContaining([
        expect.objectContaining({
          todoId: caughtTodo.id, entryId: caught.root_id, characterName: "Hero", expectedMinutes: 10,
          actualMinutes: 12, diffMinutes: 2, status: "late", suggestedMinutes: 12, runReasons: ["지연 +2분"],
        }),
        expect.objectContaining({ todoId: missedTodo.id, status: "undone", missReason: null, suggestedMinutes: null }),
      ]),
    });
    await expect(getLatestClosedWeekRetro(sql, OWNER_A, reset)).resolves.toEqual({ planId: week.root_id, undecided: true });
    const pending = await getPendingWeekRetro(sql, OWNER_A, reset);
    expect(pending).toMatchObject({ plan: { root_id: week.root_id }, late_count: 2, blocked_count: 3 });
    const missedRow = () => sql`SELECT miss_reason, xmin::text FROM todo WHERE id = ${missedTodo.id}`;
    const saved = await missedRow();
    expect(saved).toEqual([expect.objectContaining({ miss_reason: "미완료" })]);
    await getWeeklyRetro(sql, OWNER_A, week.root_id, reset);
    expect(await missedRow()).toEqual(saved);
    expect((await getTodo(sql, OWNER_A, notedTodo.id))?.miss_reason).toBe("직접 기록");
    const blocked = await listTodos(sql, OWNER_A, { planRootId: week.root_id, scope: pending!.drill.blocked }, reset);
    expect(blocked.map(({ id }) => id).sort()).toEqual([caughtTodo.id, missedTodo.id, notedTodo.id].sort());
  });

  it("records time-derived delay, recomputes it when minutes change, and preserves manual reasons", async () => {
    const { caughtTodo } = await setup();
    const timer: Change = {
      op: "run.times", todoId: caughtTodo.id, runDate,
      startedAt: "2026-12-02T13:14:30.000Z", endedAt: now.toISOString(),
    };
    await expect(applyChanges(sql, OWNER_A, [{ op: "todo.done", todoId: caughtTodo.id, runDate, done: true }], now)).resolves.toEqual(success);
    await expect(applyChanges(sql, OWNER_A, [timer], now)).resolves.toEqual(success);
    const run = async () => (await listRuns(sql, OWNER_A, caughtTodo.id))[0];
    expect(await run()).toMatchObject({ actual_minutes: 16, miss_reason: "지연 +6분" });

    const minutes = (value: number | null) => applyChanges(sql, OWNER_A, [
      { op: "todo.minutes", todoId: caughtTodo.id, runDate, minutes: value },
    ], now);
    await expect(minutes(11)).resolves.toEqual(success);
    expect((await run()).miss_reason).toBe("지연 +1분");
    await expect(minutes(10)).resolves.toEqual(success);
    expect((await run()).miss_reason).toBeNull();
    await applyChanges(sql, OWNER_A, [{ op: "todo.miss", todoId: caughtTodo.id, reason: "기존 메모" }], now);
    await expect(minutes(14)).resolves.toEqual(success);
    expect((await getTodo(sql, OWNER_A, caughtTodo.id))?.miss_reason).toBe("기존 메모");
    await sql`UPDATE run_record SET miss_reason = '수동 기록' WHERE todo_id = ${caughtTodo.id}`;
    await expect(minutes(null)).resolves.toEqual(success);
    expect(await run()).toMatchObject({ actual_minutes: null, miss_reason: "수동 기록" });
  });

  it("sums timed records for the snapshot comparison and uses rounded minutes per clear for suggestions", async () => {
    const { week, add, caught, caughtTodo } = await setup();
    const multi = await add("Multi", 2);
    const flat = await add("On time");
    const missing = await add("No timer");
    const unestimated = await add("No estimate");
    const todos = await listTodos(sql, OWNER_A, { planRootId: week.root_id }, now);
    const todoId = (entryId: string) => todos.find((t) => t.entry_id === entryId)!.id;
    await completeTodo(sql, OWNER_A, todoId(multi.id), new Date("2026-12-01T06:00:00Z"), { actual_minutes: 7 });
    await completeTodo(sql, OWNER_A, todoId(multi.id), now, { actual_minutes: 8 });
    await completeTodo(sql, OWNER_A, todoId(flat.id), now, { actual_minutes: 10 });
    await completeTodo(sql, OWNER_A, todoId(missing.id), now);
    await sql`UPDATE todo SET expected_minutes = NULL WHERE id = ${todoId(unestimated.id)}`;
    await completeTodo(sql, OWNER_A, todoId(unestimated.id), now, { actual_minutes: 6 });
    await completeTodo(sql, OWNER_A, caughtTodo.id, now, { actual_minutes: 15 });

    const retro = await getWeeklyRetro(sql, OWNER_A, week.root_id, now);
    expect(retro?.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ entryId: multi.id, expectedMinutes: 20, actualMinutes: 15, diffMinutes: -5, suggestedMinutes: 8, status: "early" }),
      expect.objectContaining({ entryId: flat.id, diffMinutes: 0, status: "on-time" }),
      expect.objectContaining({ entryId: missing.id, actualMinutes: null, diffMinutes: null, status: "untimed" }),
      expect.objectContaining({ entryId: unestimated.id, actualMinutes: 6, diffMinutes: null, status: "untimed" }),
    ]));
    expect(retro?.chips.time).toBe(0);
    expect(retro?.allRows.filter((row) => matchesRetroDrill(row, "time") && row.done).map((row) => row.entryId).sort())
      .toEqual([caught.id, multi.id].sort());
    const month = await ensurePeriodPlan(sql, OWNER_A, "monthly", now);
    await expect(getWeeklyRetro(sql, OWNER_A, month.root_id, now)).resolves.toBeNull();
  });

  it("validates the entire decision, versions once and carries it into the next plan", async () => {
    const { week, caught, missed, caughtTodo } = await setup();
    await completeTodo(sql, OWNER_A, caughtTodo.id, now, { actual_minutes: 12 });
    const next = await ensurePeriodPlan(sql, OWNER_A, "weekly", reset);
    const op: Change = { op: "retro.decide", planId: week.root_id, changes: [{ entryId: caught.id, entryVersionId: caught.id, minutes: 12 }] };
    expect((await applyChanges(sql, OWNER_A, [op], now)).results).toEqual([
      { index: 0, ok: false, message: "종료된 주간 계획을 확인하세요." },
    ]);
    const invalid = { ...op, changes: [...op.changes, { entryId: missed.id, entryVersionId: missed.id, minutes: 7 }] };
    expect((await applyChanges(sql, OWNER_A, [invalid], reset)).results).toEqual([
      { index: 0, ok: false, message: "이번 회고에서 시간을 바꿀 수 있는 보스를 확인하세요." },
    ]);
    expect(await getEntryHistory(sql, OWNER_A, caught.id)).toHaveLength(1);
    await expect(getPendingWeekRetro(sql, OWNER_A, reset)).resolves.not.toBeNull();

    const invalidate = vi.fn();
    await expect(applyChanges(sql, OWNER_A, [op], reset, invalidate)).resolves.toEqual(success);
    await expect(applyChanges(sql, OWNER_A, [op], reset, invalidate)).resolves.toEqual(success);
    expect(invalidate).toHaveBeenCalledTimes(1);
    const versions = await getEntryHistory(sql, OWNER_A, caught.id);
    expect(versions).toEqual([
      expect.objectContaining({ use_yn: "N", clear_minutes: 10 }),
      expect.objectContaining({ use_yn: "Y", clear_minutes: 12, root_id: caught.id, reward_meso: caught.reward_meso }),
    ]);
    expect(await getTodo(sql, OWNER_A, caughtTodo.id)).toMatchObject({ expected_minutes: 10, entry_version_id: caught.id });
    expect(await listTodos(sql, OWNER_A, { planRootId: next.root_id }, reset)).toEqual(expect.arrayContaining([
      expect.objectContaining({ entry_id: caught.id, expected_minutes: 12, entry_version_id: versions[1].id }),
    ]));
    const decision = {
      decidedAt: reset.toISOString(), changes: [{ entryId: caught.id, title: caught.title, previousMinutes: 10, minutes: 12 }],
    };
    await expect(getWeekRetroImprovement(sql, OWNER_A, next.root_id)).resolves.toEqual(decision);
    await expect(getPendingWeekRetro(sql, OWNER_A, reset)).resolves.toBeNull();
    expect((await listPlansNeedingRetro(sql, OWNER_A, reset)).map((r) => r.plan.root_id)).not.toContain(week.root_id);

    await expect(editPlan(sql, OWNER_A, week.root_id, week.id, {
      title: "Renamed", priority: week.priority, success_criteria: week.success_criteria, expected_minutes: week.expected_minutes,
    })).resolves.toHaveProperty("id");
    await expect(getWeeklyRetro(sql, OWNER_A, week.root_id, reset)).resolves.toMatchObject({ decision });
    await expect(getPendingWeekRetro(sql, OWNER_A, reset)).resolves.toBeNull();
    const snapshot = await buildExport(sql, OWNER_A, reset);
    expect(snapshot.tables.plan.find(({ id }) => id === week.root_id)?.retro_decision).toEqual(decision);
    expect(snapshot.tables.run_record[0]).toMatchObject({ miss_reason: "지연 +2분", miss_reason_auto: true });
  });

  it("chooses the newest finished week with differences, even for a retired registration", async () => {
    const { week, caught, caughtTodo } = await setup();
    await completeTodo(sql, OWNER_A, caughtTodo.id, now, { actual_minutes: 12 });
    const nextWeek = await ensurePeriodPlan(sql, OWNER_A, "weekly", reset);
    const nextTodos = await listTodos(sql, OWNER_A, { planRootId: nextWeek.root_id }, reset);
    const nextCaught = nextTodos.find((todo) => todo.entry_id === caught.id)!;
    const nextReset = new Date(nextWeek.ends_at);
    expect((await getPendingWeekRetro(sql, OWNER_A, nextReset))?.plan.root_id).toBe(week.root_id);
    await expect(getLatestClosedWeekRetro(sql, OWNER_A, nextReset)).resolves.toEqual({ planId: nextWeek.root_id, undecided: true });
    await completeTodo(sql, OWNER_A, nextCaught.id, reset, { actual_minutes: 9 });
    await sql`UPDATE entry SET use_yn = 'N' WHERE id = ${caught.id}`;
    const pending = await getPendingWeekRetro(sql, OWNER_A, nextReset);
    expect(pending?.plan.root_id).toBe(nextWeek.root_id);
    expect(pending?.rows.find((row) => row.entryId === caught.id))
      .toMatchObject({ diffMinutes: -1, canUpdateRegistration: false });
    await expect(applyChanges(sql, OWNER_A, [{ op: "retro.decide", planId: nextWeek.root_id, changes: [] }], nextReset)).resolves.toEqual(success);
    await expect(getLatestClosedWeekRetro(sql, OWNER_A, nextReset)).resolves.toEqual({ planId: nextWeek.root_id, undecided: false });
    expect((await getPendingWeekRetro(sql, OWNER_A, nextReset))?.plan.root_id).toBe(week.root_id);
  });

  it("keeps the historical comparison when the registration now points at a different boss", async () => {
    const { week, caught, caughtTodo } = await setup();
    await completeTodo(sql, OWNER_A, caughtTodo.id, now, { actual_minutes: 12 });
    await expect(editEntry(sql, OWNER_A, caught.id, caught.id, { ...caught, title: "Hard Caught" }, reset))
      .resolves.toHaveProperty("id");
    const pending = await getPendingWeekRetro(sql, OWNER_A, reset);
    expect(pending?.rows.find((row) => row.entryId === caught.id))
      .toMatchObject({ diffMinutes: 2, title: "Caught", canUpdateRegistration: false });
    const result = await applyChanges(sql, OWNER_A, [
      { op: "retro.decide", planId: week.root_id, changes: [{ entryId: caught.id, entryVersionId: caught.id, minutes: 12 }] },
    ], reset);
    expect(result.results[0].ok).toBe(false);
    expect(await getEntryHistory(sql, OWNER_A, caught.id)).toHaveLength(2);
  });

  it("records an empty decision once and leaves every registration version intact", async () => {
    const { week, caught, caughtTodo } = await setup();
    await completeTodo(sql, OWNER_A, caughtTodo.id, now, { actual_minutes: 8 });
    const op: Change = { op: "retro.decide", planId: week.root_id, changes: [] };
    const invalidate = vi.fn();
    await expect(applyChanges(sql, OWNER_A, [op], reset, invalidate)).resolves.toEqual(success);
    await expect(applyChanges(sql, OWNER_A, [op], reset, invalidate)).resolves.toEqual(success);
    expect(invalidate).toHaveBeenCalledTimes(1);
    await expect(getWeeklyRetro(sql, OWNER_A, week.root_id, reset)).resolves.toMatchObject({
      decision: { decidedAt: reset.toISOString(), changes: [] },
    });
    await expect(getPendingWeekRetro(sql, OWNER_A, reset)).resolves.toBeNull();
    expect(await getEntryHistory(sql, OWNER_A, caught.id)).toEqual([caught]);
  });

  it("looks up the latest week again after reset and allows both closed weeks to be skipped without suggestions", async () => {
    const { week } = await setup();
    const next = await ensurePeriodPlan(sql, OWNER_A, "weekly", reset);
    const nextReset = new Date(next.ends_at);
    const skip = (planId: string) => applyChanges(sql, OWNER_A, [{ op: "retro.decide", planId, changes: [] }], nextReset);
    vi.mocked(requireOwner).mockResolvedValue(OWNER_A);
    vi.mocked(connectDatabase).mockReturnValue(sql);
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(reset);
      await expect(loadRetroBell()).resolves.toEqual({ ok: true, bell: { planId: week.root_id, undecided: true } });
      await expect(loadRetroOverlay()).resolves.toMatchObject({
        ok: true, retro: { plan: { root_id: week.root_id }, canDecide: true, decisionRows: [] },
      });
      await expect(loadRetroOverlay(next.root_id)).resolves.toMatchObject({
        ok: true, retro: { canDecide: false, decisionRows: [] },
      });

      vi.setSystemTime(nextReset);
      await expect(loadRetroOverlay()).resolves.toMatchObject({
        ok: true, retro: { plan: { root_id: next.root_id }, canDecide: true, decisionRows: [], neighbors: { prev: week.root_id } },
      });
      await expect(loadRetroOverlay(week.root_id)).resolves.toMatchObject({
        ok: true, retro: { plan: { root_id: week.root_id }, canDecide: true, decisionRows: [] },
      });
      await expect(skip(week.root_id)).resolves.toEqual(success);
      await expect(loadRetroBell()).resolves.toEqual({ ok: true, bell: { planId: next.root_id, undecided: true } });
      await expect(skip(next.root_id)).resolves.toEqual(success);
      await expect(loadRetroOverlay()).resolves.toMatchObject({
        ok: true, retro: { plan: { root_id: next.root_id }, canDecide: false, decision: { changes: [] } },
      });
      await expect(loadRetroBell()).resolves.toEqual({ ok: true, bell: { planId: next.root_id, undecided: false } });
    } finally {
      vi.useRealTimers();
      vi.mocked(connectDatabase).mockReset();
    }
  });

  it("limits pending and overlay routes to the session owner's plans and hides foreign plan ids", async () => {
    const { owner, week, caughtTodo } = await setup();
    await completeTodo(sql, OWNER_A, caughtTodo.id, now, { actual_minutes: 12 });
    const otherCharacter = await createCharacter(sql, OWNER_B, "Other hero");
    await createEntry(sql, OWNER_B, {
      title: "Other boss", period_kind: "weekly", clear_minutes: 10, reward_meso: 0,
      party_size: 1, character_id: otherCharacter.id, tags: ["boss"],
    }, now);
    const other = await ensurePeriodPlan(sql, OWNER_B, "weekly", now);
    const [otherTodo] = await listTodos(sql, OWNER_B, { planRootId: other.root_id }, now);
    await completeTodo(sql, OWNER_B, otherTodo.id, now, { actual_minutes: 15 });

    vi.mocked(connectDatabase).mockReturnValue(sql);
    vi.mocked(requireOwner).mockResolvedValue(OWNER_A);
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(reset);
      const headers = { owner_id: OWNER_B };
      const pending = () => routeBody(getPending(new Request(apiOrigin + "/api/retro/pending?ownerId=" + OWNER_B, { headers })));
      await expect(pending()).resolves.toMatchObject({ retro: { planId: week.root_id, rows: [{ todoId: caughtTodo.id }] } });
      await expect(loadRetroBell()).resolves.toEqual({ ok: true, bell: { planId: week.root_id, undecided: true } });
      await expect(loadRetroOverlay()).resolves.toMatchObject({
        retro: {
          plan: { id: week.id }, neighbors: { prev: null, next: null },
          groups: [{ characterId: owner.id }], decisionRows: [{ todoId: caughtTodo.id }],
        },
      });
      const read = (id: string) => getOverlay(new Request(apiOrigin + "/api/retro/overlay?planId=" + id + "&owner=" + OWNER_B, { headers }));
      const foreign = await read(other.root_id);
      const missing = await read("9223372036854775807");
      expect(foreign.status).toBe(404);
      expect(missing.status).toBe(404);
      expect(await foreign.text()).toBe(await missing.text());

      vi.mocked(requireOwner).mockResolvedValue(OWNER_B);
      await expect(pending()).resolves.toMatchObject({ retro: { planId: other.root_id, rows: [{ todoId: otherTodo.id }] } });
      await expect(routeBody(read(other.root_id))).resolves.toMatchObject({ retro: { groups: [{ characterId: otherCharacter.id }] } });
    } finally {
      vi.useRealTimers();
      vi.mocked(connectDatabase).mockReset();
    }
  }, 30_000);

  it("compares completed weekly and monthly rows, including a monthly counter finished across weeks", async () => {
    const owner = await createCharacter(sql, OWNER_A, "Hero");
    const add = (title: string, period_kind: "weekly" | "monthly", target_count: number, tags: string[]) =>
      createEntry(sql, OWNER_A, {
        title, period_kind, target_count, tags, clear_minutes: 10, reward_meso: 0,
        party_size: 1, character_id: owner.id,
      });
    const fight = await add("Weekly boss", "weekly", 1, ["boss"]);
    const hunting = await add("사냥", "weekly", 7, ["mission"]);
    const monthlyDone = await add("Monthly boss", "monthly", 1, ["boss"]);
    const monthlyPartial = await add("Monthly counter", "monthly", 7, ["mission"]);
    const missingTime = await add("Missing one monthly run time", "monthly", 2, ["mission"]);
    const dec10 = new Date("2026-12-10T00:00:00+09:00");
    const dec17 = new Date("2026-12-17T00:00:00+09:00");
    const week = await ensurePeriodPlan(sql, OWNER_A, "weekly", dec10);
    const month = await ensurePeriodPlan(sql, OWNER_A, "monthly", dec10);
    const todos = await listTodos(sql, OWNER_A, {}, dec10);
    const todo = (entryId: string) => todos.find((row) => row.entry_id === entryId)!;
    const dec9 = new Date("2026-12-09T23:59:59+09:00");
    const counterId = todo(monthlyPartial.id).id;
    await completeTodo(sql, OWNER_A, todo(fight.id).id, dec10, { actual_minutes: 11 });
    await completeTodo(sql, OWNER_A, todo(hunting.id).id, dec10, { units: 3, actual_minutes: 24 });
    await completeTodo(sql, OWNER_A, todo(monthlyDone.id).id, dec10, { actual_minutes: 120 });
    await completeTodo(sql, OWNER_A, counterId, dec9, { units: 2, actual_minutes: 16 });
    await completeTodo(sql, OWNER_A, counterId, dec10, { units: 1, actual_minutes: 8 });
    await completeTodo(sql, OWNER_A, counterId, dec17, { units: 4, actual_minutes: 34 });
    await completeTodo(sql, OWNER_A, todo(missingTime.id).id, dec9);
    await completeTodo(sql, OWNER_A, todo(missingTime.id).id, dec10, { actual_minutes: 19 });
    await sql`
      INSERT INTO run_record (owner_id, todo_id, run_date, actual_minutes, done, use_yn) VALUES
        (${OWNER_A}, ${counterId}, '2026-11-30', 99, true, 'Y'),
        (${OWNER_A}, ${counterId}, '2026-12-11', 99, false, 'Y'),
        (${OWNER_A}, ${counterId}, '2026-12-12', 99, true, 'N')
    `;

    const retro = await getWeeklyRetro(sql, OWNER_A, week.root_id, dec17);
    expect(retro?.chips).toEqual({ all: 5, done: 3, late: 1, blocked: 1, time: 111 });
    expect(retro?.allRows).toHaveLength(5);
    expect(retro?.rows.map((row) => row.entryId)).toEqual([fight.id]);
    expect(retro?.allRows).toEqual(expect.arrayContaining([
      expect.objectContaining({
        entryId: hunting.id, periodKind: "weekly", unitsDone: 3, unitsTarget: 7,
        status: "undone", blocked: true, actualMinutes: 24, diffMinutes: null,
      }),
      expect.objectContaining({
        entryId: monthlyDone.id, periodKind: "monthly", characterId: owner.id, unitsDone: 1, unitsTarget: 1,
        status: "late", done: true, late: false, blocked: false, expectedMinutes: 10, actualMinutes: 120, diffMinutes: 110,
        canUpdateRegistration: false,
      }),
      expect.objectContaining({
        entryId: monthlyPartial.id, periodKind: "monthly", unitsDone: 3, unitsTarget: 7,
        status: "undone", done: false, blocked: false, expectedMinutes: 70, actualMinutes: 24, diffMinutes: null,
      }),
      expect.objectContaining({ entryId: missingTime.id, done: true, status: "untimed", actualMinutes: 19, diffMinutes: null }),
    ]));
    const following = await ensurePeriodPlan(sql, OWNER_A, "weekly", dec17);
    const finished = await getWeeklyRetro(sql, OWNER_A, following.root_id, new Date(following.ends_at));
    expect(finished?.chips.time).toBe(-12);
    expect(finished?.allRows.filter((row) => row.periodKind === "monthly")).toEqual([
      expect.objectContaining({
        entryId: monthlyPartial.id, unitsDone: 7, done: true, status: "early",
        expectedMinutes: 70, actualMinutes: 58, diffMinutes: -12,
      }),
    ]);
    await expect(getWeeklyRetro(sql, OWNER_A, month.root_id, dec17)).resolves.toBeNull();
  });

  it("ignores undone checks in the next month while reporting misses from the month that ended", async () => {
    const owner = await createCharacter(sql, OWNER_A, "Hero");
    const add = (title: string, target_count = 1) => createEntry(sql, OWNER_A, {
      title, period_kind: "monthly", target_count, tags: ["boss"], clear_minutes: 10,
      reward_meso: 0, party_size: 1, character_id: owner.id,
    });
    const nov30 = new Date("2026-11-30T12:00:00+09:00");
    const dec1 = new Date("2026-12-01T12:00:00+09:00");
    const missed = await add("November miss");
    const november = await ensurePeriodPlan(sql, OWNER_A, "monthly", nov30);
    const week = await ensurePeriodPlan(sql, OWNER_A, "weekly", nov30);
    const undone = await add("검은 마법사");
    const done = await add("December clear");
    const partial = await add("December counter", 3);
    const december = await ensurePeriodPlan(sql, OWNER_A, "monthly", dec1);
    const novemberTodos = await listTodos(sql, OWNER_A, { planRootId: november.root_id }, nov30);
    expect(novemberTodos.map((todo) => todo.entry_id)).toEqual([missed.id]);
    const decemberTodos = await listTodos(sql, OWNER_A, { planRootId: december.root_id }, dec1);
    const todoId = (entryId: string) => decemberTodos.find((todo) => todo.entry_id === entryId)!.id;
    await completeTodo(sql, OWNER_A, todoId(undone.id), dec1);
    await uncompleteTodo(sql, OWNER_A, todoId(undone.id), todaySeoul(dec1));
    await completeTodo(sql, OWNER_A, todoId(done.id), dec1, { actual_minutes: 10 });
    await completeTodo(sql, OWNER_A, todoId(partial.id), dec1, { units: 2 });
    await sql`
      INSERT INTO run_record (owner_id, todo_id, run_date, actual_minutes) VALUES (${OWNER_A}, ${novemberTodos[0].id}, '2026-12-01', 99)
    `;

    const retro = await getWeeklyRetro(sql, OWNER_A, week.root_id, reset);
    expect(retro?.allRows).toHaveLength(3);
    expect(retro?.allRows).toEqual(expect.arrayContaining([
      expect.objectContaining({
        todoId: novemberTodos[0].id, periodKind: "monthly", unitsDone: 0, unitsTarget: 1, done: false, blocked: true,
      }),
      expect.objectContaining({
        todoId: todoId(done.id), unitsDone: 1, unitsTarget: 1, done: true, blocked: false, status: "on-time", diffMinutes: 0,
      }),
      expect.objectContaining({ todoId: todoId(partial.id), unitsDone: 2, unitsTarget: 3, done: false, blocked: false }),
    ]));
    expect(retro?.allRows.some((row) => row.todoId === todoId(undone.id))).toBe(false);
    expect(retro?.chips).toEqual({ all: 3, done: 1, late: 0, blocked: 1, time: 0 });
  });

  it.each([
    ["last day of the week", "2027-06-30"],
    ["first day of the week", "2026-12-31"],
  ])("reports monthly misses only when the month ends on the %s", async (_boundary, lastDay) => {
    const owner = await createCharacter(sql, OWNER_A, "Hero");
    const add = (title: string, target_count = 1) => createEntry(sql, OWNER_A, {
      title, period_kind: "monthly", target_count, tags: ["boss"], clear_minutes: 10,
      reward_meso: 0, party_size: 1, character_id: owner.id,
    });
    const missed = await add("Missed");
    const partial = await add("Partial", 3);
    const alreadyDone = await add("Earlier clear");
    const last = new Date(`${lastDay}T00:00:00+09:00`);
    const before = new Date(last.getTime() - 7 * 86_400_000);
    const after = new Date(last.getTime() + 7 * 86_400_000);
    const month = await ensurePeriodPlan(sql, OWNER_A, "monthly", last);
    const previous = await ensurePeriodPlan(sql, OWNER_A, "weekly", before);
    const week = await ensurePeriodPlan(sql, OWNER_A, "weekly", last);
    const following = await ensurePeriodPlan(sql, OWNER_A, "weekly", after);
    await ensurePeriodPlan(sql, OWNER_A, "monthly", after);
    const todos = await listTodos(sql, OWNER_A, { planRootId: month.root_id }, before);
    const todo = (entryId: string) => todos.find((row) => row.entry_id === entryId)!;
    await completeTodo(sql, OWNER_A, todo(alreadyDone.id).id, before);
    await completeTodo(sql, OWNER_A, todo(partial.id).id, before, { units: 1 });
    await completeTodo(sql, OWNER_A, todo(partial.id).id, last, { units: 1 });

    const beforeClose = await getWeeklyRetro(sql, OWNER_A, week.root_id, new Date(new Date(month.ends_at).getTime() - 1));
    expect(beforeClose?.allRows.map(({ entryId, blocked }) => ({ entryId, blocked }))).toEqual([
      { entryId: partial.id, blocked: false },
    ]);

    const priorRetro = await getWeeklyRetro(sql, OWNER_A, previous.root_id, after);
    expect(priorRetro?.chips).toEqual({ all: 2, done: 1, late: 0, blocked: 0, time: 0 });
    const retro = await getWeeklyRetro(sql, OWNER_A, week.root_id, after);
    expect(retro?.chips).toEqual({ all: 2, done: 0, late: 0, blocked: 2, time: 0 });
    expect(retro?.allRows).toEqual([
      expect.objectContaining({ entryId: missed.id, periodKind: "monthly", unitsDone: 0, unitsTarget: 1, blocked: true, status: "undone" }),
      expect.objectContaining({ entryId: partial.id, periodKind: "monthly", unitsDone: 2, unitsTarget: 3, blocked: true, status: "undone" }),
    ]);
    expect((await getWeeklyRetro(sql, OWNER_A, following.root_id, after))?.allRows).toEqual([]);
  });

  it("provides exact duration on decision rows only for a single timestamped one-unit run", async () => {
    const { week, caught, missed, noted, caughtTodo, missedTodo, notedTodo, add } = await setup();
    const multi = await add("Multi", 2);
    const multiTodo = (await listTodos(sql, OWNER_A, { planRootId: week.root_id }, now)).find((todo) => todo.entry_id === multi.id)!;
    const started_at = new Date("2026-12-02T20:00:00+09:00");
    const ended_at = new Date("2026-12-02T20:17:18.700+09:00");
    await completeTodo(sql, OWNER_A, caughtTodo.id, now, { actual_minutes: 17, started_at, ended_at });
    await completeTodo(sql, OWNER_A, notedTodo.id, now, { actual_minutes: 12 });
    await completeTodo(sql, OWNER_A, multiTodo.id, now, { units: 2, actual_minutes: 17, started_at, ended_at });
    await completeTodo(sql, OWNER_A, missedTodo.id, now, { actual_minutes: 17, started_at, ended_at });
    // Legacy one-unit history can have more than one clear on different days.
    await sql`
      INSERT INTO run_record (owner_id, todo_id, run_date, actual_minutes, started_at, ended_at)
      VALUES (${OWNER_A}, ${missedTodo.id}, '2026-12-01', 5, '2026-12-01T12:00:00+09:00', '2026-12-01T12:05:00+09:00')
    `;

    const retro = await getWeeklyRetro(sql, OWNER_A, week.root_id, reset);
    const candidates = decisionRows(retro?.rows ?? []);
    expect(Object.fromEntries(candidates.map(({ entryId, exactMs }) => [entryId, exactMs]))).toEqual({
      [caught.id]: 1_038_700,
      [noted.id]: null,
      [multi.id]: null,
      [missed.id]: null,
    });
  });

  it("offers a one-minute change per unit but excludes a difference that rounds to zero", async () => {
    const { week, caught, caughtTodo, add } = await setup();
    const multi = await add("Multi", 2);
    const todos = await listTodos(sql, OWNER_A, { planRootId: week.root_id }, now);
    const multiTodo = todos.find((todo) => todo.entry_id === multi.id)!;
    await completeTodo(sql, OWNER_A, caughtTodo.id, now, { actual_minutes: 9 });
    await completeTodo(sql, OWNER_A, multiTodo.id, now, { units: 2, actual_minutes: 19 });
    const retro = await getWeeklyRetro(sql, OWNER_A, week.root_id, reset);
    expect(retro?.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ entryId: caught.id, registrationDiffMinutes: -1, actualMinutesPerUnit: 9, canUpdateRegistration: true }),
      expect.objectContaining({ entryId: multi.id, registrationDiffMinutes: 0, actualMinutesPerUnit: 10, diffMinutes: -1, canUpdateRegistration: false }),
    ]));
    const decide = (entryId: string) => applyChanges(sql, OWNER_A, [
      { op: "retro.decide", planId: week.root_id, changes: [{ entryId, entryVersionId: entryId, minutes: 9 }] },
    ], reset);
    expect((await decide(multi.id)).results[0].ok).toBe(false);
    await expect(decide(caught.id)).resolves.toEqual(success);
  });

  it("uses the current registration for adjustment eligibility and preserves the historical result", async () => {
    const { week, caught, caughtTodo } = await setup();
    await completeTodo(sql, OWNER_A, caughtTodo.id, now, { actual_minutes: 11 });
    const edited = await editEntry(sql, OWNER_A, caught.id, caught.id, { ...caught, clear_minutes: 11 }, reset);
    if (!("id" in edited)) throw new Error("Expected a new registration version.");

    const retro = await getWeeklyRetro(sql, OWNER_A, week.root_id, reset);
    expect(retro?.rows.find((row) => row.entryId === caught.id)).toMatchObject({
      expectedMinutes: 10, diffMinutes: 1, status: "late",
      registeredMinutes: 11, actualMinutesPerUnit: 11, registrationDiffMinutes: 0, canUpdateRegistration: false,
    });
    await expect(getPendingWeekRetro(sql, OWNER_A, reset)).resolves.toBeNull();
    const result = await applyChanges(sql, OWNER_A, [
      { op: "retro.decide", planId: week.root_id, changes: [{ entryId: caught.id, entryVersionId: edited.id, minutes: 11 }] },
    ], reset);
    expect(result.results[0].ok).toBe(false);
  });

  it("rejects the full decision after a registration changes and accepts a reopened decision only once", async () => {
    const { week, caught, caughtTodo, noted, notedTodo } = await setup();
    await completeTodo(sql, OWNER_A, caughtTodo.id, now, { actual_minutes: 12 });
    await completeTodo(sql, OWNER_A, notedTodo.id, now, { actual_minutes: 14 });
    const loadCandidates = async () => decisionRows((await getWeeklyRetro(sql, OWNER_A, week.root_id, reset))!.rows);
    const versionOf = (rows: Awaited<ReturnType<typeof loadCandidates>>, entryId: string) =>
      rows.find((row) => row.entryId === entryId)!.entryVersionId;
    const before = await loadCandidates();
    expect(versionOf(before, caught.id)).toBe(caught.id);

    const edited = await editEntry(sql, OWNER_A, caught.id, caught.id, { ...caught, clear_minutes: 8 }, reset);
    if (!("id" in edited)) throw new Error("Expected a new registration version.");
    const stale: Change = { op: "retro.decide", planId: week.root_id, changes: [
      { entryId: caught.id, entryVersionId: versionOf(before, caught.id), minutes: 12 },
      { entryId: noted.id, entryVersionId: versionOf(before, noted.id), minutes: 14 },
    ] };
    expect((await applyChanges(sql, OWNER_A, [stale], reset)).results).toEqual([
      { index: 0, ok: false, message: "보스 등록이 바뀌었습니다. 회고를 닫았다가 다시 열어 주세요." },
    ]);
    expect(await getWeeklyRetro(sql, OWNER_A, week.root_id, reset)).toMatchObject({ decision: null });
    expect(await getEntryHistory(sql, OWNER_A, caught.id)).toEqual([
      expect.objectContaining({ id: caught.id, use_yn: "N" }),
      expect.objectContaining({ id: edited.id, use_yn: "Y", clear_minutes: 8 }),
    ]);
    expect(await getEntryHistory(sql, OWNER_A, noted.id)).toEqual([noted]);

    const reopened = await loadCandidates();
    expect(versionOf(reopened, caught.id)).toBe(edited.id);
    const fresh: Change = { ...stale, changes: [
      { entryId: caught.id, entryVersionId: versionOf(reopened, caught.id), minutes: 12 },
      { entryId: noted.id, entryVersionId: versionOf(reopened, noted.id), minutes: 10 },
    ] };
    const invalidate = vi.fn();
    await expect(applyChanges(sql, OWNER_A, [fresh], reset, invalidate)).resolves.toEqual(success);
    await expect(applyChanges(sql, OWNER_A, [fresh], reset, invalidate)).resolves.toEqual(success);
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(await getEntryHistory(sql, OWNER_A, caught.id)).toHaveLength(3);
    expect(await getEntryHistory(sql, OWNER_A, noted.id)).toEqual([noted]);
  });

  it("lets exactly one of two competing decisions create a version", async () => {
    const { week, caught, caughtTodo } = await setup();
    await completeTodo(sql, OWNER_A, caughtTodo.id, now, { actual_minutes: 13 });
    const invalidate = vi.fn();
    const results = await Promise.all([12, 13].map((minutes) => applyChanges(sql, OWNER_A, [
      { op: "retro.decide", planId: week.root_id, changes: [{ entryId: caught.id, entryVersionId: caught.id, minutes }] },
    ], reset, invalidate)));
    expect(results).toEqual([success, success]);
    expect(invalidate).toHaveBeenCalledTimes(1);
    const versions = await getEntryHistory(sql, OWNER_A, caught.id);
    expect(versions).toHaveLength(2);
    const retro = await getWeeklyRetro(sql, OWNER_A, week.root_id, reset);
    expect(retro?.decision?.changes[0].minutes).toBe(versions[1].clear_minutes);
  });
});
