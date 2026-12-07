import { afterEach, expect, it, vi } from "vitest";
import { apiRequest } from "../lib/ui/api-client";
import { applyChanges } from "../lib/ui/apply-client";

afterEach(() => vi.unstubAllGlobals());

it("sends JSON for writes and returns the successful result", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ ok: true, changed: 1 }));
  vi.stubGlobal("fetch", fetch);
  await expect(apiRequest<{ changed: number }>("/api/entries/order", "PUT", { ids: ["1"] }))
    .resolves.toEqual({ ok: true, changed: 1 });
  expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/entries/order", {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: '{"ids":["1"]}',
  });
});

it.each([
  new Response(null, { status: 401 }),
  Response.json({ error: "forbidden" }, { status: 403 }),
])("maps session failures to the screen's sign-in failure", async (response) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
  await expect(apiRequest("/api/characters")).resolves.toEqual({
    ok: false, code: "unauthenticated", message: "로그인이 필요합니다.",
  });
});

it.each([
  Response.json({ error: "bad_origin" }, { status: 403 }),
  new Response("Forbidden", { status: 403 }),
  Response.json({ error: "unsupported_media_type" }, { status: 415 }),
])("returns a generic request failure for non-session rejections", async (response) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
  await expect(apiRequest("/api/changes", "POST", {}, "Network failure.")).resolves.toEqual({
    ok: false, message: "요청을 처리하지 못했습니다. 다시 시도하세요.",
  });
});

it("preserves validation and conflict details in screen failures", async () => {
  const errors = [{ line: 2, field: "title", message: "Enter a title." }];
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(Response.json({ field: "text", message: "Enter a title.", errors }, { status: 400 }))
    .mockResolvedValueOnce(Response.json({ field: "title", message: "Duplicate.", conflictingLines: [1] }, { status: 409 })));
  await expect(apiRequest("/api/entry-lines/commit", "POST", {})).resolves.toMatchObject({
    ok: false, field: "text", message: "Enter a title.", errors,
  });
  await expect(apiRequest("/api/entry-lines/commit", "POST", {})).resolves.toMatchObject({
    ok: false, field: "title", message: "Duplicate.", conflictingLines: [1],
  });
});

it("exposes the current day plan on a recoverable conflict and distinguishes a missing retro", async () => {
  const conflict = { ok: true, conflict: true, stored: { plan: { id: "2" }, picks: [] } };
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(Response.json(conflict, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ error: "not_found", field: "plan_id", message: "Missing plan." }, { status: 404 })));
  await expect(apiRequest("/api/day-plan/order", "PUT", {})).resolves.toEqual(conflict);
  await expect(apiRequest("/api/retro/overlay?planId=1")).resolves.toMatchObject({ ok: false, status: 404 });
});

it("returns a generic failure for network errors and non-JSON responses", async () => {
  vi.stubGlobal("fetch", vi.fn()
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce(new Response("Gateway timeout", { status: 504 })));
  for (let attempt = 0; attempt < 2; attempt++) {
    await expect(apiRequest("/api/characters")).resolves.toEqual({
      ok: false, message: "요청을 처리하지 못했습니다. 다시 시도하세요.",
    });
  }
});

it("posts the draft as a batch and preserves the lost-response message", async () => {
  const fetch = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
  vi.stubGlobal("fetch", fetch);
  await expect(applyChanges([])).resolves.toEqual({
    ok: false, message: "서버에 연결하지 못했습니다. 새로고침한 뒤 다시 반영하세요.",
  });
  expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/changes", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: '{"changes":[]}',
  });
});
