import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { arrange, arrangeWithMustDos, mustDoCandidates, recommend, recommendWithMustDos, segmentParts, simulate, type Plan, type Run, type Segment } from "../lib/day-planner";
import { recommendationBudgetUsed } from "../lib/day-planner/recommend";
import { parseDopingItems, type DopingItem } from "../lib/doping-items";
import { DAY_PLAN } from "../lib/limits";

const realItems = parseDopingItems(readFileSync(new URL("../data/doping-items.csv", import.meta.url), "utf8"));
const MESO_PER_EOK = 100_000_000;

function run(todoId: string, characterId: string, level: Run["level"], unitMinutes: number, mesoPerUnit: number, extra: Partial<Run> = {}): Run {
  return { todoId, characterId, level, unitMinutes, mesoPerUnit, units: 1, ...extra };
}

const example = [
  run("가1", "가", 3, 15, 4.9 * MESO_PER_EOK),
  run("가2", "가", 3, 10, 6.0 * MESO_PER_EOK),
  run("가3", "가", 2, 5, 1.3 * MESO_PER_EOK, { title: "Five-minute boss" }),
  run("가4", "가", 3, 20, 3.0 * MESO_PER_EOK),
  run("나1", "나", 2, 10, 2.0 * MESO_PER_EOK),
  run("나2", "나", 1, 5, 0.4 * MESO_PER_EOK),
  run("나3", "나", 2, 15, 3.2 * MESO_PER_EOK),
];

function item(name: string, level: DopingItem["level"], durationMinutes: number | null): DopingItem {
  return { name, level, durationMinutes, icon: "", note: "", row: 0 };
}

function picked(plan: Plan) {
  return plan.segments.flatMap((segment) => segmentParts(segment).flatMap((part) => part.runs.map((run) => run.todoId)));
}

it("keeps the recommendation together when a manual addition would separate its first and last pins", () => {
  const runs = [
    run("first", "a", 1, 5, 1, { kind: "boss" }),
    run("same", "a", 1, 5, 10, { kind: "boss" }),
    run("last", "a", 2, 6, 1, { kind: "boss", units: 2 }),
    run("expensive", "b", 1, 5, 1000, { kind: "boss" }),
  ];
  const mustDos = { first: "first", last: "last" } as const;
  const result = recommendWithMustDos(runs, [], 30, mustDos);
  if (!result.ok) throw new Error("Expected a recommendation");
  expect(result.plan.segments.map((segment) => segment.characterId)).toEqual(["a"]);
  expect(picked(result.plan)).toEqual(["first", "same", "last"]);
  expect(result.plan).toMatchObject({ minutes: 22, transitionMinutes: 1 });
  expect(arrangeWithMustDos(runs, runs, [], 30, mustDos)).toMatchObject({
    ok: false, pinConflict: { characterIds: ["a", "b"] },
  });
});

it.each(["first", "last"] as const)("chooses only one optional carrier for multiple %s-pinned characters", (position) => {
  const runs = [
    run("a-pin", "a", 1, 5, 1, { kind: "boss" }),
    run("b-pin", "b", 1, 5, 1, { kind: "boss" }),
    run("a-option", "a", 1, 5, 10, { kind: "boss" }),
    run("b-option", "b", 1, 5, 20, { kind: "boss" }),
  ];
  const pins = { "a-pin": position, "b-pin": position };
  const result = recommendWithMustDos(runs, [], 25, pins);
  if (!result.ok) throw new Error("Expected a recommendation");
  expect(picked(result.plan)).toEqual(position === "first"
    ? ["a-pin", "b-pin", "b-option"]
    : ["b-option", "b-pin", "a-pin"]);
  expect(arrangeWithMustDos(runs, runs, [], 25, pins)).toMatchObject({
    ok: false, pinConflict: { characterIds: ["a", "b"] },
  });
});

it("rejects two characters with both extremes, but allows first-only and last-only visits around one spanning visit", () => {
  const runs = ["a", "b"].flatMap((characterId) => ["first", "last"].map((pin) =>
    run(`${characterId}-${pin}`, characterId, 1, 5, 1, { kind: "boss" })));
  const both = { "a-first": "first", "a-last": "last", "b-first": "first", "b-last": "last" } as const;
  expect(recommendWithMustDos(runs, [], 30, both)).toMatchObject({
    ok: false, pinConflict: { characterIds: ["a", "b"] },
  });
  const result = arrangeWithMustDos(runs, [], [], 30,
    { "b-first": "first", "a-first": "first", "a-last": "last" });
  if (!result.ok) throw new Error("Expected a plan");
  expect(picked(result.plan)).toEqual(["b-first", "a-first", "a-last"]);
});

it("keeps partial no-pin recommendations for counted bosses and batches just the selected units", () => {
  const counted = run("recurring", "a", 2, 15, 10, { kind: "boss", units: 3 });
  const plan = recommend([counted], [], 30);
  expect(plan.minutes).toBe(30);
  expect(plan.segments[0].blocks[0].runs).toMatchObject([{ todoId: "recurring", batchUnits: 2, unitMinutes: 30 }]);
});

it("keeps a qualified counted block beside another block and skips a batch that cannot qualify", () => {
  const plan = recommend([
    run("full", "a", 3, 24, 1),
    run("recurring", "a", 2, 12, 1, { kind: "boss", units: 2 }),
    run("underfilled", "b", 2, 18, 1, { kind: "boss", units: 2 }),
  ], [], 60);
  expect(plan.minutes).toBe(48);
  expect(plan.segments[0].blocks).toMatchObject([
    { level: 3, minutes: 24, blockCount: 1, fill: 0.8, underfilled: false },
    {
      level: 2, minutes: 24, capacityMinutes: 30, blockCount: 1, fill: 0.8, underfilled: false,
      runs: [{ todoId: "recurring", batchUnits: 2, unitMinutes: 24 }],
    },
  ]);
  expect(plan.warnings).toEqual([]);
});

it("leaves a second counted unit out if batching it would underfill the new blocks", () => {
  const plan = recommend([
    run("recurring", "a", 2, 16, 1, { kind: "boss", units: 2 }),
    run("short-1", "a", 2, 8, 1), run("short-2", "a", 2, 8, 1),
  ], [], 48);
  expect(plan).toMatchObject({ minutes: 24, warnings: [] });
  expect(picked(plan)).toEqual(["recurring", "short-1"]);
  expect(plan.segments[0].blocks).toMatchObject([{ minutes: 24, fill: 0.8 }]);
});

function timeline(segment: Segment, items: readonly DopingItem[]) {
  const byMinute: Record<number, string[]> = {};
  for (const step of simulate(segment, items)) (byMinute[step.minute] ??= []).push(step.item.name);
  return byMinute;
}

it("opens the longer full-doping boss in the worked example and derives all drinks from the table", () => {
  const plan = recommend(example, realItems, 60);
  expect(plan).toMatchObject({ minutes: 60, transitionMinutes: 2 });
  expect(plan.meso).toBe(1_460_000_000);
  expect(plan.warnings).toEqual([]);
  expect(plan.segments.map((segment) => [
    segment.characterId, segment.startMinute, segment.blocks[0].level, segment.blocks[0].minutes,
  ])).toEqual([["가", 0, 3, 30], ["나", 31, 2, 25]]);
  expect(picked(plan)).toEqual(["가4", "가2", "나3", "나1", "나2"]);
  const initialCollector = [
    "챔피언의 가호", "콜렉터의 영약", "영웅의 메아리", "명예의 영약", "전설의 영웅 비약", "세이람의 영약",
    "반짝이는 빨간 별", "유니온의 힘", "VIP 버프 능력치",
  ];
  expect(timeline(plan.segments[0], realItems)).toEqual({
    0: [
      "달콤한 붕어빵 뿌리기", "챔피언의 가호", "콜렉터의 영약", "향상된 10단계 물약", "고급 무기 제련",
      "익스트림 레드", "영웅의 메아리", "명예의 영약", "전설의 영웅 비약", "마슈르의 선물 기상효과",
      "MVP 슈퍼파워", "세이람의 영약", "반짝이는 빨간 별", "유니온의 힘", "VIP 버프 능력치",
    ],
    8: ["콜렉터의 영약"],
    15: ["세이람의 영약"],
    16: ["콜렉터의 영약"],
    24: ["콜렉터의 영약"],
  });
  expect(timeline(plan.segments[1], realItems)).toEqual({
    31: initialCollector,
    39: ["콜렉터의 영약"],
    46: ["세이람의 영약"],
    47: ["콜렉터의 영약"],
    55: ["콜렉터의 영약"],
  });
  expect(recommend(example, realItems, 60)).toEqual(plan);
});

it("fills the longest opener at 25, uses a free boss and hunting at 20, and names the shortest boss at 3", () => {
  const hunting = run("hunt", "나", "base", 5, 0, { units: 4, kind: "mission" });
  const at25 = recommend(example, realItems, 25);
  expect(picked(at25)).toEqual(["가4", "가3"]);
  expect(at25).toMatchObject({ minutes: 25, meso: 430_000_000, warnings: [] });
  expect(at25.segments[0].blocks[0].fill).toBe(25 / 30);

  const at20 = recommend([...example, hunting], realItems, 20);
  expect(picked(at20)).toEqual(["hunt", "hunt", "hunt", "나2"]);
  expect(at20).toMatchObject({ minutes: 20, meso: 40_000_000, warnings: [] });
  expect(at20.segments[0].blocks).toEqual([]);
  expect(recommend(example, realItems, 3)).toEqual({
    minutes: 0, transitionMinutes: 0, meso: 0, segments: [],
    warnings: [{ kind: "shortest-run", title: "Five-minute boss", minutes: 5 }],
  });
});

it.each([[10, 20], [13, 17]])("fits %i + %i registered minutes in one block and displays 31", (first, second) => {
  const runs = [run("a", "hero", 2, first, 1), run("b", "hero", 2, second, 1)];
  for (const plan of [arrange(runs, []), recommend(runs, [], 30)]) {
    expect(plan.minutes + plan.transitionMinutes).toBe(31);
    expect(plan.segments[0]).toMatchObject({ minutes: 30, transitionMinutes: 1, slackMinutes: 1 });
    expect(plan.segments[0].blocks).toEqual([
      expect.objectContaining({ minutes: 30, transitionMinutes: 1, slackMinutes: 1, capacityMinutes: 30, fill: 1 }),
    ]);
  }
});

it("allows 30 minutes for a single boss and excludes missions from the boss count", () => {
  const solo = recommend([run("solo", "a", 3, 30, 1)], [], 30);
  expect(solo.segments[0].blocks[0]).toMatchObject({ minutes: 30, capacityMinutes: 30, blockCount: 1, fill: 1 });

  const mixed = recommend([
    run("opener", "a", 3, 20, 1), run("boss", "a", 3, 5, 1),
    run("mission", "a", 3, 5, 0, { kind: "mission" }),
    run("extra-boss", "a", 3, 5, 1),
  ], [], 30);
  expect(mixed.segments[0].blocks[0]).toMatchObject({
    minutes: 30, capacityMinutes: 30, fill: 1,
    runs: [{ todoId: "opener" }, { todoId: "boss" }, { todoId: "mission" }],
  });
});

it("counts all selected units of one boss when applying the recommendation cap", () => {
  const boss = { kind: "boss", units: 3 } as const;
  const counted = run("counted", "a", 3, 8, 1, boss);
  const lower = run("lower", "a", 1, 5, 1);
  const plan = recommend([counted, lower], [], 30);
  expect(plan.segments[0].blocks[0]).toMatchObject({
    minutes: 29, capacityMinutes: 29, blockCount: 1, fill: 1,
    runs: [{ todoId: "counted", batchUnits: 3 }, { todoId: "lower" }],
  });

  const longer = run("counted", "a", 1, 10, 1, boss);
  const free = recommend([longer], [], 30);
  expect(free.minutes).toBe(20);
  expect(free.segments[0].freeRuns).toMatchObject([{ todoId: "counted", batchUnits: 2 }]);
  expect(recommendWithMustDos([longer], [], 30, { counted: "any" }))
    .toEqual({ ok: false, unavailableTodoIds: ["counted"] });
});

it("adds zero after a lone boss and three gaps within a four-boss block", () => {
  const runs = [
    run("solo", "hero", 3, 30, 1),
    ...Array.from({ length: 4 }, (_, index) => run(`group-${index}`, "hero", 2, 7, 1)),
  ];
  const plan = arrange(runs, []);
  const [solo, group] = plan.segments[0].blocks;
  expect(solo.minutes + solo.transitionMinutes).toBe(30);
  expect(solo.slackMinutes).toBe(0);
  expect(group).toMatchObject({ minutes: 28, transitionMinutes: 3, slackMinutes: 3 });
  expect(plan).toMatchObject({ minutes: 58, transitionMinutes: 3 });
});

it("counts consecutive free bosses and resets at a mission or character switch", () => {
  const plan = arrange([
    run("a", "hero", 1, 5, 1), run("b", "hero", 1, 5, 1),
    run("c", "hero", 1, 5, 0, { kind: "mission", units: 2 }),
    run("d", "hero", 1, 5, 1), run("a", "other", 1, 5, 1),
  ], []);
  expect(plan.segments).toMatchObject([
    { startMinute: 0, minutes: 25, transitionMinutes: 1, slackMinutes: 1 },
    { startMinute: 26 + DAY_PLAN.SWITCH_MINUTES, minutes: 5, transitionMinutes: 0, slackMinutes: 0 },
  ]);
});

it("uses grouped knapsack when everything is free of doping, prefers the longer boss at equal minutes and excludes completed units", () => {
  const runs = [
    run("expensive", "a", "base", 10, 50),
    run("value-a", "a", "쌀먹", 5, 30),
    run("value-b", "b", 1, 5, 30),
    run("completed", "b", 1, 1, 100, { units: 0 }),
  ];
  const plan = recommend(runs, realItems, 10);
  expect(picked(plan)).toEqual(["expensive"]);
  expect(plan).toMatchObject({ minutes: 10, meso: 50 });
  for (const segment of plan.segments) {
    expect(segment.blocks).toEqual([]);
    expect(simulate(segment, realItems)).toEqual([]);
  }
});

it("uses the 80% threshold and an indivisible series of blocks for a long boss", () => {
  const runs = [run("long", "a", 3, 48, 100), run("too-short-for-chain", "b", 2, 31, 125)];
  const plan = recommend(runs, realItems, 60);
  expect(picked(plan)).toEqual(["long"]);
  expect(plan).toMatchObject({ minutes: 48, meso: 100, warnings: [] });
  expect(plan.segments[0].blocks[0]).toMatchObject({ capacityMinutes: 60, blockCount: 2, fill: 0.8, underfilled: false });
  const drinks = simulate(plan.segments[0], realItems);
  const moments = (name: string) => drinks.filter((drink) => drink.item.name === name).map((drink) => drink.minute);
  expect(moments("고급 무기 제련")).toEqual([0, 30]);
  expect(moments("전설의 영웅 비약")).toEqual([0]);
  expect(moments("영웅의 메아리")).toEqual([0]);
  expect(drinks.some((drink) => drink.item.level === "안함")).toBe(false);
});

it("keeps a long boss in its own chain and uses free bosses to fill its final block", () => {
  const buff = item("full", "풀도핑", 30);
  const plan = recommend([
    run("long", "a", 3, 42, 1), run("other-full", "a", 3, 6, 1000),
    run("free", "a", 1, 18, 1),
  ], [buff], 60);
  expect(picked(plan)).toEqual(["long", "free"]);
  expect(plan).toMatchObject({ minutes: 60, warnings: [] });
  expect(plan.segments[0].blocks).toMatchObject([
    { level: 3, minutes: 60, capacityMinutes: 60, blockCount: 2, fill: 1, underfilled: false },
  ]);
  expect(simulate(plan.segments[0], [buff]).map((step) => step.minute)).toEqual([0, 30]);
});

it("lets a paid low boss fill a block but keeps counter units out of it and assigns the smallest remaining counter first", () => {
  const runs = [
    run("high", "a", 2, 20, 100),
    run("low", "a", 1, 4, 1),
    run("large", "a", 1, 4, 0, { units: 5, kind: "mission" }),
    run("small", "a", 1, 4, 0, { units: 1, kind: "mission" }),
    run("zero-boss", "a", 1, 2, 0),
  ];
  const plan = recommend(runs, [], 31);
  expect(plan.segments[0].blocks[0].runs.map((entry) => entry.todoId)).toEqual(["high", "low", "zero-boss"]);
  expect(plan.segments[0].freeRuns.map((entry) => entry.todoId)).toEqual(["small"]);
  expect(plan).toMatchObject({ minutes: 30, meso: 101 });
  const withoutBlock = recommend(runs.filter((entry) => entry.todoId !== "low"), [], 24);
  expect(picked(withoutBlock)).toEqual(["large", "large", "large", "large", "small", "zero-boss"]);
  expect(withoutBlock.segments[0].blocks).toEqual([]);
  expect(withoutBlock.warnings).toEqual([]);
});

it("uses the remaining budget for counters only after blocks and free bosses", () => {
  const plan = recommend([
    run("high", "a", 3, 24, 1), run("block-free", "a", 1, 6, 1),
    run("free", "b", 1, 9, 1), run("too-long", "c", 1, 17, 1000),
    run("a-large-counter", "a", 1, 4, 0, { units: 5, kind: "mission" }),
    run("z-small-counter", "a", 1, 4, 0, { units: 2, kind: "mission" }),
  ], [], 44);
  expect(plan).toMatchObject({ minutes: 43, warnings: [] });
  expect(plan.segments[0].blocks[0].runs.map((entry) => entry.todoId)).toEqual(["high", "block-free"]);
  expect(plan.segments.flatMap((segment) => segment.freeRuns.map((entry) => entry.todoId)))
    .toEqual(["z-small-counter", "free"]);
});

it.each(["풀도핑", "콜렉터"] as const)("fills a full block with a %s mission before free bosses", (level) => {
  const boss = run("boss", "a", "풀도핑", 20, 100, { kind: "boss" });
  const mission = run("mission", "a", level, 10, 0, { kind: "mission" });
  const runs = [mission, boss];
  if (level === "풀도핑") runs.push(run("free", "a", "쌀먹", 10, 1000));
  const plan = recommend(runs, [], 30);
  expect(picked(plan)).toEqual(["boss", "mission"]);
  expect(plan.segments[0].blocks).toMatchObject([{ level: 3, minutes: 30, capacityMinutes: 30 }]);
  expect(plan).toMatchObject({ minutes: 30, meso: 100, warnings: [] });
  expect(recommend(runs, [], 30)).toEqual(plan);
  expect(recommend(runs, [], 29).minutes).toBeLessThanOrEqual(29);
});

it("breaks same-level filler ties by todo order even when a boss pays more", () => {
  const plan = recommend([
    run("opener", "a", 3, 20, 100),
    run("b-boss", "a", 3, 10, 1000),
    run("a-mission", "a", 3, 10, 0, { kind: "mission" }),
  ], [], 30);
  expect(picked(plan)).toEqual(["opener", "a-mission"]);
});

it("chooses the fullest subset when a leveled counter adds many candidates", () => {
  const plan = recommend([
    run("boss", "a", 3, 18, 100),
    run("short", "a", 3, 6, 0, { kind: "mission", units: DAY_PLAN.MAX_RECOMMEND_RUNS }),
    run("long", "a", 3, 8, 0, { kind: "mission" }),
  ], [], 30);
  expect(plan.segments[0].blocks[0]).toMatchObject({
    minutes: 30, runs: [{ todoId: "boss" }, { todoId: "short", batchUnits: 2 }],
  });
});

it("leaves a leveled mission free without a matching block and rejects mission pins", () => {
  const mission = run("mission", "a", 3, 24, 0, { kind: "mission" });
  const boss = run("boss", "a", 1, 4, 1, { kind: "boss" });
  const runs = [mission, boss];
  const buffs = [item("Full", "풀도핑", 30)];
  for (const plan of [recommend(runs, buffs, 28), arrange(runs, buffs)]) {
    expect(plan.segments[0].blocks).toEqual([]);
    expect(picked(plan)).toEqual(["mission", "boss"]);
    expect(simulate(plan.segments[0], buffs)).toEqual([]);
  }
  expect(mustDoCandidates(runs, "a")).toEqual([boss]);
  expect(recommendWithMustDos(runs, [], 28, { mission: "first" })).toEqual({ ok: false, unavailableTodoIds: ["mission"] });
});

it("fills a pinned boss's block without assigning a counted mission to two positions", () => {
  const boss = run("boss", "a", 3, 20, 100, { kind: "boss" });
  const mission = run("mission", "a", 3, 5, 0, { kind: "mission", units: 3 });
  const result = recommendWithMustDos([boss, mission], [], 35, { boss: "first" });
  expect(result).toMatchObject({ ok: true, plan: { minutes: 30, warnings: [] } });
  if (!result.ok) throw new Error("Expected a recommendation");
  expect(result.plan.segments[0].blocks[0].runs[1]).toMatchObject({ todoId: "mission", batchUnits: 2 });
  expect(result.plan.segments[0].freeRuns).toEqual([]);
});

it("keeps own picks in first-fit blocks and warns when a block is underfilled", () => {
  const plan = arrange([
    run("high", "a", 3, 12, 5), run("low", "a", 1, 4, 0), run("mid", "a", 2, 4, 10),
    run("hunt", "a", 1, 3, 0, { kind: "mission", units: 2 }),
  ], []);
  expect(picked(plan)).toEqual(["high", "mid", "low", "hunt", "hunt"]);
  expect(plan.segments[0].blocks[0]).toMatchObject({ minutes: 20, capacityMinutes: 29, underfilled: true });
  expect(plan.warnings).toEqual([{ kind: "underfilled-block", characterId: "a", fill: 20 / 29 }]);
});

it("uses blank duration as 30 minutes, skips unusable rows and resets buffs at a character switch", () => {
  const items = [item("unknown", "콜렉터", null), item("disabled", "안함", null), item("missing", null, 30)];
  const plan = arrange([run("first-id", "a", 2, 60, 1), run("second-id", "b", 2, 24, 1)], items);
  expect(plan.segments.map((segment) => segment.startMinute)).toEqual([0, 60 + DAY_PLAN.SWITCH_MINUTES]);
  expect(timeline(plan.segments[0], items)).toEqual({ 0: ["unknown"], 30: ["unknown"] });
  expect(timeline(plan.segments[1], items)).toEqual({ [60 + DAY_PLAN.SWITCH_MINUTES]: ["unknown"] });
});

it("starts a new potion in every block and orders each block by level, then minutes", () => {
  const items = [item("short", "콜렉터", 8), item("long", "쌀먹", 1440), item("full", "풀도핑", 30)];
  const plan = arrange([
    run("first", "a", 3, 10, 10), run("second", "a", 3, 12, 10), run("low", "a", 1, 8, 0),
    run("collector", "a", 2, 25, 10),
  ], items);
  expect(picked(plan)).toEqual(["second", "first", "low", "collector"]);
  expect(timeline(plan.segments[0], items)).toEqual({
    0: ["short", "long", "full"], 8: ["short"], 16: ["short"], 30: ["short", "long"], 38: ["short"], 46: ["short"], 54: ["short"],
  });
});

it("orders a block by level, then minutes, and free runs by minutes, then numeric todo id", () => {
  const plan = arrange([
    run("1", "a", 2, 8, 1), run("2", "a", 1, 4, 1), run("3", "a", 1, 2, 1), run("4", "a", 3, 15, 1),
    run("2619", "a", 1, 12, 1), run("278", "a", 1, 12, 1),
  ], []);
  expect(plan.segments[0].blocks[0].runs.map((entry) => entry.todoId)).toEqual(["4", "1", "2", "3"]);
  expect(plan.segments[0].freeRuns.map((entry) => entry.todoId)).toEqual(["278", "2619"]);
});

it("opens a qualifying block by level, then longest opener, then character order and todo id", () => {
  const runs = [
    run("b", "a", 2, 24, 100), run("a", "a", 2, 24, 100),
    run("full", "z", 3, 24, 1), run("collector", "z", 2, 24, 1000),
  ];
  expect(picked(recommend(runs, [], 24))).toEqual(["full"]);
  expect(picked(recommend([...runs, run("long-full", "z", 3, 25, 0)], [], 25))).toEqual(["long-full"]);
  expect(picked(recommend(runs.filter((entry) => entry.todoId !== "full"), [], 24))).toEqual(["a"]);
  const plan = recommend([run("full", "a", 3, 23, 1000), run("collector", "b", 2, 24, 1)], [], 24);
  expect(picked(plan)).toEqual(["collector"]);
  expect(plan.warnings).toEqual([]);
});

it("keeps the collector block after grouping two full-doping bosses in a 48-minute budget", () => {
  const plan = recommend([
    run("full-1", "a", 3, 12, 10), run("full-2", "a", 3, 12, 10),
    run("mid-1", "a", 2, 12, 10), run("mid-2", "a", 2, 12, 10),
  ], [], 48);
  expect(plan).toMatchObject({ minutes: 48, warnings: [] });
  expect(plan.segments[0].blocks.map((block) => block.level)).toEqual([3, 2]);
});

it("skips every underfilled opener when only free bosses can use the budget", () => {
  const budget = 20;
  const plan = recommend([
    run("full-19", "a", 3, 19, 3), run("collector-15", "b", 2, 15, 1000),
    run("free-9", "b", 1, 9, 1), run("free-8", "c", 1, 8, 1),
  ], [], budget);
  expect(picked(plan)).toEqual(["free-9", "free-8"]);
  expect(plan.minutes).toBe(17);
  expect(plan.minutes).toBeLessThanOrEqual(budget);
  expect(plan.segments.every((segment) => segment.blocks.length === 0)).toBe(true);
  expect(plan.warnings).toEqual([]);
});

it("leaves a 20-minute budget unused when the only run needs an underfilled block", () => {
  expect(recommend([run("full-20", "a", 3, 20, 1)], [], 20)).toMatchObject({
    minutes: 0, segments: [], warnings: [],
  });
});

it("keeps the third boss out of a full-doping block when it would reach 30 minutes", () => {
  const runs = [
    run("full-15", "a", 3, 15, 2), run("full-10", "a", 3, 10, 1),
    run("low-5", "a", 1, 5, 1), run("lucrative", "a", 1, 28, 1000),
  ];
  const plan = recommend(runs, [], 30);
  expect(plan.segments[0].blocks).toMatchObject([{ level: 3, minutes: 25, capacityMinutes: 30 }]);
  expect(picked(plan)).toEqual(["full-15", "full-10", "low-5"]);
  expect(recommend(runs, [], 30)).toEqual(plan);
});

it("chooses the same-level subset that uses all 12 spare minutes ahead of a lucrative lower-level boss", () => {
  const plan = recommend([
    run("opener", "a", 3, 18, 1), run("full-8", "a", 3, 8, 100),
    run("full-7", "a", 3, 7, 1), run("full-5", "a", 3, 5, 1),
    run("low-12", "a", 1, 12, 1000),
  ], [], 30);
  expect(plan.segments[0].blocks[0].minutes).toBe(26);
  expect(picked(plan).sort()).toEqual(["full-8", "opener"]);
});

it("checks whether a different subset can reach 80 percent before treating an opener as underfilled", () => {
  const plan = recommend([
    run("opener", "a", 3, 17, 1), run("same", "a", 3, 5, 1), run("lower", "a", 1, 9, 1),
    run("collector", "b", 2, 24, 1000),
  ], [], 30);
  expect(picked(plan)).toEqual(["opener", "lower"]);
  expect(plan.warnings).toEqual([]);
});

it("fills lower-level slack to 29 by minutes, then meso and todo order", () => {
  const runs = [
    run("opener", "a", 3, 20, 1), run("shorter-fill", "a", 1, 8, 1000),
    run("low-6", "a", 1, 6, 10), run("a-low-3", "a", 1, 3, 2),
    run("b-low-3", "a", 1, 3, 2), run("cheap-3", "a", 1, 3, 1),
    run("z-one-minute", "a", 1, 1, 1),
  ];
  expect(picked(recommend(runs, [], 30))).toEqual(["opener", "shorter-fill", "z-one-minute"]);
  expect(picked(recommend(runs.filter((entry) => entry.todoId !== "z-one-minute"), [], 30)))
    .toEqual(["opener", "low-6", "a-low-3"]);
});

it("chooses the fullest free subset across characters, then uses meso and stable order", () => {
  const plan = recommend([
    run("lucrative", "a", 1, 9, 1000), run("six", "a", 1, 6, 0),
    run("first-four", "b", 1, 4, 2), run("cheap-four", "b", 1, 4, 1),
    run("other-four", "c", 1, 4, 2),
  ], [], 10);
  expect(picked(plan).sort()).toEqual(["first-four", "six"]);
  expect(plan).toMatchObject({ minutes: 10, meso: 2, warnings: [] });
  expect(plan.segments.every((segment) => segment.blocks.length === 0)).toBe(true);
});

it("compares optional carriers by block priority after reserving the pins", () => {
  const boss = { kind: "boss" } as const;
  const result = recommendWithMustDos([
    run("a-pin", "a", 1, 5, 1, boss), run("b-pin", "b", 1, 5, 1, boss),
    run("collector", "a", 2, 24, 1000, boss), run("full", "b", 3, 24, 1, boss),
  ], [], 34, { "a-pin": "first", "b-pin": "first" });
  expect(result.ok && picked(result.plan)).toEqual(["a-pin", "b-pin", "full"]);
});

it("accepts 30 registered minutes of pinned bosses and displays the extra transition", () => {
  const result = recommendWithMustDos([
    run("a", "hero", 2, 10, 1, { kind: "boss" }), run("b", "hero", 2, 20, 1, { kind: "boss" }),
  ], [], 30, { a: "any", b: "any" });
  expect(result).toMatchObject({ ok: true, plan: { minutes: 30, transitionMinutes: 1 } });
});

it("separates required bosses when three pins would bring the block to 30 minutes", () => {
  const boss = { kind: "boss" } as const;
  const runs = [run("a", "hero", 2, 19, 1, boss), run("b", "hero", 2, 10, 1, boss), run("c", "hero", 2, 1, 1, boss)];
  const result = recommendWithMustDos(runs, [], 30, { a: "any", b: "any", c: "any" });
  if (!result.ok) throw new Error("Expected a recommendation");
  expect(result.plan.segments[0].blocks.map((block) => block.minutes)).toEqual([29, 1]);
});

it("reserves the pin and selects a free boss when no optional block can qualify", () => {
  const boss = { kind: "boss" } as const;
  const result = recommendWithMustDos([
    run("pin", "a", 1, 10, 1, boss), run("collector", "a", 2, 20, 1, boss),
    run("free", "b", 1, 20, 1000, boss),
  ], [], 30, { pin: "first" });
  if (!result.ok) throw new Error("Expected a recommendation");
  expect(picked(result.plan)).toEqual(["pin", "free"]);
  expect(result.plan).toMatchObject({
    minutes: 30, mustDos: { pin: "first" }, warnings: [],
    segments: [{ blocks: [] }, { blocks: [] }],
  });
});

it("fills a pinned boss's block with the best same-level subset before opening another block", () => {
  const boss = { kind: "boss" } as const;
  const runs = [
    run("limbo", "a", 3, 20, 1, boss), run("a-six", "a", 3, 6, 1, boss),
    run("b-four", "a", 3, 4, 1, boss), run("low", "a", 1, 10, 1000, boss),
    run("other-character", "b", 2, 10, 1000, boss),
  ];
  const pins = { limbo: "first" } as const;
  const result = recommendWithMustDos(runs, [], 30, pins);
  if (!result.ok) throw new Error("Expected a recommendation");
  expect(picked(result.plan)).toEqual(["limbo", "a-six"]);
  expect(result.plan).toMatchObject({
    minutes: 26, transitionMinutes: 1, warnings: [],
    segments: [{ characterId: "a", blocks: [{ level: 3, minutes: 26, capacityMinutes: 30 }] }],
  });
  expect(recommendWithMustDos(runs, [], 30, pins)).toEqual(result);
});

it("fills a pinned block's remaining minutes with lower-level bosses, using meso to break a tie", () => {
  const boss = { kind: "boss" } as const;
  const result = recommendWithMustDos([
    run("limbo", "a", 3, 20, 1, boss), run("a-low", "a", 1, 10, 1, boss),
    run("b-low", "a", 2, 10, 10, boss), run("short-valuable", "a", 1, 9, 1000, boss),
    run("other-character", "b", 2, 10, 1000, boss),
  ], [], 30, { limbo: "any" });
  if (!result.ok) throw new Error("Expected a recommendation");
  expect(picked(result.plan)).toEqual(["limbo", "b-low"]);
  expect(result.plan).toMatchObject({
    minutes: 30, warnings: [], segments: [{ characterId: "a", blocks: [{ level: 3, minutes: 30, fill: 1 }] }],
  });
});

it("keeps a required underfilled block, but spends remaining minutes on a free boss when no filler fits", () => {
  const boss = { kind: "boss" } as const;
  const result = recommendWithMustDos([
    run("limbo", "a", 3, 20, 1, boss), run("too-long", "a", 1, 11, 1, boss),
    run("other-character", "b", 2, 10, 1000, boss), run("free", "b", 1, 9, 1, boss),
  ], [], 30, { limbo: "first" });
  if (!result.ok) throw new Error("Expected a recommendation");
  expect(picked(result.plan)).toEqual(["limbo", "free"]);
  expect(result.plan).toMatchObject({
    minutes: 29, warnings: [{ kind: "underfilled-block", characterId: "a", fill: 20 / 30 }],
    segments: [{ characterId: "a", blocks: [{ minutes: 20 }] }, { characterId: "b", blocks: [] }],
  });
});

it("keeps first and last pins in order inside filled blocks and rejects a budget below their registered minutes", () => {
  const boss = { kind: "boss" } as const;
  const runs = [
    run("z-first", "a", 3, 20, 1, boss), run("a-first-filler", "a", 3, 10, 1, boss),
    run("a-last", "a", 2, 20, 1, boss), run("z-last-filler", "a", 2, 10, 1, boss),
  ];
  const pins = { "z-first": "first", "a-last": "last" } as const;
  expect(recommendWithMustDos(runs, [], 39, pins)).toEqual({ ok: false, requiredMinutes: 40 });
  const result = recommendWithMustDos(runs, [], 60, pins);
  if (!result.ok) throw new Error("Expected a recommendation");
  expect(picked(result.plan)).toEqual(["z-first", "a-first-filler", "z-last-filler", "a-last"]);
  expect(result.plan).toMatchObject({ minutes: 60, transitionMinutes: 2, warnings: [] });
  expect(result.plan.segments[0].blocks.map((block) => block.minutes)).toEqual([30, 30]);
});

it("keeps all first pins ahead of a filler when a pinned character has a block and a free pin", () => {
  const boss = { kind: "boss" } as const;
  const result = recommendWithMustDos([
    run("limbo", "a", 3, 20, 1, boss), run("a-free", "a", 1, 2, 1, boss),
    run("filler", "a", 3, 4, 1, boss), run("b-free", "b", 1, 4, 1, boss),
  ], [], 31, { limbo: "first", "a-free": "first", "b-free": "first" });
  if (!result.ok) throw new Error("Expected a recommendation");
  expect(picked(result.plan)).toEqual(["b-free", "limbo", "a-free", "filler"]);
  expect(result.plan).toMatchObject({ minutes: 30, warnings: [] });
});

it("finishes an exact 13-run character well under one second", () => {
  const runs = Array.from({ length: DAY_PLAN.MAX_RECOMMEND_RUNS }, (_, index) =>
    run(String(index).padStart(2, "0"), "a", index % 2 ? 3 : 2, 4, index + 1),
  );
  const start = performance.now();
  const plan = recommend(runs, realItems, 54);
  const elapsed = performance.now() - start;
  console.info("13-run exact recommendation and block ordering: " + elapsed.toFixed(1) + " ms");
  expect(elapsed).toBeLessThan(500);
  expect(plan).toMatchObject({ minutes: 52, meso: 91, warnings: [] });
  expect(picked(plan)).toHaveLength(13);
});

it("uses a deterministic greedy fallback beyond the exact-search cap", () => {
  const runs = Array.from({ length: DAY_PLAN.MAX_RECOMMEND_RUNS + 1 }, (_, index) =>
    run(String(index).padStart(2, "0"), "a", 1, 5, index + 1),
  );
  const plan = recommend(runs, realItems, 10);
  expect(plan).toMatchObject({ minutes: 10, meso: 27 });
  expect(picked(plan)).toEqual(["12", "13"]);
  expect(recommend(runs, realItems, 10)).toEqual(plan);
});

it("keeps level, opener length and same-level fill ahead of meso in the greedy fallback", () => {
  const runs = [
    run("full-18", "a", 3, 18, 1), run("full-12", "a", 3, 12, 1),
    run("collector", "a", 2, 24, 1000),
    ...Array.from({ length: DAY_PLAN.MAX_RECOMMEND_RUNS }, (_, index) =>
      run(`free-${index}`, "a", 1, 12, 1000)),
  ];
  expect(picked(recommend(runs, [], 30))).toEqual(["full-18", "full-12"]);
});

it.each([[29, 28], [30, 29], [54, 52], [60, 58], [90, 87]])(
  "recommends %i minutes with a reserve in every three-or-more-boss free group, leaving %i minutes of runs",
  (budget, expected) => {
    const runs = Array.from({ length: 90 }, (_, i) => run(`boss-${i}`, "a", 1, 1, 1, { kind: "boss" }));
    const plan = recommend(runs, realItems, budget);
    const groups = segmentParts(plan.segments[0]);
    expect(plan.minutes).toBe(expected);
    expect(groups).toHaveLength(Math.ceil(budget / 30));
    expect(groups.every(({ runs }) => runs.length >= 3 && runs.length <= 29)).toBe(true);
  },
);

it.each([[3, 3], [2, 2], [2, 3], [1, 1]] as const)(
  "does not fit all six bosses into a 30-minute budget with opener levels %i and %i",
  (firstLevel, secondLevel) => {
    const runs = [10, 14, 1, 1, 3, 1].map((minutes, i) =>
      run(`b${i + 1}`, "a", [firstLevel, secondLevel][i] ?? 1, minutes, 1, { kind: "boss" }));
    const plan = recommend(runs, realItems, 30);
    expect(plan.minutes).toBe(29);
    expect(picked(plan)).toHaveLength(5);
    expect(arrange(runs, realItems).minutes).toBe(30);
  },
);

it("charges only the three-boss block in a recommendation with a second, two-boss block", () => {
  const runs = [
    run("a", "first", 3, 17, 1), run("b", "first", 3, 13, 1),
    run("c", "second", 3, 24, 1), run("d", "second", 1, 3, 1), run("e", "second", 1, 2, 1),
  ];
  const plan = recommend(runs, realItems, 60);
  expect(plan.minutes).toBe(59);
  expect(plan.segments.flatMap((segment) => segment.blocks.map((block) => block.minutes)).sort()).toEqual([29, 30]);
  expect(recommend(runs.slice(0, 2), realItems, 30).minutes).toBe(30);
});

it("fills a two-boss block to 30 when the third item is a mission", () => {
  const runs = [
    run("a", "a", 3, 18, 1), run("b", "a", 3, 10, 1),
    run("mission", "a", 3, 2, 0, { kind: "mission" }),
  ];
  const plan = recommend(runs, realItems, 30);
  expect(plan.segments[0].blocks.map((block) => block.minutes)).toEqual([30]);
  expect(picked(plan).sort()).toEqual(["a", "b", "mission"]);
});

it("keeps an equally long free choice with fewer bosses when the larger choice needs a reserve", () => {
  const runs = [15, 14, 10, 10, 9].map((minutes, i) => run(`b${i}`, "a", 1, minutes, i, { kind: "boss" }));
  const plan = recommend(runs, realItems, 29);
  expect(plan.minutes).toBe(29);
  expect(picked(plan)).toEqual(["b0", "b1"]);
});

it("includes the reserve in the minimum for fixed pins but leaves the manual minimum at their registered minutes", () => {
  const runs = [18, 6, 5].map((minutes, i) => run(`b${i}`, "a", 3, minutes, 1, { kind: "boss" }));
  const pins = { b0: "first", b1: "first", b2: "first" } as const;
  expect(recommendWithMustDos(runs, realItems, 29, pins)).toEqual({ ok: false, requiredMinutes: 30 });
  expect(recommendWithMustDos(runs, realItems, 30, pins)).toMatchObject({ ok: true, plan: { minutes: 29 } });
  expect(arrangeWithMustDos(runs, [], realItems, 29, pins)).toMatchObject({ ok: true, plan: { minutes: 29 } });
});

it.each(["first", "last"] as const)("charges a reserve once when an optional boss joins a %s pinned block", (position) => {
  const runs = [20, 6, 3, 1].map((minutes, i) => run(`b${i}`, "a", i < 2 ? 3 : 1, minutes, 1, { kind: "boss" }));
  const pins = { b0: position, b1: position };
  const result = recommendWithMustDos(runs, realItems, 30, pins);
  if (!result.ok) throw new Error("Expected a recommendation");
  expect(result.plan.minutes).toBe(29);
  expect(result.plan.segments[0].blocks.map((block) => block.minutes)).toEqual([29]);
  expect(picked(result.plan)).toEqual(position === "first" ? ["b0", "b1", "b2"] : ["b2", "b0", "b1"]);
});

it.each([
  { label: "two first pins", first: [10, 10], last: [], middle: [], order: ["first0", "first1", "o0", "o3"] },
  { label: "first and last pins", first: [10], last: [10], middle: [], order: ["first0", "o0", "o3", "last0"] },
  { label: "two pins at each end", first: [5, 5], last: [5, 5], middle: [], order: ["first0", "first1", "o0", "o3", "last0", "last1"] },
  { label: "an unordered pin", first: [], last: [], middle: [20], order: ["middle0", "o0", "o3"] },
])("counts $label with recommended bosses in one free chunk", ({ first, last, middle, order }) => {
  const pinned = [
    ...first.map((minutes, index) => ({ id: `first${index}`, minutes, position: "first" as const })),
    ...middle.map((minutes, index) => ({ id: `middle${index}`, minutes, position: "any" as const })),
    ...last.map((minutes, index) => ({ id: `last${index}`, minutes, position: "last" as const })),
  ];
  const pins = Object.fromEntries(pinned.map(({ id, position }) => [id, position]));
  const runs = [
    ...pinned.map(({ id, minutes }) => run(id, "a", 1, minutes, 1, { kind: "boss" })),
    ...[5, 5, 5, 1].map((minutes, index) => run(`o${index}`, "a", 1, minutes, 1, { kind: "boss" })),
  ];
  const result = recommendWithMustDos(runs, realItems, 30, pins);
  if (!result.ok) throw new Error("Expected a recommendation");
  expect(result.plan.minutes).toBe(26);
  expect(segmentParts(result.plan.segments[0]).map(({ runs }) => runs.map(({ todoId }) => todoId))).toEqual([order]);
  expect(recommendationBudgetUsed(result.plan)).toBe(27);
});

it("lets two ordered free pins use all 30 minutes", () => {
  const runs = [run("first", "a", 1, 15, 1, { kind: "boss" }), run("last", "a", 1, 15, 1, { kind: "boss" })];
  const result = recommendWithMustDos(runs, realItems, 30, { first: "first", last: "last" });
  if (!result.ok) throw new Error("Expected a recommendation");
  expect(segmentParts(result.plan.segments[0]).map(({ runs }) => runs.length)).toEqual([2]);
  expect(result.plan.minutes).toBe(30);
  expect(recommendationBudgetUsed(result.plan)).toBe(30);
});

it("includes the reserve in the required minutes for three free pins across ranks", () => {
  const runs = [10, 9, 10].map((minutes, index) => run(`p${index}`, "a", 1, minutes, 1, { kind: "boss" }));
  const pins = { p0: "first", p1: "any", p2: "last" } as const;
  expect(recommendWithMustDos(runs, realItems, 29, pins)).toEqual({ ok: false, requiredMinutes: 30 });
  const result = recommendWithMustDos(runs, realItems, 30, pins);
  if (!result.ok) throw new Error("Expected a recommendation");
  expect(segmentParts(result.plan.segments[0]).map(({ runs }) => runs.length)).toEqual([3]);
  expect(result.plan.minutes).toBe(29);
  expect(arrangeWithMustDos(runs, [], realItems, 29, pins)).toMatchObject({ ok: true, plan: { minutes: 29 } });
});

it("does not skip the reserve when a third free boss would force a split at 30", () => {
  const runs = ["first", "optional", "last"].map((id) => run(id, "a", 1, 10, 1, { kind: "boss" }));
  const pins = { first: "first", last: "last" } as const;
  const result = recommendWithMustDos(runs, realItems, 30, pins);
  if (!result.ok) throw new Error("Expected a recommendation");
  expect(picked(result.plan)).toEqual(["first", "last"]);
  const split = recommendWithMustDos(runs, realItems, 31, pins);
  if (!split.ok) throw new Error("Expected a recommendation");
  expect(picked(split.plan)).toEqual(["first", "optional", "last"]);
  expect(recommendationBudgetUsed(split.plan)).toBe(31);
});

it.each([2, 3] as const)("counts a level %i pin with two bosses recommended into its block", (level) => {
  const runs = [17, 6, 6, 1].map((minutes, index) =>
    run(`b${index}`, "a", index ? 1 : level, minutes, 1, { kind: "boss" }));
  const result = recommendWithMustDos(runs, realItems, 30, { b0: "first" });
  if (!result.ok) throw new Error("Expected a recommendation");
  expect(result.plan.minutes).toBe(29);
  expect(result.plan.segments[0].blocks.map(({ runs }) => runs.map(({ todoId }) => todoId))).toEqual([["b0", "b1", "b2"]]);
  expect(recommendationBudgetUsed(result.plan)).toBe(30);
});

it("does not count missions or pins of another character toward the boss total", () => {
  const runs = [
    run("pin-a", "a", 1, 1, 1, { kind: "boss" }),
    run("pin-b", "b", 1, 14, 1, { kind: "boss" }),
    run("optional", "b", 1, 14, 1, { kind: "boss" }),
    run("mission", "b", 1, 1, 0, { kind: "mission" }),
  ];
  const result = recommendWithMustDos(runs, realItems, 30 + DAY_PLAN.SWITCH_MINUTES, { "pin-a": "first", "pin-b": "any" });
  if (!result.ok) throw new Error("Expected a recommendation");
  expect(picked(result.plan)).toEqual(["pin-a", "pin-b", "optional", "mission"]);
  expect(recommendationBudgetUsed(result.plan)).toBe(30 + DAY_PLAN.SWITCH_MINUTES);
});

// Longest boss first: each 30-minute block takes the longest boss that still fits, and runs inside a block go longest first.
const bossSet = [
  ["1흉성", 18], ["2힐라", 1], ["3듄켈", 1], ["4세렌", 3], ["5카링", 6], ["6스우", 14], ["7칼로스", 8], ["8벨로나", 7],
] as const;
const bossRuns = (names: number) => bossSet.slice(0, names).map(([id, minutes], i) => run(id, "a", 3, minutes, (minutes + i) * MESO_PER_EOK));
const minutesOf = (plan: Plan) => plan.segments.flatMap((segment) => segmentParts(segment).map((part) => part.runs.map((r) => r.unitMinutes)));

it.each([[[]], [realItems]])("orders a 30-minute block longest first", (items) => {
  expect(minutesOf(recommend(bossRuns(5), items, 30))).toEqual([[18, 6, 3, 1, 1]]);
});

it.each([[[]], [realItems]])("fills each block with the longest boss that fits", (items) => {
  expect(minutesOf(recommend(bossRuns(8), items, 60))).toEqual([[18, 8, 3], [14, 7, 6, 1, 1]]);
});
