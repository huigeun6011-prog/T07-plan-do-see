import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createNeonAuth } from "@neon/auth/next/server";

vi.mock("@neon/auth/next/server", () => ({ createNeonAuth: vi.fn() }));

describe("requireOwner", () => {
  const getSession = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.stubEnv("NEON_AUTH_BASE_URL", "https://auth.example.invalid/test/auth");
    vi.stubEnv("NEON_AUTH_COOKIE_SECRET", "fake-test-cookie-secret-0123456789");
    vi.stubEnv("ALLOWED_EMAILS", " , other@example.com, T07-TEST-OWNER@example.com ");
    vi.mocked(createNeonAuth).mockReturnValue({ getSession } as unknown as ReturnType<typeof createNeonAuth>);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("takes the owner ID from the SDK session", async () => {
    const { requireOwner } = await import("../app/auth/server");
    getSession.mockResolvedValue({
      data: { user: { id: "session-user", email: "t07-test-owner@EXAMPLE.COM" } }, error: null,
    });
    await expect(requireOwner()).resolves.toBe("session-user");
    await expect(requireOwner()).resolves.toBe("session-user");
    expect(getSession).toHaveBeenCalledTimes(2);
    expect(getSession).toHaveBeenNthCalledWith(1, { query: { disableCookieCache: "true" } });
    expect(getSession).toHaveBeenNthCalledWith(2, { query: { disableCookieCache: "true" } });
    expect(createNeonAuth).toHaveBeenCalledExactlyOnceWith({
      baseUrl: "https://auth.example.invalid/test/auth",
      cookies: { secret: "fake-test-cookie-secret-0123456789" },
      logLevel: "silent",
    });
  });

  it("rejects a missing session user", async () => {
    const { AuthError, requireOwner } = await import("../app/auth/server");
    getSession.mockResolvedValue({ data: null, error: null });
    await expect(requireOwner()).rejects.toBeInstanceOf(AuthError);
  });

  it.each([undefined, "", " , ", "prefix-t07-test-owner@example.com"])(
    "denies an owner when the allowlist is %s",
    async (allowed) => {
      const { ForbiddenError, requireOwner } = await import("../app/auth/server");
      vi.stubEnv("ALLOWED_EMAILS", allowed);
      getSession.mockResolvedValue({
        data: { user: { id: "session-user", email: "t07-test-owner@example.com" } }, error: null,
      });
      await expect(requireOwner()).rejects.toBeInstanceOf(ForbiddenError);
    },
  );

  it("fails closed with no runtime auth configuration", async () => {
    const { AuthError, requireOwner } = await import("../app/auth/server");
    vi.stubEnv("NEON_AUTH_BASE_URL", undefined);
    vi.stubEnv("NEON_AUTH_COOKIE_SECRET", undefined);
    await expect(requireOwner()).rejects.toBeInstanceOf(AuthError);
    expect(createNeonAuth).not.toHaveBeenCalled();
  });
});
