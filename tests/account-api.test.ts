import { beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE } from "../app/api/account/route";
import { AuthError, ForbiddenError, getAuth, requireOwner } from "../app/auth/server";
import { createCharacter, listCharacters } from "../db/characters";
import { connectDatabase } from "../db/client";
import { useTestDatabase } from "./helpers/db";
import { OWNER_A } from "./helpers/owners";

vi.mock("../app/auth/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../app/auth/server")>()),
  getAuth: vi.fn(),
  requireOwner: vi.fn(),
}));
vi.mock("../db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../db/client")>()),
  connectDatabase: vi.fn(),
}));

const origin = "https://diary.example";
const confirmed = '{"confirm":"delete my account"}';
const validHeaders = { origin, "content-type": "application/json" };
const zeroCounts = { run_record: 0, plan_pick: 0, todo: 0, plan: 0, entry: 0, game_character: 0 };
const deleteUser = vi.fn();

function request(body = confirmed, headers: HeadersInit = validHeaders) {
  return new Request(origin + "/api/account", { method: "DELETE", headers, body });
}

describe("DELETE /api/account", () => {
  const sql = useTestDatabase();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireOwner).mockResolvedValue(OWNER_A);
    vi.mocked(connectDatabase).mockReturnValue(sql);
    vi.mocked(getAuth).mockResolvedValue({ deleteUser } as unknown as Awaited<ReturnType<typeof getAuth>>);
    deleteUser.mockResolvedValue({ data: { success: true, message: "User deleted" }, error: null });
  });

  it.each(["{}", '{"confirm":"Delete my account"}', '{"confirm":true}', "null", "{", " ",
    '{"confirm":"delete my account","owner_id":"test-owner-b"}'])("rejects invalid confirmation %s", async (body) => {
    const own = await createCharacter(sql, OWNER_A, "Keep this");
    const response = await DELETE(request(body));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ field: "confirm" });
    expect(connectDatabase).not.toHaveBeenCalled();
    expect(deleteUser).not.toHaveBeenCalled();
    await expect(listCharacters(sql, OWNER_A)).resolves.toEqual([own]);
  });

  it.each([
    [new AuthError(), {}, 401, "unauthenticated"],
    [new ForbiddenError(), {}, 403, "forbidden"],
    [null, { "content-type": "application/json" }, 403, "bad_origin"],
    [null, { origin, "content-type": "text/plain" }, 415, "unsupported_media_type"],
  ] as const)("checks auth and request headers before writing (%s)", async (error, headers, status, code) => {
    const own = await createCharacter(sql, OWNER_A, "Keep this");
    if (error) vi.mocked(requireOwner).mockRejectedValueOnce(error);
    const response = await DELETE(request(confirmed, headers));
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: code });
    expect(connectDatabase).not.toHaveBeenCalled();
    expect(deleteUser).not.toHaveBeenCalled();
    await expect(listCharacters(sql, OWNER_A)).resolves.toEqual([own]);
  });

  it("returns deleted counts with no-store and rejects a missing session on the next call", async () => {
    await createCharacter(sql, OWNER_A, "Delete this");
    const response = await DELETE(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ ok: true, deleted: { ...zeroCounts, game_character: 1 } });
    vi.mocked(requireOwner).mockRejectedValueOnce(new AuthError());
    expect((await DELETE(request())).status).toBe(401);
    expect(deleteUser).toHaveBeenCalledExactlyOnceWith();
  });

  it("reports an auth failure after deleting the data and retries with zero diary rows", async () => {
    await createCharacter(sql, OWNER_A, "Delete this");
    deleteUser.mockResolvedValueOnce({ data: null, error: { message: "Upstream details" } });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const failed = await DELETE(request());
      expect(failed.status).toBe(500);
      expect(await failed.json()).toEqual({
        error: "account_delete_incomplete",
        message: "Your diary data is gone. Retry to delete your sign-in account.",
      });
      expect(log).toHaveBeenCalledExactlyOnceWith("Error");
      await expect(listCharacters(sql, OWNER_A)).resolves.toEqual([]);

      const retry = await DELETE(request());
      expect(retry.status).toBe(200);
      expect(await retry.json()).toEqual({ ok: true, deleted: zeroCounts });
      expect(deleteUser).toHaveBeenCalledTimes(2);
    } finally {
      log.mockRestore();
    }
  });
});
