import { AuthError, ForbiddenError, requireOwner } from "../app/auth/server";
import { OWNER_A, OWNER_B, ownerSnapshot } from "./helpers/owners";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { revalidatePath } from "next/cache";
import { POST as postChanges } from "../app/api/changes/route";
import { PATCH as patchCharacter } from "../app/api/characters/[id]/route";
import { PUT as orderCharacters } from "../app/api/characters/order/route";
import { PUT as orderEntries } from "../app/api/entries/order/route";
import { GET as getTodos } from "../app/api/todos/route";
import { DELETE as removeTodo, GET as readTodo, PATCH as patchTodo } from "../app/api/todos/[id]/route";
import { PUT as putCount } from "../app/api/todos/[id]/count/route";
import { PUT as putDone } from "../app/api/todos/[id]/done/route";
import { PUT as putMinutes } from "../app/api/todos/[id]/minutes/route";
import { GET as getWeek } from "../app/api/week/route";
import type { Change } from "../lib/changes";
import { createCharacter, getCharacter, setCharacterOrder } from "../db/characters";
import { connectDatabase } from "../db/client";
import { createEntry } from "../db/entries";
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

const origin = "https://diary.example";
const context = (id: string) => ({ params: Promise.resolve({ id }) });

function request(method: string, path: string, data?: object) {
  return new Request(origin + path, data === undefined ? { method } : {
    method, headers: { origin, "content-type": "application/json" }, body: JSON.stringify(data),
  });
}

async function body(response: Promise<Response>, status = 200) {
  const result = await response;
  expect(result.status).toBe(status);
  return result.json();
}

const apply = (changes: Change[]) => body(postChanges(request("POST", "/api/changes", { changes })));
const loadWeek = () => body(getWeek(request("GET", "/api/week")));
const color = (id: string, value: string | null, status = 200) =>
  body(patchCharacter(request("PATCH", "/api/characters/" + id, { color: value }), context(id)), status);
const done = (id: string, value: unknown, status = 200) =>
  body(putDone(request("PUT", "/api/todos/" + id + "/done", { done: value }), context(id)), status);
const count = (id: string, unitsToday: number, status = 200) =>
  body(putCount(request("PUT", "/api/todos/" + id + "/count", { unitsToday }), context(id)), status);
const minutes = (id: string, runDate: string, value: number | null, status = 200) =>
  body(putMinutes(request("PUT", "/api/todos/" + id + "/minutes", { runDate, minutes: value }), context(id)), status);

it.each([
  [AuthError, 401, "unauthenticated"],
  [ForbiddenError, 403, "forbidden"],
] as const)("handles %s before touching the database", async (ErrorClass, status, error) => {
  vi.clearAllMocks();
  vi.mocked(requireOwner).mockRejectedValue(new ErrorClass());
  for (const response of [
    await getWeek(request("GET", "/api/week")),
    await getTodos(request("GET", "/api/todos")),
    await postChanges(request("POST", "/api/changes")),
  ]) {
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error });
  }
  expect(connectDatabase).not.toHaveBeenCalled();
});

it.each([
  [{ origin: "https://other.example", "content-type": "application/json" }, 403, "bad_origin"],
  [{ origin, "content-type": "text/plain" }, 415, "unsupported_media_type"],
] as const)("rejects invalid mutation headers (%j)", async (headers, status, error) => {
  vi.clearAllMocks();
  vi.mocked(requireOwner).mockResolvedValue(OWNER_A);
  const req = new Request(origin + "/api/changes", { method: "POST", headers, body: "{}" });
  await expect(body(postChanges(req), status)).resolves.toEqual({ error });
  expect(connectDatabase).not.toHaveBeenCalled();
});

describe("week HTTP routes", () => {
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
    await expect(apply([])).resolves.toEqual({ ok: true, data: { results: [] } });
    expect(revalidatePath).not.toHaveBeenCalled();
    await expect(apply([
      { op: "character.add", tempId: "first", name: "Hero", color: null },
      { op: "character.add", tempId: "second", name: "Hero", color: null },
      { op: "character.color", characterId: "first", color: "#b5e0c8" },
    ])).resolves.toMatchObject({ ok: true, data: { results: [{ ok: true }, { ok: false }, { ok: true }] } });
    expect(revalidatePath).toHaveBeenCalledExactlyOnceWith("/");
  });

  it("sets and clears a character color and revalidates only after a change", async () => {
    const character = await createCharacter(sql, OWNER_A, "Hero");
    const pastel = "#bcd6f4";
    await expect(color(character.id, pastel)).resolves.toEqual({ ok: true });
    await expect(getCharacter(sql, OWNER_A, character.id)).resolves.toEqual({ ...character, color: pastel });
    await expect(color(character.id, pastel)).resolves.toEqual({ ok: true });
    await expect(color(character.id, "#ff0000", 400)).resolves.toEqual({
      field: "color", message: "선택할 수 있는 캐릭터 색상을 확인하세요.",
    });
    await expect(color("999", pastel, 404)).resolves.toEqual({
      error: "not_found", field: "character_id", message: "캐릭터를 확인하세요.",
    });
    expect(revalidatePath).toHaveBeenCalledExactlyOnceWith("/");
    await expect(color(character.id, null)).resolves.toEqual({ ok: true });
    await expect(getCharacter(sql, OWNER_A, character.id)).resolves.toEqual(character);
    expect(revalidatePath).toHaveBeenCalledTimes(2);
  });

  it("rejects a character patch with both fields or neither without changing the character", async () => {
    const character = await createCharacter(sql, OWNER_A, "Hero");
    for (const fields of [{ name: "New", color: "#bcd6f4" }, { owner: OWNER_B }]) {
      const req = request("PATCH", "/api/characters/" + character.id, fields);
      await expect(body(patchCharacter(req, context(character.id)), 400)).resolves.toMatchObject({ field: "body" });
    }
    await expect(getCharacter(sql, OWNER_A, character.id)).resolves.toEqual(character);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("skips a foreign ID in either reorder without changing the other account", async () => {
    const other = await createCharacter(sql, OWNER_B, "Foreign");
    await setCharacterOrder(sql, OWNER_B, other.id, 3);
    const entry = await createEntry(sql, OWNER_B, {
      title: "Foreign task", period_kind: "weekly", clear_minutes: 10, reward_meso: 0, party_size: 1,
      character_id: other.id, sort_order: 3,
    });
    const before = await ownerSnapshot(sql, OWNER_B);
    await expect(body(orderCharacters(request("PUT", "/api/characters/order", { ids: [other.id] }))))
      .resolves.toEqual({ ok: true, changed: 0 });
    await expect(body(orderEntries(request("PUT", "/api/entries/order", { ids: [entry.root_id] }))))
      .resolves.toEqual({ ok: true, changed: 0 });
    await expect(body(orderEntries(request("PUT", "/api/entries/order", { ids: [entry.root_id, entry.root_id] })), 400))
      .resolves.toMatchObject({ field: "root_id" });
    await expect(ownerSnapshot(sql, OWNER_B)).resolves.toEqual(before);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("lists only the session owner's data, hides foreign targets and rejects foreign character assignments", async () => {
    const own = await makeTodo();
    const ownCharacter = await createCharacter(sql, OWNER_A, "Own hero");
    const otherCharacter = await createCharacter(sql, OWNER_B, "Other hero");
    const { weekly } = await ensureCurrentPlans(sql, OWNER_B, now);
    const other = await createTodo(sql, OWNER_B, weekly.root_id, {
      title: "Other task", expected_minutes: 15, character_id: otherCharacter.id,
    });
    const missing = "9223372036854775807";
    const read = (id: string) => readTodo(request("GET", "/api/todos/" + id), context(id));
    const patch = (id: string, fields: object) => patchTodo(request("PATCH", "/api/todos/" + id, fields), context(id));
    const remove = (id: string) => removeTodo(request("DELETE", "/api/todos/" + id, {}), context(id));
    const list = () => getTodos(new Request(origin + "/api/todos?owner=" + OWNER_B, { headers: { owner_id: OWNER_B } }));

    await expect(body(list())).resolves.toMatchObject({ ok: true, todos: [{ id: own.id }] });
    await expect(loadWeek()).resolves.toMatchObject({ owner: OWNER_A, reg: { characters: [{ character: ownCharacter }] } });
    for (const handle of [
      read,
      (id: string) => patch(id, { title: "Changed" }),
      remove,
      (id: string) => putDone(request("PUT", "/api/todos/" + id + "/done", { done: true }), context(id)),
      (id: string) => putCount(request("PUT", "/api/todos/" + id + "/count", { unitsToday: 0 }), context(id)),
      (id: string) => putMinutes(request("PUT", "/api/todos/" + id + "/minutes", { runDate: today, minutes: 10 }), context(id)),
    ]) {
      const foreignResponse = await handle(other.id);
      const missingResponse = await handle(missing);
      expect(foreignResponse.status).toBe(404);
      expect(missingResponse.status).toBe(404);
      expect(await foreignResponse.text()).toBe(await missingResponse.text());
    }
    expect(await color(otherCharacter.id, null, 404)).toEqual(await color(missing, null, 404));
    const foreignCharacter = await body(patch(own.id, { character_id: otherCharacter.id }), 400);
    expect(foreignCharacter).toEqual({ field: "character_id", message: "Choose an existing character." });
    expect(await body(patch(own.id, { character_id: missing }), 400)).toEqual(foreignCharacter);
    await expect(getTodo(sql, OWNER_A, own.id)).resolves.toMatchObject({ character_id: null });
    expect(revalidatePath).not.toHaveBeenCalled();

    const dueAt = "2026-11-29T01:00:00.000Z";
    await expect(body(patch(own.id, {
      title: "Updated", character_id: ownCharacter.id, due_at: dueAt,
      owner: OWNER_B, owner_id: OWNER_B, ownerId: OWNER_B,
    }))).resolves.toMatchObject({ todo: { id: own.id, title: "Updated", character_id: ownCharacter.id, due_at: dueAt } });
    await expect(body(remove(own.id))).resolves.toEqual({ ok: true, removed: true });
    await expect(body(read(own.id), 404)).resolves.toMatchObject({ error: "not_found" });
    vi.mocked(requireOwner).mockResolvedValue(OWNER_B);
    await expect(body(list())).resolves.toMatchObject({ ok: true, todos: [{ id: other.id, title: "Other task" }] });
    await expect(body(read(other.id))).resolves.toMatchObject({ todo: { id: other.id, title: "Other task" } });
    await expect(listRuns(sql, OWNER_B, other.id)).resolves.toEqual([]);
    await expect(getCharacter(sql, OWNER_B, otherCharacter.id)).resolves.toEqual(otherCharacter);
  }, 30_000);

  it("is idempotent on both states, preserving today's run and minutes on undo", async () => {
    const todo = await makeTodo();
    const first = await done(todo.id, true);
    expect(first).toMatchObject({ ok: true, run: { run_date: today, units: 1 } });
    await expect(done(todo.id, true)).resolves.toEqual(first);
    await expect(listRuns(sql, OWNER_A, todo.id)).resolves.toHaveLength(1);
    await setRunMinutes(sql, OWNER_A, todo.id, today, 12);
    vi.mocked(revalidatePath).mockClear();
    await expect(done(todo.id, false)).resolves.toEqual({ ok: true, run: null });
    await expect(done(todo.id, false)).resolves.toEqual({ ok: true, run: null });
    await expect(listRuns(sql, OWNER_A, todo.id)).resolves.toMatchObject([{ done: false, actual_minutes: 12 }]);
    await expect(getTodo(sql, OWNER_A, todo.id)).resolves.toMatchObject({ done_n: 0, actual_minutes: 0 });
    expect(revalidatePath).toHaveBeenCalledExactlyOnceWith("/");
    await expect(loadWeek()).resolves.toMatchObject({ ok: true, data: { today } });
  });

  it.each(["weekly", "monthly"] as const)("locks a %s check and its minutes at Seoul midnight", async (period) => {
    const plans = await ensureCurrentPlans(sql, OWNER_A, now);
    const todo = await createTodo(sql, OWNER_A, plans[period].root_id, {
      title: period === "monthly" ? "하드 검은 마법사" : "Task", expected_minutes: 10,
    });
    vi.setSystemTime(yesterday);
    const first = await done(todo.id, true);
    expect(first).toMatchObject({ ok: true, run: { run_date: "2026-11-27", done: true } });
    await expect(done(todo.id, false)).resolves.toEqual({ ok: true, run: null });
    await expect(done(todo.id, true)).resolves.toEqual(first);
    await expect(minutes(todo.id, "2026-11-27", 12)).resolves.toMatchObject({ ok: true });
    const [previous] = await listRuns(sql, OWNER_A, todo.id);

    vi.setSystemTime(now);
    vi.mocked(revalidatePath).mockClear();
    const locked = { field: "run_date", message: "이전 날짜의 기록은 수정할 수 없습니다." };
    await expect(done(todo.id, false, 400)).resolves.toEqual(locked);
    await expect(done(todo.id, false, 400)).resolves.toEqual(locked);
    await expect(done(todo.id, true, 409)).resolves.toEqual({ message: "이미 다른 날 완료했습니다." });
    await expect(minutes(todo.id, "2026-11-27", 13, 400)).resolves.toEqual(locked);
    expect(revalidatePath).not.toHaveBeenCalled();
    await expect(listRuns(sql, OWNER_A, todo.id)).resolves.toEqual([previous]);
    await expect(getTodo(sql, OWNER_A, todo.id)).resolves.toMatchObject({ done_n: 1, is_done: true });
  }, 30_000);

  it("sets today's count and undoes only today while retaining the stored units", async () => {
    const todo = await makeTodo(6);
    vi.setSystemTime(yesterday);
    await expect(count(todo.id, 2)).resolves.toMatchObject({ ok: true, run: { units: 2 } });
    await expect(count(todo.id, 1)).resolves.toMatchObject({ ok: true, run: { units: 1 } });
    vi.setSystemTime(now);
    await expect(count(todo.id, 0)).resolves.toEqual({ ok: true, run: null });
    await expect(count(todo.id, 3)).resolves.toMatchObject({ ok: true, run: { units: 3 } });
    await expect(count(todo.id, 3)).resolves.toMatchObject({ ok: true, run: { units: 3 } });
    await expect(getTodo(sql, OWNER_A, todo.id)).resolves.toMatchObject({ done_n: 4 });
    await expect(count(todo.id, 0)).resolves.toEqual({ ok: true, run: null });
    await expect(getTodo(sql, OWNER_A, todo.id)).resolves.toMatchObject({ done_n: 1 });
    await expect(listRuns(sql, OWNER_A, todo.id)).resolves.toMatchObject([
      { run_date: "2026-11-27", done: true, units: 1 },
      { run_date: today, done: false, units: 3 },
    ]);
  });

  it("rejects actions for the wrong type and reports a completion on another day", async () => {
    const cumulative = await makeTodo(6);
    for (const value of [true, false]) {
      await expect(done(cumulative.id, value, 400)).resolves.toEqual({
        field: "todo_id", message: "횟수를 정해서 확정하세요.",
      });
    }
    const { weekly } = await ensureCurrentPlans(sql, OWNER_A, now);
    const plain = await createTodo(sql, OWNER_A, weekly.root_id, { title: "Plain", expected_minutes: 10 });
    for (const units of [0, 1]) {
      await expect(count(plain.id, units, 400)).resolves.toEqual({
        field: "todo_id", message: "횟수형 할 일만 수정할 수 있습니다.",
      });
    }
    await completeTodo(sql, OWNER_A, plain.id, yesterday);
    await expect(done(plain.id, true, 409)).resolves.toEqual({ message: "이미 다른 날 완료했습니다." });
    expect(revalidatePath).not.toHaveBeenCalled();
    await expect(listRuns(sql, OWNER_A, cumulative.id)).resolves.toEqual([]);
    await expect(listRuns(sql, OWNER_A, plain.id)).resolves.toMatchObject([{ run_date: "2026-11-27" }]);
  });

  it("writes or clears only the minutes of an existing run", async () => {
    const todo = await makeTodo();
    const start = new Date(now.getTime() + 60_000);
    const end = new Date(now.getTime() + 120_000);
    await expect(minutes(todo.id, today, 12)).resolves.toEqual({ ok: true, run: null });
    expect(revalidatePath).not.toHaveBeenCalled();
    await completeTodo(sql, OWNER_A, todo.id, now, { started_at: start, ended_at: end });
    await expect(minutes(todo.id, today, 10000)).resolves.toMatchObject({
      ok: true, run: { actual_minutes: 10000, started_at: start.toISOString(), ended_at: end.toISOString() },
    });
    await expect(minutes(todo.id, today, null)).resolves.toMatchObject({
      ok: true, run: { actual_minutes: null, started_at: start.toISOString(), ended_at: end.toISOString() },
    });
    expect(revalidatePath).toHaveBeenCalledTimes(2);
    expect(revalidatePath).toHaveBeenLastCalledWith("/");
  });

  it("validates HTTP input and returns a generic reply for unexpected errors", async () => {
    await expect(done("bad", true, 400)).resolves.toMatchObject({ field: "todo_id" });
    await expect(done("1", "true", 400)).resolves.toMatchObject({ field: "done" });
    await expect(count("bad", 1, 400)).resolves.toMatchObject({ field: "todo_id" });
    await expect(count("1", 1001, 400)).resolves.toMatchObject({ field: "units" });
    await expect(minutes("bad", today, 1, 400)).resolves.toMatchObject({ field: "todo_id" });
    await expect(minutes("1", "2026-02-29", 1, 400)).resolves.toMatchObject({ field: "run_date" });
    await expect(minutes("1", today, -1, 400)).resolves.toMatchObject({ field: "actual_minutes" });
    vi.mocked(connectDatabase).mockImplementationOnce(() => {
      throw new Error("internal SQL data");
    });
    await expect(body(getWeek(request("GET", "/api/week")), 500)).resolves.toEqual({ error: "internal_error" });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
