import { describe, expect, it } from "vitest";
import type { DayPlanDetail, DayPlanPick } from "../db/day-plan";
import type { WeekPeriod, WeekTodo } from "../db/week";
import type { Segment } from "../lib/day-planner";
import { chipText, pickDone, segmentsFromPicks } from "../lib/ui/day";
import { buildSections, earlierPicks, firstPendingIndex, leadingDoneCount, outsideBosses, planSideDone, plannedTodoIds, preScrollLeft, PRE_SCROLL_PEEK_PX } from "../lib/ui/day-cards";

const pk = (todo: string, character: string, position: number, o: Partial<DayPlanPick> = {}): DayPlanPick => ({
  id: `pick-${todo}`, plan_id: "v", todo_id: todo, position, segment_no: null, must_do: null, is_boss: true, block_no: null, block_level: null,
  planned_units: 1, units_before: 0, planned_minutes: 10, doping: "base", title: todo, character_id: character, miss_reason: null,
  entry_id: null, tags: [], done_n: null, target_count: 1, units_today: 0, ...o,
} as unknown as DayPlanPick);
const ver = (id: string, picks: DayPlanPick[]): DayPlanDetail => ({ plan: { id, budget_minutes: 60 } as DayPlanDetail["plan"], picks });
const td = (id: string, done: boolean, o: Partial<WeekTodo> = {}) => ({ id, target_count: 1, today_done: done, today_units: done ? 1 : 0, ...o }) as WeekTodo;
const period = (groups: { id: string; bosses: WeekTodo[] }[]) => ({ plan: {}, groups: groups.map((g) => ({ character: { id: g.id }, bosses: g.bosses, missions: [], others: [] })) }) as unknown as WeekPeriod;
const segs = (picks: DayPlanPick[]): Segment[] => segmentsFromPicks(picks, () => 0);
const doneOf = (done: Set<string>) => (p: DayPlanPick) => done.has(p.todo_id);

describe("A and C types", () => {
  // v1: A, B planned; A done; C done outside any plan; v2 (current) adds D
  const v1 = ver("v1", [pk("A", "X", 1), pk("B", "Y", 2)]);
  const v2 = ver("v2", [pk("D", "X", 1), pk("B", "Y", 2)]);
  const todos = new Map([["A", td("A", true)], ["B", td("B", false)], ["C", td("C", true)], ["D", td("D", false)]]);
  const weekly = period([{ id: "X", bosses: [todos.get("A")!, todos.get("C")!, todos.get("D")!] }, { id: "Y", bosses: [todos.get("B")!] }]);
  const earlier = earlierPicks([v1, v2], "v2", new Set(["D", "B"]), (id) => todos.get(id));
  const extras = outsideBosses([weekly], plannedTodoIds([v1, v2], v2));

  it("A comes from earlier versions only when done, C from no version", () => {
    expect(earlier.map((p) => p.todo_id)).toEqual(["A"]);
    expect(extras).toEqual([{ todoId: "C", characterId: "X" }]);
  });
  it("section X: A, then D, then the C side; Y keeps B", () => {
    const sections = buildSections(segs(v2.picks), earlier, extras);
    expect(sections.map((s) => s.characterId)).toEqual(["X", "Y"]);
    expect(sections[0].earlier.map((p) => p.todo_id)).toEqual(["A"]);
    expect(sections[0].groups.map((g) => g.id)).toEqual(["D"]);
    expect(sections[0].extras).toEqual(["C"]);
    expect(sections[1].extras).toEqual([]);
  });
  it("an A card whose boss is unchecked drops out", () => {
    expect(earlierPicks([v1, v2], "v2", new Set(["D", "B"]), () => td("A", false))).toEqual([]);
  });
  it("a boss that is only in an earlier version is not C", () => {
    expect(outsideBosses([weekly], plannedTodoIds([v1, v2]))).toEqual([{ todoId: "C", characterId: "X" }]);
  });
  it("missions are never C and units done today decide counters", () => {
    const counter = td("K", false, { target_count: 3, today_units: 1 });
    expect(outsideBosses([period([{ id: "X", bosses: [counter, td("N", false)] }])], new Set())).toEqual([{ todoId: "K", characterId: "X" }]);
  });
  it("C and A cards are not part of the progress count", () => {
    expect(chipText(v2, new Map([["D", td("D", true)]]))).toBe("오늘 60분 · 1/2");
  });
  it("a character with only A cards gets a section before the current ones", () => {
    const sections = buildSections(segs([pk("B", "Y", 1)]), [pk("A", "X", 1)], [{ todoId: "C", characterId: "Z" }]);
    expect(sections.map((s) => s.characterId)).toEqual(["X", "Y", "Z"]);
    expect(sections[0].groups).toEqual([]);
    expect(sections[2].extras).toEqual(["C"]);
  });
  it("history version view: the version's own picks plus the C cards", () => {
    const sections = buildSections(segs(v1.picks), [], extras);
    expect(sections[0].groups.map((g) => g.id)).toEqual(["A"]);
    expect(sections[0].extras).toEqual(["C"]);
    expect(sections[0].earlier).toEqual([]);
  });
});

describe("pre-scroll rule", () => {
  const sections = (done: string[]) => {
    const picks = [pk("a", "X", 1), pk("b", "X", 2), pk("c", "Y", 3), pk("d", "Y", 4)];
    const flags = planSideDone(buildSections(segs(picks), [pk("old", "X", 0)], []), new Map(picks.map((p) => [p.todo_id, p])), doneOf(new Set(["old", ...done])));
    return flags;
  };
  it("leading done cards count up to the first pending one", () => {
    expect(leadingDoneCount(sections(["a", "b"]))).toBe(3);
    expect(firstPendingIndex(sections(["a", "b"]))).toBe(3);
  });
  it("a pending card first, no done card or all done: nothing to skip", () => {
    expect(leadingDoneCount([false, true])).toBe(0);
    expect(leadingDoneCount(sections([]))).toBe(1);
    expect(leadingDoneCount(sections(["a", "b", "c", "d"]))).toBe(0);
    expect(leadingDoneCount([])).toBe(0);
  });
  it("a draft check does not count: only the saved predicate decides", () => {
    const picks = [pk("a", "X", 1, { units_today: 0 })];
    const saved = (p: DayPlanPick) => pickDone(p, td("a", false));
    expect(planSideDone(buildSections(segs(picks)), new Map(picks.map((p) => [p.todo_id, p])), saved)).toEqual([false]);
  });
  it("the offset leaves the peek and never goes negative", () => {
    expect(preScrollLeft(300)).toBe(300 - PRE_SCROLL_PEEK_PX);
    expect(preScrollLeft(10)).toBe(0);
  });
});

describe("history strip extra cards", () => {
  it("render as static done cards: no stopwatch, no live tile", async () => {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { ExtraSnapshotTile, PlanCards } = await import("../app/week/DayPlanCards");
    const todo = { ...td("C", true), title: "계획밖", expected_minutes: 10, kind: "boss", doping: "base", bossImageUrl: null, last_clear: { seconds: 125, minutes: 2 } } as unknown as WeekTodo;
    const html = renderToStaticMarkup(createElement(PlanCards, {
      segments: segs([pk("A", "X", 1)]), names: new Map([["X", "엑스"]]), colors: new Map(), renderTile: () => null,
      extras: [{ todoId: "C", characterId: "X" }], renderExtra: () => createElement(ExtraSnapshotTile, { todo, monthly: false }),
    }));
    expect(html).toContain("pd-hdivider");
    expect(html).toContain("계획밖");
    expect(html).toContain("02:05");
    expect(html).not.toContain("타이머");
    expect(html).not.toContain("pd-timer");
  });
});
