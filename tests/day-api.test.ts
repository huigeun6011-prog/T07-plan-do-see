import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { revalidatePath } from "next/cache";
import { GET as day } from "../app/api/day/route";
import { GET as history } from "../app/api/day-plan/history/route";
import { PUT as reorder } from "../app/api/day-plan/order/route";
import { POST as confirm, PUT as revise } from "../app/api/day-plan/route";
import { GET as bell } from "../app/api/retro/bell/route";
import { GET as pending } from "../app/api/retro/pending/route";
import { GET as overlay } from "../app/api/retro/overlay/route";
import { AuthError, ForbiddenError, requireOwner } from "../app/auth/server";
import { createCharacter } from "../db/characters";
import { connectDatabase } from "../db/client";
import { ensurePeriodPlan } from "../db/plans";
import { createTodo } from "../db/todos";
import { useTestDatabase } from "./helpers/db";
import { OWNER_A, OWNER_B, ownerSnapshot } from "./helpers/owners";

vi.mock("../app/auth/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../app/auth/server")>()),
  requireOwner: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("../db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../db/client")>()),
  connectDatabase: vi.fn(),
}));

const origin = "https://diary.example";
const now = new Date("2026-12-02T19:00:00.000Z");
const today = "2026-12-03";
const missing = "9223372036854775807";

function write(method: string, path: string, input: unknown, headers = { origin, "content-type": "application/json" }) {
  return new Request(origin + path, { method, headers, body: JSON.stringify(input) });
}

async function body(response: Promise<Response>, status = 200) {
  const result = await response;
  expect(result.status).toBe(status);
  return result.json();
}

const dayPath = origin + "/api/day";
const historyPath = origin + "/api/day-plan/history?today=" + today;
const payload = (...todoIds: string[]) => ({
  today, budgetMinutes: 40, pickSource: "own",
  picks: todoIds.map((todoId, i) => ({ todoId, position: i + 1, plannedUnits: 1 })),
});

it.each([
  [AuthError, 401, "unauthenticated"],
  [ForbiddenError, 403, "forbidden"],
] as const)("rejects %s before parsing inputs or connecting", async (ErrorClass, status, error) => {
  vi.resetAllMocks();
  vi.mocked(requireOwner).mockRejectedValue(new ErrorClass());
  const handlers = [
    [day, new Request(dayPath)],
    [history, new Request(origin + "/api/day-plan/history")],
    [pending, new Request(origin + "/api/retro/pending")],
    [bell, new Request(origin + "/api/retro/bell")],
    [overlay, new Request(origin + "/api/retro/overlay?planId=invalid")],
    [confirm, new Request(origin + "/api/day-plan", { method: "POST" })],
    [revise, new Request(origin + "/api/day-plan", { method: "PUT" })],
    [reorder, new Request(origin + "/api/day-plan/order", { method: "PUT" })],
  ] as const;
  for (const [handle, request] of handlers) {
    const response = await handle(request);
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ error });
  }
  expect(connectDatabase).not.toHaveBeenCalled();
});

it("checks Origin and Content-Type before reading a plan mutation", async () => {
  vi.resetAllMocks();
  vi.mocked(requireOwner).mockResolvedValue(OWNER_A);
  await expect(body(confirm(write("POST", "/api/day-plan", {}, {
    origin: "https://other.example", "content-type": "application/json",
  })), 403)).resolves.toEqual({ error: "bad_origin" });
  await expect(body(reorder(write("PUT", "/api/day-plan/order", {}, {
    origin, "content-type": "text/plain",
  })), 415)).resolves.toEqual({ error: "unsupported_media_type" });
  expect(connectDatabase).not.toHaveBeenCalled();
});

it("returns field validation for malformed mutations and missing or invalid history dates", async () => {
  vi.resetAllMocks();
  vi.mocked(requireOwner).mockResolvedValue(OWNER_A);
  for (const invalid of [null, "x", [], {}, { picks: "no" }]) {
    const confirmRequest = write("POST", "/api/day-plan", invalid);
    const reviseRequest = write("PUT", "/api/day-plan", invalid);
    await expect(body(confirm(confirmRequest), 400)).resolves.toMatchObject({ field: "picks" });
    await expect(body(revise(reviseRequest), 400)).resolves.toMatchObject({ field: "picks" });
  }
  for (const query of ["", "?today=2026-02-29"]) {
    await expect(body(history(new Request(origin + "/api/day-plan/history" + query)), 400))
      .resolves.toMatchObject({ field: "run_date" });
  }
  expect(connectDatabase).not.toHaveBeenCalled();
});

describe("day plan HTTP routes", () => {
  const sql = useTestDatabase();

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(requireOwner).mockResolvedValue(OWNER_A);
    vi.mocked(connectDatabase).mockReturnValue(sql);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
  });

  afterEach(() => vi.useRealTimers());

  async function makeTodos(owner: typeof OWNER_A, ...titles: string[]) {
    const character = await createCharacter(sql, owner, "Hero");
    const weekly = await ensurePeriodPlan(sql, owner, "weekly", now);
    return Promise.all(titles.map((title) => createTodo(sql, owner, weekly.root_id, {
      title, expected_minutes: 10, character_id: character.id,
    })));
  }

  it("confirms once and delivers the current stored plan on revise and reorder conflicts", async () => {
    const [one, two] = await makeTodos(OWNER_A, "One", "Two");
    await expect(body(day(new Request(dayPath)))).resolves.toMatchObject({
      ok: true, today, stored: null, items: expect.any(Array), itemsProblem: null,
    });

    const input = payload(one.id, two.id);
    const first = await body(confirm(write("POST", "/api/day-plan", input)));
    expect(first).toMatchObject({ ok: true, alreadyConfirmed: false, stored: { picks: [{ todo_id: one.id }, { todo_id: two.id }] } });
    await expect(body(confirm(write("POST", "/api/day-plan", input)))).resolves.toEqual({
      ...first, alreadyConfirmed: true,
    });

    const stale = { ...input, expectedVersionId: first.stored.plan.id };
    const second = await body(revise(write("PUT", "/api/day-plan", { ...stale, budgetMinutes: 35 })));
    expect(second).toMatchObject({ ok: true, conflict: false, stored: { plan: { budget_minutes: 35 } } });
    expect(second.stored.plan.id).not.toBe(stale.expectedVersionId);
    const order = { today, expectedVersionId: stale.expectedVersionId, order: [two.id, one.id] };
    const conflict = { ok: true, conflict: true, stored: second.stored };
    await expect(body(revise(write("PUT", "/api/day-plan", stale)), 409)).resolves.toEqual(conflict);
    await expect(body(reorder(write("PUT", "/api/day-plan/order", order)), 409)).resolves.toEqual(conflict);

    const third = await body(reorder(write("PUT", "/api/day-plan/order", { ...order, expectedVersionId: second.stored.plan.id })));
    expect(third).toMatchObject({ ok: true, conflict: false, stored: { picks: [{ todo_id: two.id }, { todo_id: one.id }] } });
    const retired = [first.stored, second.stored].map((stored) => ({ ...stored, plan: { ...stored.plan, use_yn: "N" } }));
    await expect(body(history(new Request(historyPath)))).resolves.toEqual({ ok: true, history: [...retired, third.stored] });
    expect(revalidatePath).toHaveBeenCalledTimes(6);
    expect(revalidatePath).toHaveBeenLastCalledWith("/");
  }, 30_000);

  it("rejects foreign picks and versions on confirm, revise and reorder without changing either account", async () => {
    const [own] = await makeTodos(OWNER_A, "Own task");
    const [foreign] = await makeTodos(OWNER_B, "Foreign task");
    vi.mocked(requireOwner).mockResolvedValue(OWNER_B);
    const other = await body(confirm(write("POST", "/api/day-plan", payload(foreign.id))));
    vi.mocked(requireOwner).mockResolvedValue(OWNER_A);
    const otherBefore = await ownerSnapshot(sql, OWNER_B);
    const beforeConfirm = await ownerSnapshot(sql, OWNER_A);

    const hinted = historyPath + "&ownerId=" + OWNER_B;
    const headers = { owner_id: OWNER_B };
    await expect(body(history(new Request(hinted, { headers })))).resolves.toEqual({ ok: true, history: [] });
    const foreignVersion = other.stored.plan.id;
    for (const version of [foreignVersion, missing]) {
      await expect(body(revise(write("PUT", "/api/day-plan", { ...payload(own.id), expectedVersionId: version })), 404))
        .resolves.toEqual({ error: "not_found", field: "plan_id", message: "오늘 계획을 다시 열어 주세요." });
      await expect(body(reorder(write("PUT", "/api/day-plan/order", {
        today, expectedVersionId: version, order: [own.id],
      })), 404)).resolves.toEqual({ error: "not_found", field: "plan_id", message: "오늘 계획을 다시 열어 주세요." });
    }
    const rejectedPick = (id: string) => body(confirm(write("POST", "/api/day-plan", {
      ...payload(id), ownerId: OWNER_B,
    }, { ...headers, origin, "content-type": "application/json" })), 400);
    expect(await rejectedPick(foreign.id)).toEqual(await rejectedPick(missing));
    await expect(ownerSnapshot(sql, OWNER_A)).resolves.toEqual(beforeConfirm);

    const created = await body(confirm(write("POST", "/api/day-plan", { ...payload(own.id), owner: OWNER_B })));
    expect(created.stored.picks).toMatchObject([{ todo_id: own.id }]);
    const beforeEdit = await ownerSnapshot(sql, OWNER_A);
    const ownVersion = created.stored.plan.id;
    for (const todoId of [foreign.id, missing]) {
      await expect(body(revise(write("PUT", "/api/day-plan", {
        ...payload(todoId), expectedVersionId: ownVersion, ownerId: OWNER_B,
      })), 400)).resolves.toMatchObject({ field: "picks" });
      await expect(body(reorder(write("PUT", "/api/day-plan/order", {
        today, expectedVersionId: ownVersion, order: [todoId], ownerId: OWNER_B,
      })), 400)).resolves.toMatchObject({ field: "picks" });
    }
    await expect(ownerSnapshot(sql, OWNER_A)).resolves.toEqual(beforeEdit);
    await expect(ownerSnapshot(sql, OWNER_B)).resolves.toEqual(otherBefore);
    await expect(body(history(new Request(hinted, { headers })))).resolves.toEqual({ ok: true, history: [created.stored] });
    await expect(body(day(new Request(dayPath + "?owner_id=" + OWNER_B, { headers })))).resolves.toMatchObject({ stored: created.stored });

    vi.mocked(requireOwner).mockResolvedValue(OWNER_B);
    await expect(body(history(new Request(historyPath)))).resolves.toEqual({ ok: true, history: [other.stored] });
  }, 30_000);
});
