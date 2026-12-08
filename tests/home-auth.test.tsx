import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Home from "../app/page";
import { connectDatabase } from "../db/client";
import { loadRegistration } from "../db/register";
import { loadWeek } from "../db/week";

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock("@neon/auth/next/server", () => ({ createNeonAuth: () => ({ getSession }) }));
vi.mock("../db/client", () => ({ connectDatabase: vi.fn() }));
vi.mock("../db/register", () => ({ loadRegistration: vi.fn() }));
vi.mock("../db/week", () => ({ loadWeek: vi.fn() }));
vi.mock("../app/auth/client", () => ({ authClient: {} }));
vi.mock("../app/week/HomeScreen", () => ({ HomeScreen: () => <p>diary</p> }));

beforeEach(() => {
  vi.clearAllMocks();
  getSession.mockReset().mockResolvedValue({ data: null, error: null });
  vi.stubEnv("NEON_AUTH_BASE_URL", "https://auth.example.invalid/test/auth");
  vi.stubEnv("NEON_AUTH_COOKIE_SECRET", "fake-test-cookie-secret-0123456789");
  vi.stubEnv("ALLOWED_EMAILS", "owner@example.com");
});
afterEach(() => vi.unstubAllEnvs());

it.each([
  ["no session", null],
  ["a stale session", new Error("Cookies can only be modified in a Server Action or Route Handler.")],
])("renders the login form with %s without opening or reading the diary database", async (_scenario, error) => {
  if (error) getSession.mockRejectedValueOnce(error);
  const html = renderToStaticMarkup(await Home({ searchParams: Promise.resolve({ edit: "1" }) }));
  expect(html).toContain("로그인");
  expect(html).toContain('type="password"');
  expect(html).toContain('method="post"');
  expect(html).not.toContain("diary");
  expect(connectDatabase).not.toHaveBeenCalled();
  expect(loadWeek).not.toHaveBeenCalled();
  expect(loadRegistration).not.toHaveBeenCalled();
});

it("renders denied access and sign-out without reading diary data", async () => {
  getSession.mockResolvedValueOnce({ data: { user: { id: "other-user", email: "other@example.com" } } });
  const html = renderToStaticMarkup(await Home({ searchParams: Promise.resolve({}) }));
  expect(html).toContain("접근 권한이 없습니다");
  expect(html).toContain("로그아웃");
  expect(connectDatabase).not.toHaveBeenCalled();
  expect(loadWeek).not.toHaveBeenCalled();
  expect(loadRegistration).not.toHaveBeenCalled();
});

it("shows the image credit on the login and no-access screens", async () => {
  const { CREDIT_TEXT } = await import("../lib/ui/credit-text");
  expect(renderToStaticMarkup(await Home({ searchParams: Promise.resolve({}) }))).toContain(CREDIT_TEXT);
  getSession.mockResolvedValueOnce({ data: { user: { id: "other-user", email: "other@example.com" } } });
  expect(renderToStaticMarkup(await Home({ searchParams: Promise.resolve({}) }))).toContain(CREDIT_TEXT);
});

it("propagates an unexpected session lookup failure", async () => {
  const error = new Error("Unexpected session lookup failure");
  getSession.mockRejectedValueOnce(error);
  await expect(Home({ searchParams: Promise.resolve({}) })).rejects.toBe(error);
  expect(connectDatabase).not.toHaveBeenCalled();
});

it("shows the diary error when an authenticated database connection fails", async () => {
  getSession.mockResolvedValueOnce({ data: { user: { id: "owner", email: "owner@example.com" } } });
  vi.mocked(connectDatabase).mockImplementationOnce(() => { throw new Error("Database unavailable"); });
  const html = renderToStaticMarkup(await Home({ searchParams: Promise.resolve({}) }));
  expect(html).toContain('role="alert"');
  expect(html).not.toContain('type="password"');
});
