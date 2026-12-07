import { NeonDbError } from "@neondatabase/serverless";
import { beforeEach, expect, it, vi } from "vitest";
import { revalidatePath } from "next/cache";
import { GET as getCharacters, POST as addCharacter } from "../app/api/characters/route";
import { PATCH as renameCharacter } from "../app/api/characters/[id]/route";
import { PUT as orderCharacters } from "../app/api/characters/order/route";
import { POST as addEntry } from "../app/api/entries/route";
import { DELETE as removeEntry, GET as getEntry, PATCH as saveEntry } from "../app/api/entries/[id]/route";
import { PUT as orderEntries } from "../app/api/entries/order/route";
import { POST as commitLines } from "../app/api/entry-lines/commit/route";
import { POST as previewLines } from "../app/api/entry-lines/preview/route";
import { AuthError, ForbiddenError, requireOwner } from "../app/auth/server";
import type { EntryInput, EntryLineDefaults } from "../app/register/types";
import * as characters from "../db/characters";
import { connectDatabase, type SqlClient } from "../db/client";
import * as entries from "../db/entries";
import * as register from "../db/register";
import { MAX_WEEKLY_BOSSES_PER_CHARACTER } from "../lib/limits";
import { validateEntry, ValidationError } from "../lib/validate";
import { OWNER_A, OWNER_B } from "./helpers/owners";

vi.mock("../app/auth/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../app/auth/server")>()),
  requireOwner: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("../db/client", () => ({ connectDatabase: vi.fn() }));
vi.mock("../db/characters", () => ({ createCharacter: vi.fn(), listCharacters: vi.fn(), renameCharacter: vi.fn() }));
vi.mock("../db/entries", () => ({
  createEntry: vi.fn(), deleteEntry: vi.fn(), editEntry: vi.fn(), getActiveEntry: vi.fn(), listEntries: vi.fn(),
}));
vi.mock("../db/register", () => ({
  commitEntryLines: vi.fn(), reorderCharacters: vi.fn(), reorderEntries: vi.fn(),
}));

const origin = "https://diary.example";
const defaults: EntryLineDefaults = { period_kind: "weekly", kind: "mission", character_id: "1" };
const input: EntryInput = { title: "Boss", period_kind: "weekly", clear_minutes: 1, party_size: 1, reward_meso: 0 };
const character = { id: "1", name: "Main", sort_order: 0, color: null, created_at: "2026-12-07T00:00:00Z" };
const entry: entries.Entry = {
  ...validateEntry(input), id: "7", root_id: "1", use_yn: "Y", created_at: character.created_at,
};
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

function request(method: string, path: string, body?: object) {
  return new Request(origin + path, body === undefined ? { method } : {
    method,
    headers: { origin, "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
  });
}

async function expectJson(response: Response, status: number, body: object) {
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual(body);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireOwner).mockResolvedValue(OWNER_A);
});

it("returns 409 for a stale edit and revalidates only a successful edit", async () => {
  vi.mocked(entries.getActiveEntry).mockResolvedValue(entry);
  const edit = vi.mocked(entries.editEntry);
  edit.mockResolvedValueOnce({ conflict: true }).mockResolvedValueOnce({ id: "8" });
  const save = () => saveEntry(request("PATCH", "/api/entries/1", { expectedVersionId: "7", input }), ctx("1"));

  await expectJson(await save(), 409, { message: "다른 곳에서 먼저 수정되었습니다. 새로고침하세요." });
  expect(edit.mock.calls[0].slice(1)).toEqual([OWNER_A, "1", "7", input]);
  expect(revalidatePath).not.toHaveBeenCalled();
  await expectJson(await save(), 200, { ok: true, id: "8" });
  expect(revalidatePath).toHaveBeenCalledExactlyOnceWith("/register");
});

it("returns 400 with validation details and a generic 500 on unexpected errors", async () => {
  const add = () => addEntry(request("POST", "/api/entries", input));
  vi.mocked(entries.createEntry)
    .mockRejectedValueOnce(new ValidationError("title", "Enter a title."))
    .mockRejectedValueOnce(new Error("internal SQL data"));
  await expectJson(await add(), 400, { field: "title", message: "Enter a title." });
  await expectJson(await add(), 500, { error: "internal_error" });

  const invalid = new Request(origin + "/api/entries", {
    method: "POST", headers: { origin, "content-type": "application/json" }, body: "{",
  });
  await expectJson(await addEntry(invalid), 400, { field: "body", message: "Send a JSON object." });
  expect(entries.createEntry).toHaveBeenCalledTimes(2);
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("logs only the error name and SQLSTATE for a database 500", async () => {
  const error = new NeonDbError("private database error");
  error.code = "XX000";
  error.internalQuery = "private SQL";
  vi.mocked(entries.createEntry).mockRejectedValueOnce(error);
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await expectJson(await addEntry(request("POST", "/api/entries", input)), 500, { error: "internal_error" });
    expect(log).toHaveBeenCalledExactlyOnceWith("NeonDbError", "XX000");
  } finally {
    log.mockRestore();
  }
});

it("previews without connecting and rejects oversized or partially invalid pastes before SQL", async () => {
  const body = { text: "Valid / 2\nInvalid / zero", defaults };
  const preview = await previewLines(request("POST", "/api/entry-lines/preview", body));
  expect(preview.status).toBe(200);
  expect(await preview.json()).toMatchObject({
    ok: true, rows: [{ line: 1 }], errors: [{ line: 2, field: "clear_minutes" }],
  });
  const commit = (value: object) => commitLines(request("POST", "/api/entry-lines/commit", value));
  const invalid = await commit(body);
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toMatchObject({ errors: [{ line: 2, field: "clear_minutes" }] });
  for (const text of ["x".repeat(20_001), "# comment\n".repeat(201)]) {
    const oversized = await commit({ text, defaults });
    expect(oversized.status).toBe(400);
    expect(await oversized.json()).toMatchObject({ field: "text", errors: [{ line: 0 }] });
  }
  expect(connectDatabase).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("reports boss overflow and missing character selection as line-zero preview errors", async () => {
  const query = vi.fn<SqlClient["query"]>().mockResolvedValue([{ remaining: 2, active: true }]);
  vi.mocked(connectDatabase).mockReturnValue(Object.assign(vi.fn<SqlClient>(), {
    query, transaction: vi.fn<SqlClient["transaction"]>(),
  }));
  const preview = (text: string, character_id: string | null) =>
    previewLines(request("POST", "/api/entry-lines/preview", { text, defaults: { ...defaults, kind: "boss", character_id } }));

  const overflow = await preview("One/1\nTwo/1\nThree/1", "1");
  expect(overflow.status).toBe(200);
  expect(await overflow.json()).toMatchObject({
    ok: true, errors: [{
      line: 0, field: "boss_limit", message: `보스는 캐릭터당 최대 ${MAX_WEEKLY_BOSSES_PER_CHARACTER}개입니다 (남은 칸 2).`,
    }],
  });
  expect(query).toHaveBeenCalledExactlyOnceWith(expect.any(String), [
    JSON.stringify([{ character_id: "1", requested: 3 }]), MAX_WEEKLY_BOSSES_PER_CHARACTER, OWNER_A,
  ]);
  const missing = await preview("Boss/1", null);
  expect(missing.status).toBe(200);
  expect(await missing.json()).toMatchObject({
    ok: true, errors: [{ line: 0, field: "character_id", message: "캐릭터를 선택하세요." }],
  });
  expect(query).toHaveBeenCalledTimes(1);
});

it.each([
  [AuthError, 401, "unauthenticated"],
  [ForbiddenError, 403, "forbidden"],
] as const)("rejects %s before checking headers, validating input or accessing the database", async (ErrorKind, status, error) => {
  vi.mocked(requireOwner).mockRejectedValue(new ErrorKind());
  for (const response of [
    await getCharacters(request("GET", "/api/characters")),
    await saveEntry(request("PATCH", "/api/entries/invalid"), ctx("invalid")),
    await previewLines(request("POST", "/api/entry-lines/preview")),
  ]) {
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expectJson(response, status, { error });
  }
  expect(connectDatabase).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
});

it.each([
  [{}, 403, "bad_origin"],
  [{ origin: "https://other.example", "content-type": "application/json" }, 403, "bad_origin"],
  [{ origin, "content-type": "text/plain" }, 415, "unsupported_media_type"],
  [{ origin }, 415, "unsupported_media_type"],
] as const)("checks Origin and Content-Type on mutations (%j)", async (headers, status, error) => {
  const response = await addCharacter(new Request(origin + "/api/characters", { method: "POST", headers }));
  await expectJson(response, status, { error });
  expect(connectDatabase).not.toHaveBeenCalled();
});

it("lists only the session owner's characters and ignores owner hints for reads and writes", async () => {
  const other = { ...character, id: "2", name: "Other" };
  vi.mocked(characters.listCharacters).mockImplementation(async (_sql, owner) => owner === OWNER_A ? [character] : [other]);
  const foreignHint = OWNER_B;
  const url = origin + `/api/characters?owner=${foreignHint}`;
  const headers = { "owner_id": foreignHint };
  await expectJson(await getCharacters(new Request(url, { headers })), 200, { ok: true, characters: [character] });
  vi.mocked(requireOwner).mockResolvedValue(OWNER_B);
  await expectJson(await getCharacters(request("GET", `/api/characters?ownerId=${OWNER_A}`)), 200, {
    ok: true, characters: [other],
  });
  vi.mocked(requireOwner).mockResolvedValue(OWNER_A);
  vi.mocked(characters.createCharacter).mockResolvedValue(character);
  await expectJson(await addCharacter(new Request(url, {
    method: "POST", headers: { ...headers, origin, "content-type": "application/json" },
    body: JSON.stringify({ name: character.name, ownerId: foreignHint }),
  })), 200, { ok: true, character });
  expect(characters.createCharacter).toHaveBeenCalledExactlyOnceWith(undefined, OWNER_A, character.name);
});

it("uses identical 404 responses for foreign and missing resources and does not edit a foreign entry", async () => {
  vi.mocked(entries.getActiveEntry).mockImplementation(async (_sql, owner, id) =>
    owner === OWNER_B && id === "1" ? entry : null);
  const get = (id: string) => getEntry(request("GET", `/api/entries/${id}`), ctx(id));
  const save = (id: string) => saveEntry(request("PATCH", `/api/entries/${id}`, { expectedVersionId: "7", input }), ctx(id));
  const remove = (id: string) => removeEntry(request("DELETE", `/api/entries/${id}`, {}), ctx(id));
  const rename = (id: string) => renameCharacter(request("PATCH", `/api/characters/${id}`, { name: "New" }), ctx(id));
  vi.mocked(entries.deleteEntry).mockResolvedValue(false);
  vi.mocked(characters.renameCharacter).mockResolvedValue(null);
  for (const handler of [get, save, remove, rename]) {
    const foreign = await handler("1");
    const missing = await handler("9");
    expect(foreign.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(await foreign.text()).toBe(await missing.text());
  }
  expect(entries.editEntry).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
  vi.mocked(requireOwner).mockResolvedValue(OWNER_B);
  await expectJson(await get("1"), 200, { ok: true, entry });
});

it("creates and removes entries and renames characters using the session owner", async () => {
  vi.mocked(entries.createEntry).mockResolvedValue(entry);
  vi.mocked(entries.deleteEntry).mockResolvedValue(true);
  vi.mocked(characters.renameCharacter).mockResolvedValue({ ...character, name: "New" });
  await expectJson(await addEntry(request("POST", "/api/entries", input)), 200, { ok: true, entry });
  await expectJson(await removeEntry(request("DELETE", "/api/entries/1", {}), ctx("1")), 200, { ok: true, removed: true });
  await expectJson(await renameCharacter(request("PATCH", "/api/characters/1", { name: "New" }), ctx("1")), 200, {
    ok: true, character: { ...character, name: "New" },
  });
  expect(entries.createEntry).toHaveBeenCalledExactlyOnceWith(undefined, OWNER_A, input);
  expect(entries.deleteEntry).toHaveBeenCalledExactlyOnceWith(undefined, OWNER_A, "1");
  expect(characters.renameCharacter).toHaveBeenCalledExactlyOnceWith(undefined, OWNER_A, "1", "New");
  expect(vi.mocked(revalidatePath).mock.calls).toEqual([["/register"], ["/register"], ["/register"]]);
});

it("passes the original ID list to the owner-scoped reorder and revalidates only when order changes", async () => {
  vi.mocked(register.reorderCharacters).mockResolvedValue(0);
  vi.mocked(register.reorderEntries).mockResolvedValueOnce(0).mockResolvedValueOnce(1);

  const characterOrder = (ids: string[]) => orderCharacters(request("PUT", "/api/characters/order", { ids }));
  const entryOrder = (ids: string[]) => orderEntries(request("PUT", "/api/entries/order", { ids }));
  await expectJson(await characterOrder(["2"]), 200, { ok: true, changed: 0 });
  await expectJson(await entryOrder(["2"]), 200, { ok: true, changed: 0 });
  expect(revalidatePath).not.toHaveBeenCalled();
  await expectJson(await entryOrder(["1"]), 200, { ok: true, changed: 1 });
  expect(register.reorderCharacters).toHaveBeenCalledExactlyOnceWith(undefined, OWNER_A, ["2"]);
  expect(register.reorderEntries).toHaveBeenNthCalledWith(1, undefined, OWNER_A, ["2"]);
  expect(register.reorderEntries).toHaveBeenNthCalledWith(2, undefined, OWNER_A, ["1"]);
  expect(characters.listCharacters).not.toHaveBeenCalled();
  expect(entries.listEntries).not.toHaveBeenCalled();
  expect(revalidatePath).toHaveBeenCalledExactlyOnceWith("/register");
});

it("preserves paste conflict details and revalidates only a committed paste", async () => {
  vi.mocked(register.commitEntryLines)
    .mockResolvedValueOnce({ entries: [], conflictingLines: [1] })
    .mockResolvedValueOnce({ entries: [entry], conflictingLines: [] });
  const commit = () => commitLines(request("POST", "/api/entry-lines/commit", { text: "Boss/1", defaults }));
  await expectJson(await commit(), 409, {
    field: "title", message: "이미 등록된 제목이 있습니다.", conflictingLines: [1],
  });
  expect(revalidatePath).not.toHaveBeenCalled();
  await expectJson(await commit(), 200, { ok: true, entries: [entry] });
  expect(register.commitEntryLines).toHaveBeenLastCalledWith(undefined, OWNER_A, [{ line: 1, input: expect.any(Object) }], expect.any(Date));
  expect(revalidatePath).toHaveBeenCalledExactlyOnceWith("/register");
});
