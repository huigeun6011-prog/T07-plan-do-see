import { describe, expect, it } from "vitest";
import { buildWeekSummary } from "../lib/week-summary";
import { bar, characterTime, cubeSections, inner, pct, remainingMeso, remainingMinutes, ringOffset, RING_C, ticks } from "../lib/ui/summary-chart";

describe("bars", () => {
  it("scales and keeps a minimum for non-zero values", () => {
    expect(bar(2.5, 5)).toEqual({ width: "50%" });
    expect(bar(0.05, 5)).toEqual({ width: "1%" }); // exactly proportional: no minimum length
    expect(bar(0, 5)).toEqual({ width: "0%" });
    expect(bar(9, 5).width).toBe("100%");
    expect(bar(1, 0).width).toBe("0%");
    expect(inner(0, 10)).toEqual({ width: "0%" });
    expect(inner(5, 10).width).toBe("50%");
  });
  it("ticks", () => {
    expect(ticks(30)).toEqual([0, 15, 30]);
    expect(ticks(30, true)).toEqual([30, 15, 0]);
  });
});

describe("ring", () => {
  it("offset", () => {
    expect(ringOffset(0)).toBeCloseTo(RING_C);
    expect(ringOffset(1)).toBe(0);
    expect(pct(1, 4)).toBe(0.25);
    expect(pct(1, 0)).toBe(0);
  });
  it("remaining minutes never negative", () => expect(remainingMinutes({ totalMinutes: 10, doneMinutes: 12 })).toBe(0));
  it("remaining meso never negative", () => {
    expect(remainingMeso({ confirmedMeso: 100e8, earnedMeso: 40e8 })).toBe(60e8);
    expect(remainingMeso({ confirmedMeso: 100e8, earnedMeso: 120e8 })).toBe(0);
  });
});

describe("cube sections", () => {
  it("divider only between non-empty sections", () => {
    expect(cubeSections({ gold: 0, silver: 0, bronze: 5 }).map((s) => s.divider)).toEqual([false, false, false]);
    expect(cubeSections({ gold: 1, silver: 0, bronze: 3 }).map((s) => s.divider)).toEqual([false, false, true]);
    expect(cubeSections({ gold: 1, silver: 1, bronze: 2 })[2].width).toBe("50%");
  });
});

import { defaultCharacterColor } from "../lib/ui/boss-cell";
import { colorsByPosition } from "../lib/ui/summary-chart";
it("colorsByPosition: own color wins, else the pastel of the position", () => {
  const m = colorsByPosition([{ id: "a", color: null }, { id: "b", color: "#123456" }, { id: "c", color: null }]);
  expect(m.get("a")).toBe(defaultCharacterColor(0));
  expect(m.get("b")).toBe("#123456");
  expect(m.get("c")).toBe(defaultCharacterColor(2));
});

import { allCharacterColors } from "../lib/ui/summary-chart";
it("allCharacterColors counts every character, also one that has only monthly items", () => {
  const m = allCharacterColors([{ id: "a", color: null }, { id: "monthlyOnly", color: "#abcdef" }, { id: "c", color: null }]);
  expect(m.get("monthlyOnly")).toBe("#abcdef");
  expect(m.get("c")).toBe(defaultCharacterColor(2)); // position among ALL characters, not among the weekly ones
});

describe("card header time", () => {
  const item = (period: "w" | "m", minutes: number, done: boolean) => ({
    period, characterId: "c1", characterName: "A", characterColor: null, entry_id: `${period}${minutes}`, meso: 0, cubes: { gold: 0, silver: 0, bronze: 0 },
    target_count: 1, done_n: done ? 1 : 0, expected_minutes: minutes, is_done: done,
  });
  it("splits the remaining time by period and gives the done share", () => {
    const s = buildWeekSummary([item("w", 30, true), item("w", 30, false), item("m", 20, false)]);
    expect(characterTime(s, "c1")).toEqual({ weekly: 30, monthly: 20, totalWeekly: 60, totalMonthly: 20, hasMonthly: true, percent: 38 });
  });
  it("0 minutes left reads as fully done; a character with no monthly item has no monthly badge", () => {
    const s = buildWeekSummary([item("w", 30, true)]);
    expect(characterTime(s, "c1")).toEqual({ weekly: 0, monthly: 0, totalWeekly: 30, totalMonthly: 0, hasMonthly: false, percent: 100 });
  });
});
