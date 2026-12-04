import { afterEach, expect, it, vi } from "vitest";
import { AuthError, getAuth } from "../app/auth/server";
import { GET, POST } from "../app/api/auth/[...path]/route";

vi.mock("../app/auth/server", async (importOriginal) => {
  const original = await importOriginal<typeof import("../app/auth/server")>();
  return { ...original, getAuth: vi.fn() };
});

afterEach(() => vi.unstubAllEnvs());

it("fails closed if auth is unavailable", async () => {
  vi.mocked(getAuth).mockRejectedValueOnce(new AuthError());
  const response = await GET(new Request("http://localhost/api/auth/get-session"), {
    params: Promise.resolve({ path: ["get-session"] }),
  });
  expect(response.status).toBe(503);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
});

it("bypasses the cache on session reads and delegates auth writes unchanged", async () => {
  const context = { params: Promise.resolve({ path: ["get-session"] }) };
  const get = vi.fn<(request: Request) => Promise<Response>>().mockImplementation(async () => Response.json(null));
  const post = vi.fn().mockResolvedValue(Response.json({ success: true }));
  const handler = vi.fn().mockReturnValue({ GET: get, POST: post });
  vi.mocked(getAuth).mockResolvedValue({ handler } as unknown as Awaited<ReturnType<typeof getAuth>>);

  const request = new Request("http://localhost/api/auth/get-session?disableCookieCache=false");
  expect(await (await GET(request, context)).json()).toBeNull();
  expect(new URL(get.mock.calls[0][0].url).searchParams.get("disableCookieCache")).toBe("true");
  const signOut = new Request("http://localhost/api/auth/sign-out", { method: "POST" });
  const signOutContext = { params: Promise.resolve({ path: ["sign-out"] }) };
  await POST(signOut, signOutContext);
  expect(post).toHaveBeenCalledWith(signOut, signOutContext);
  expect(handler).toHaveBeenCalledTimes(1);

  vi.stubEnv("ALLOWED_EMAILS", "t07-test-owner@example.com");
  get.mockResolvedValueOnce(Response.json({ user: { id: "fixture", email: "t07-test-stranger@example.com" } }));
  const denied = await GET(request, context);
  expect(denied.status).toBe(403);
  expect(denied.headers.get("cache-control")).toBe("no-store");
  expect(await denied.json()).toEqual({ error: "forbidden" });

  post.mockResolvedValueOnce(Response.json({ user: { id: "fixture", email: "t07-test-stranger@example.com" } }));
  const refresh = new Request("http://localhost/api/auth/get-session", { method: "POST" });
  const deniedRefresh = await POST(refresh, context);
  expect(deniedRefresh.status).toBe(403);
  expect(await deniedRefresh.json()).toEqual({ error: "forbidden" });
  expect(new URL(post.mock.lastCall![0].url).searchParams.get("disableCookieCache")).toBe("true");

  const session = { user: { id: "fixture", email: "t07-test-owner@example.com" } };
  get.mockResolvedValueOnce(Response.json(session));
  expect(await (await GET(request, context)).json()).toEqual(session);
});

it("blocks signup and verification mail for non-allowlisted addresses before calling Neon Auth", async () => {
  vi.mocked(getAuth).mockClear();
  vi.stubEnv("ALLOWED_EMAILS", "t07-test-owner@example.com");
  for (const endpoint of ["sign-up/email", "email-otp/send-verification-otp"]) {
    const request = new Request(`http://localhost/api/auth/${endpoint}`, {
      method: "POST", body: JSON.stringify({ email: "t07-test-stranger@example.com" }),
    });
    const response = await POST(request, { params: Promise.resolve({ path: endpoint.split("/") }) });
    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "forbidden" });
  }
  expect(getAuth).not.toHaveBeenCalled();
});
