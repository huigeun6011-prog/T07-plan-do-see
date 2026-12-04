import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthError, requireOwner } from "../app/auth/server";
import { createNeonAuth } from "@neon/auth/next/server";

vi.mock("@neon/auth/next/server", () => ({ createNeonAuth: vi.fn() }));

describe("requireOwner", () => {
  const getSession = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("NEON_AUTH_BASE_URL", "https://auth.example.invalid/test/auth");
    vi.stubEnv("NEON_AUTH_COOKIE_SECRET", "fake-test-cookie-secret-0123456789");
    vi.mocked(createNeonAuth).mockReturnValue({ getSession } as unknown as ReturnType<typeof createNeonAuth>);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("takes the owner ID from the SDK session", async () => {
    getSession.mockResolvedValue({ data: { user: { id: "session-user" } }, error: null });
    await expect(requireOwner()).resolves.toBe("session-user");
    expect(createNeonAuth).toHaveBeenCalledExactlyOnceWith({
      baseUrl: "https://auth.example.invalid/test/auth",
      cookies: { secret: "fake-test-cookie-secret-0123456789" },
    });
  });

  it("rejects a missing session user", async () => {
    getSession.mockResolvedValue({ data: null, error: null });
    await expect(requireOwner()).rejects.toBeInstanceOf(AuthError);
  });

  it("fails closed with no runtime auth configuration", async () => {
    vi.stubEnv("NEON_AUTH_BASE_URL", undefined);
    vi.stubEnv("NEON_AUTH_COOKIE_SECRET", undefined);
    await expect(requireOwner()).rejects.toBeInstanceOf(AuthError);
    expect(createNeonAuth).not.toHaveBeenCalled();
  });
});
