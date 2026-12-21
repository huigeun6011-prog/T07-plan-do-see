import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// The lifted copy is rendered outside the row, so it only keeps the tile's spacing when it has the tile's own class.
it("day plan drag overlay uses the same class as the in-place tile", () => {
  const src = readFileSync("app/week/DayPlanCards.tsx", "utf8");
  expect(src).toContain('liftClass="pd-hrun"');
  expect(src).toContain('className="pd-hrun pd-daydrag"');
});
