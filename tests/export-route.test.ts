import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createNeonAuth } from "@neon/auth/next/server";
import { GET } from "../app/export/route";
import { connectDatabase, type SqlClient } from "../db/client";
import type { ExportSnapshot } from "../db/export";
import { OWNER_B } from "./helpers/owners";

vi.mock("@neon/auth/next/server", () => ({ createNeonAuth: vi.fn() }));
vi.mock("../db/client", () => ({ connectDatabase: vi.fn() }));

const getSession = vi.fn();
beforeEach(() => {
  vi.stubEnv("NEON_AUTH_BASE_URL", "https://auth.example.invalid/test/auth");
  vi.stubEnv("NEON_AUTH_COOKIE_SECRET", "fake-test-cookie-secret-0123456789");
  vi.stubEnv("ALLOWED_EMAILS", "t07-test-owner@example.com");
  vi.mocked(createNeonAuth).mockReturnValue({ getSession } as unknown as ReturnType<typeof createNeonAuth>);
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

it("returns uncached 401 JSON before connecting for an unauthenticated export", async () => {
  getSession.mockResolvedValue({ data: null });
  const response = await GET();
  expect(response.status).toBe(401);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ error: "unauthenticated" });
  expect(connectDatabase).not.toHaveBeenCalled();
});

it("returns uncached 403 JSON before connecting for a signed-in stranger", async () => {
  getSession.mockResolvedValue({ data: { user: { id: OWNER_B, email: "t07-test-stranger@example.com" } } });
  const response = await GET();
  expect(response.status).toBe(403);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ error: "forbidden" });
  expect(connectDatabase).not.toHaveBeenCalled();
});

it("passes the authenticated session owner to the export query", async () => {
  const snapshot: ExportSnapshot = {
    schema: "pds-schema-v2", timezone: "Asia/Seoul", exported_at: new Date().toISOString(),
    tables: { game_character: [], entry: [], plan: [], plan_pick: [], todo: [], run_record: [] },
    retro: [],
  };
  const query = vi.fn<SqlClient["query"]>().mockResolvedValue([{ snapshot }]);
  getSession.mockResolvedValue({ data: { user: { id: OWNER_B, email: "t07-test-owner@example.com" } } });
  vi.mocked(connectDatabase).mockReturnValue(Object.assign(vi.fn<SqlClient>(), {
    query, transaction: vi.fn<SqlClient["transaction"]>(),
  }));
  const response = await GET();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(snapshot);
  expect(query).toHaveBeenCalledExactlyOnceWith(expect.any(String), [expect.any(String), OWNER_B]);
});
