import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import Home from "../app/page";
import { AuthError, ForbiddenError, requireOwner } from "../app/auth/server";
import { connectDatabase } from "../db/client";
import { loadRegistration } from "../db/register";
import { loadWeek } from "../db/week";

vi.mock("../app/auth/server", () => ({
  AuthError: class extends Error {},
  ForbiddenError: class extends Error {},
  requireOwner: vi.fn(),
}));
vi.mock("../db/client", () => ({ connectDatabase: vi.fn() }));
vi.mock("../db/register", () => ({ loadRegistration: vi.fn() }));
vi.mock("../db/week", () => ({ loadWeek: vi.fn() }));
vi.mock("../app/auth/client", () => ({ authClient: {} }));
vi.mock("../app/week/HomeScreen", () => ({ HomeScreen: () => <p>diary</p> }));

it("renders the login form without opening or reading the diary database", async () => {
  vi.mocked(requireOwner).mockRejectedValueOnce(new AuthError());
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
  vi.mocked(requireOwner).mockRejectedValueOnce(new ForbiddenError());
  const html = renderToStaticMarkup(await Home({ searchParams: Promise.resolve({}) }));
  expect(html).toContain("접근 권한이 없습니다");
  expect(html).toContain("로그아웃");
  expect(connectDatabase).not.toHaveBeenCalled();
  expect(loadWeek).not.toHaveBeenCalled();
  expect(loadRegistration).not.toHaveBeenCalled();
});

it("shows the image credit on the login and no-access screens", async () => {
  const { CREDIT_TEXT } = await import("../lib/ui/credit-text");
  vi.mocked(requireOwner).mockRejectedValueOnce(new AuthError());
  expect(renderToStaticMarkup(await Home({ searchParams: Promise.resolve({}) }))).toContain(CREDIT_TEXT);
  vi.mocked(requireOwner).mockRejectedValueOnce(new ForbiddenError());
  expect(renderToStaticMarkup(await Home({ searchParams: Promise.resolve({}) }))).toContain(CREDIT_TEXT);
});
