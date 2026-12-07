import { expect, it, vi } from "vitest";
import { requireOwner } from "../app/auth/server";
import { connectDatabase } from "../db/client";
import { OWNER_A } from "./helpers/owners";

vi.mock("../app/auth/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../app/auth/server")>()),
  requireOwner: vi.fn(),
}));
vi.mock("../db/client", () => ({ connectDatabase: vi.fn() }));

type Handler = (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;
const routes = import.meta.glob<Record<string, Handler>>(["../app/api/**/route.ts", "!../app/api/auth/**"]);
const mutations = ["POST", "PUT", "PATCH", "DELETE"];

it("rejects a missing Origin in every exported diary mutation before accessing the database", async () => {
  vi.mocked(requireOwner).mockResolvedValue(OWNER_A);
  const checked = new Set<string>();
  for (const [file, loadRoute] of Object.entries(routes)) {
    const route = await loadRoute();
    const path = file.replace("../app", "").replace("/route.ts", "").replace("[id]", "1");
    for (const method of mutations) {
      const handler = route[method];
      if (!handler) continue;
      checked.add(method);
      const response = await handler(new Request("https://diary.example" + path, {
        method, headers: { "content-type": "application/json" }, body: "{}",
      }), { params: Promise.resolve({ id: "1" }) });
      expect(response.status, `${method} ${path}`).toBe(403);
      expect(response.headers.get("cache-control"), `${method} ${path}`).toBe("no-store");
      expect(await response.json(), `${method} ${path}`).toEqual({ error: "bad_origin" });
    }
  }
  expect(checked).toEqual(new Set(mutations));
  expect(connectDatabase).not.toHaveBeenCalled();
});
