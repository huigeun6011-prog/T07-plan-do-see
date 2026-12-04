import { afterEach, expect, it, vi } from "vitest";
import { AuthError, requireOwner } from "../app/auth/server";
import { GET } from "../app/export/route";
import { connectDatabase, type SqlClient } from "../db/client";
import type { ExportSnapshot } from "../db/export";
import { OWNER_B } from "./helpers/owners";

vi.mock("../app/auth/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../app/auth/server")>()),
  requireOwner: vi.fn(),
}));
vi.mock("../db/client", () => ({ connectDatabase: vi.fn() }));

afterEach(() => vi.resetAllMocks());

it("returns uncached 401 JSON before connecting for an unauthenticated export", async () => {
  vi.mocked(requireOwner).mockRejectedValue(new AuthError());
  const response = await GET();
  expect(response.status).toBe(401);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ error: "unauthenticated" });
  expect(connectDatabase).not.toHaveBeenCalled();
});

it("passes the authenticated session owner to the export query", async () => {
  const snapshot: ExportSnapshot = {
    schema: "pds-schema-v2", timezone: "Asia/Seoul", exported_at: new Date().toISOString(),
    tables: { game_character: [], entry: [], plan: [], plan_pick: [], todo: [], run_record: [] },
    retro: [],
  };
  const query = vi.fn<SqlClient["query"]>().mockResolvedValue([{ snapshot }]);
  vi.mocked(requireOwner).mockResolvedValue(OWNER_B);
  vi.mocked(connectDatabase).mockReturnValue(Object.assign(vi.fn<SqlClient>(), {
    query, transaction: vi.fn<SqlClient["transaction"]>(),
  }));
  const response = await GET();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(snapshot);
  expect(query).toHaveBeenCalledExactlyOnceWith(expect.any(String), [expect.any(String), OWNER_B]);
});
