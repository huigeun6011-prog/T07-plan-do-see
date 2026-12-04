import { requireOwner } from "../app/auth/server";
import { OWNER_A } from "./helpers/owners";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { revalidatePath } from "next/cache";
import { applyChangesAction, loadWeekAction, setCharacterColorAction, setCountAction, setDoneAction, setMinutesAction } from "../app/week/actions";
import { createCharacter, getCharacter } from "../db/characters";
import { connectDatabase } from "../db/client";
import { ensureCurrentPlans } from "../db/plans";
import { completeTodo, listRuns, setRunMinutes } from "../db/runs";
import { createTodo, getTodo } from "../db/todos";
import { useTestDatabase } from "./helpers/db";

vi.mock("../app/auth/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../app/auth/server")>()),
  requireOwner: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("../db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../db/client")>()),
  connectDatabase: vi.fn(),
}));

const now = new Date("2026-11-27T15:00:00.000Z");
const yesterday = new Date(now.getTime() - 1000);
const today = "2026-11-28";

describe("week actions", () => {
  const sql = useTestDatabase();
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireOwner).mockResolvedValue(OWNER_A);
    vi.mocked(connectDatabase).mockReturnValue(sql);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
  });
  afterEach(() => vi.useRealTimers());

  async function makeTodo(target_count = 1) {
    const { weekly } = await ensureCurrentPlans(sql, OWNER_A, now);
    return createTodo(sql, OWNER_A, weekly.root_id, { title: "Task", expected_minutes: 10, target_count });
  }

  it("revalidates once after a batch change and returns per-change failures", async () => {
    await expect(applyChangesAction([])).resolves.toEqual({ ok: true, data: { results: [] } });
    expect(revalidatePath).not.toHaveBeenCalled();
    await expect(applyChangesAction([
      { op: "character.add", tempId: "first", name: "Hero", color: null },
      { op: "character.add", tempId: "second", name: "Hero", color: null },
      { op: "character.color", characterId: "first", color: "#b5e0c8" },
    ])).resolves.toMatchObject({ ok: true, data: { results: [{ ok: true }, { ok: false }, { ok: true }] } });
    expect(revalidatePath).toHaveBeenCalledExactlyOnceWith("/");
  });

  it("sets and clears a character color and revalidates only after a change", async () => {
    const character = await createCharacter(sql, OWNER_A, "Hero");
    const color = "#bcd6f4";
    await expect(setCharacterColorAction(character.id, color)).resolves.toEqual({ ok: true });
    await expect(getCharacter(sql, OWNER_A, character.id)).resolves.toEqual({ ...character, color });
    await expect(setCharacterColorAction(character.id, color)).resolves.toEqual({ ok: true });
    await expect(setCharacterColorAction(character.id, "#ff0000")).resolves.toEqual({
      ok: false, message: "선택할 수 있는 캐릭터 색상을 확인하세요.",
    });
    await expect(setCharacterColorAction("999", color)).resolves.toEqual({
      ok: false, message: "캐릭터를 확인하세요.",
    });
    expect(revalidatePath).toHaveBeenCalledExactlyOnceWith("/");
    await expect(setCharacterColorAction(character.id, null)).resolves.toEqual({ ok: true });
    await expect(getCharacter(sql, OWNER_A, character.id)).resolves.toEqual(character);
    expect(revalidatePath).toHaveBeenCalledTimes(2);
  });

  it("is idempotent on both states, preserving today's run and minutes on undo", async () => {
    const todo = await makeTodo();
    const first = await setDoneAction(todo.id, true);
    expect(first).toMatchObject({ ok: true, run: { run_date: today, units: 1 } });
    await expect(setDoneAction(todo.id, true)).resolves.toEqual(first);
    await expect(listRuns(sql, OWNER_A, todo.id)).resolves.toHaveLength(1);
    await setRunMinutes(sql, OWNER_A, todo.id, today, 12);
    vi.mocked(revalidatePath).mockClear();
    await expect(setDoneAction(todo.id, false)).resolves.toEqual({ ok: true, run: null });
    await expect(setDoneAction(todo.id, false)).resolves.toEqual({ ok: true, run: null });
    await expect(listRuns(sql, OWNER_A, todo.id)).resolves.toMatchObject([{ done: false, actual_minutes: 12 }]);
    await expect(getTodo(sql, OWNER_A, todo.id)).resolves.toMatchObject({ done_n: 0, actual_minutes: 0 });
    expect(revalidatePath).toHaveBeenCalledExactlyOnceWith("/");
    await expect(loadWeekAction()).resolves.toMatchObject({ ok: true, data: { today } });
  });

  it.each(["weekly", "monthly"] as const)("locks a %s check and its minutes at Seoul midnight", async (period) => {
    const plans = await ensureCurrentPlans(sql, OWNER_A, now);
    const todo = await createTodo(sql, OWNER_A, plans[period].root_id, {
      title: period === "monthly" ? "하드 검은 마법사" : "Task", expected_minutes: 10,
    });
    vi.setSystemTime(yesterday);
    const first = await setDoneAction(todo.id, true);
    expect(first).toMatchObject({ ok: true, run: { run_date: "2026-11-27", done: true } });
    await expect(setDoneAction(todo.id, false)).resolves.toEqual({ ok: true, run: null });
    await expect(setDoneAction(todo.id, true)).resolves.toEqual(first);
    await expect(setMinutesAction(todo.id, "2026-11-27", 12)).resolves.toMatchObject({ ok: true });
    const [previous] = await listRuns(sql, OWNER_A, todo.id);

    vi.setSystemTime(now);
    vi.mocked(revalidatePath).mockClear();
    const locked = { ok: false, field: "run_date", message: "이전 날짜의 기록은 수정할 수 없습니다." };
    await expect(setDoneAction(todo.id, false)).resolves.toEqual(locked);
    await expect(setDoneAction(todo.id, false)).resolves.toEqual(locked);
    await expect(setDoneAction(todo.id, true)).resolves.toMatchObject({ ok: false });
    await expect(setMinutesAction(todo.id, "2026-11-27", 13)).resolves.toEqual(locked);
    expect(revalidatePath).not.toHaveBeenCalled();
    await expect(listRuns(sql, OWNER_A, todo.id)).resolves.toEqual([previous]);
    await expect(getTodo(sql, OWNER_A, todo.id)).resolves.toMatchObject({ done_n: 1, is_done: true });
  }, 30_000);

  it("sets today's count and undoes only today while retaining the stored units", async () => {
    const todo = await makeTodo(6);
    vi.setSystemTime(yesterday);
    await expect(setCountAction(todo.id, 2)).resolves.toMatchObject({ ok: true, run: { units: 2 } });
    await expect(setCountAction(todo.id, 1)).resolves.toMatchObject({ ok: true, run: { units: 1 } });
    vi.setSystemTime(now);
    await expect(setCountAction(todo.id, 0)).resolves.toEqual({ ok: true, run: null });
    await expect(setCountAction(todo.id, 3)).resolves.toMatchObject({ ok: true, run: { units: 3 } });
    await expect(setCountAction(todo.id, 3)).resolves.toMatchObject({ ok: true, run: { units: 3 } });
    await expect(getTodo(sql, OWNER_A, todo.id)).resolves.toMatchObject({ done_n: 4 });
    await expect(setCountAction(todo.id, 0)).resolves.toEqual({ ok: true, run: null });
    await expect(getTodo(sql, OWNER_A, todo.id)).resolves.toMatchObject({ done_n: 1 });
    await expect(listRuns(sql, OWNER_A, todo.id)).resolves.toMatchObject([
      { run_date: "2026-11-27", done: true, units: 1 },
      { run_date: today, done: false, units: 3 },
    ]);
  });

  it("rejects actions for the wrong type and reports a completion on another day", async () => {
    const cumulative = await makeTodo(6);
    for (const done of [true, false]) {
      await expect(setDoneAction(cumulative.id, done)).resolves.toEqual({
        ok: false, field: "todo_id", message: "횟수를 정해서 확정하세요.",
      });
    }
    const { weekly } = await ensureCurrentPlans(sql, OWNER_A, now);
    const plain = await createTodo(sql, OWNER_A, weekly.root_id, { title: "Plain", expected_minutes: 10 });
    for (const units of [0, 1]) {
      await expect(setCountAction(plain.id, units)).resolves.toEqual({
        ok: false, field: "todo_id", message: "횟수형 할 일만 수정할 수 있습니다.",
      });
    }
    await completeTodo(sql, OWNER_A, plain.id, yesterday);
    await expect(setDoneAction(plain.id, true)).resolves.toEqual({ ok: false, message: "이미 다른 날 완료했습니다." });
    expect(revalidatePath).not.toHaveBeenCalled();
    await expect(listRuns(sql, OWNER_A, cumulative.id)).resolves.toEqual([]);
    await expect(listRuns(sql, OWNER_A, plain.id)).resolves.toMatchObject([{ run_date: "2026-11-27" }]);
  });

  it("writes or clears only the minutes of an existing run", async () => {
    const todo = await makeTodo();
    const start = new Date(now.getTime() + 60_000);
    const end = new Date(now.getTime() + 120_000);
    await expect(setMinutesAction(todo.id, today, 12)).resolves.toEqual({ ok: true, run: null });
    expect(revalidatePath).not.toHaveBeenCalled();
    await completeTodo(sql, OWNER_A, todo.id, now, { started_at: start, ended_at: end });
    await expect(setMinutesAction(todo.id, today, 10000)).resolves.toMatchObject({
      ok: true, run: { actual_minutes: 10000, started_at: start.toISOString(), ended_at: end.toISOString() },
    });
    await expect(setMinutesAction(todo.id, today, null)).resolves.toMatchObject({
      ok: true, run: { actual_minutes: null, started_at: start.toISOString(), ended_at: end.toISOString() },
    });
    expect(revalidatePath).toHaveBeenCalledTimes(2);
    expect(revalidatePath).toHaveBeenLastCalledWith("/");
  });

  it("validates public action inputs and returns a generic reply for unexpected errors", async () => {
    await expect(setDoneAction("bad", true)).resolves.toMatchObject({ ok: false, field: "todo_id" });
    await expect(setDoneAction("1", "true" as unknown as boolean)).resolves.toMatchObject({ ok: false, field: "done" });
    await expect(setCountAction("bad", 1)).resolves.toMatchObject({ ok: false, field: "todo_id" });
    await expect(setCountAction("1", 1001)).resolves.toMatchObject({ ok: false, field: "units" });
    await expect(setMinutesAction("bad", today, 1)).resolves.toMatchObject({ ok: false, field: "todo_id" });
    await expect(setMinutesAction("1", "2026-02-29", 1)).resolves.toMatchObject({ ok: false, field: "run_date" });
    await expect(setMinutesAction("1", today, -1)).resolves.toMatchObject({ ok: false, field: "actual_minutes" });
    vi.mocked(connectDatabase).mockImplementationOnce(() => {
      throw new Error("postgres://example.invalid SELECT * FROM todo");
    });
    await expect(loadWeekAction()).resolves.toEqual({ ok: false, message: "요청을 처리하지 못했습니다. 다시 시도하세요." });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
