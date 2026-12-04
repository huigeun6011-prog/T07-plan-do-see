import { expect, it, vi } from "vitest";
import { AuthError, getAuth } from "../app/auth/server";
import { GET, POST } from "../app/api/auth/[...path]/route";

vi.mock("../app/auth/server", async (importOriginal) => {
  const original = await importOriginal<typeof import("../app/auth/server")>();
  return { AuthError: original.AuthError, getAuth: vi.fn() };
});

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
  const get = vi.fn<(request: Request) => Promise<Response>>().mockResolvedValue(Response.json(null));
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
});
