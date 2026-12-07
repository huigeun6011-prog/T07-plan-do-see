import { expect, it } from "vitest";
import config from "../next.config.mjs";

// Keep the runtime CSV readers explicit in the deployment config even when the
// local build happens to discover some of their paths automatically.
it("ships the runtime CSVs with their API functions", () => {
  expect(config.outputFileTracingIncludes).toMatchObject({
    "/api/day": expect.arrayContaining(["./data/doping-items.csv"]),
    "/api/week": expect.arrayContaining(["./data/boss-catalog.csv", "./public/maple/boss-icons/index.csv"]),
    "/api/retro/*": expect.arrayContaining(["./data/job-aliases.csv"]),
  });
});
