import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import Observation from "../app/observation/page";
import { AuthError, ForbiddenError, requireOwner } from "../app/auth/server";
import { connectDatabase } from "../db/client";
import { loadObservation } from "../db/observation";
import { OBSERVATION_RANGE } from "../lib/observation/record";
import { OWNER_A } from "./helpers/owners";

vi.mock("../app/auth/server", { spy: true });
vi.mock("../app/auth/client", () => ({ authClient: {} }));
vi.mock("../db/client", () => ({ connectDatabase: vi.fn() }));
vi.mock("../db/observation", () => ({ loadObservation: vi.fn() }));

beforeEach(() => vi.clearAllMocks());

it.each([
  [new AuthError(), 'type="password"'],
  [new ForbiddenError(), "접근 권한이 없습니다"],
])("renders the auth result for %s without opening the database", async (error, expected) => {
  vi.mocked(requireOwner).mockRejectedValueOnce(error);
  const html = renderToStaticMarkup(await Observation({ searchParams: Promise.resolve({}) }));
  expect(html).toContain(expected);
  expect(connectDatabase).not.toHaveBeenCalled();
  expect(loadObservation).not.toHaveBeenCalled();
});

it("loads the authenticated owner's range and renders the manual and empty-day results", async () => {
  vi.mocked(requireOwner).mockResolvedValueOnce(OWNER_A);
  vi.mocked(loadObservation).mockResolvedValueOnce({ versions: [], picks: [], runs: [] });
  const html = renderToStaticMarkup(await Observation({ searchParams: Promise.resolve({ from: ["invalid"] }) }));
  expect(requireOwner).toHaveBeenCalledWith({ refreshSession: false });
  expect(loadObservation).toHaveBeenCalledWith(vi.mocked(connectDatabase).mock.results[0].value, OWNER_A, OBSERVATION_RANGE);
  for (const value of ["영상으로 측정", "묶음 1", "수동", "산출 불가", "37.3"]) expect(html).toContain(value);
});
