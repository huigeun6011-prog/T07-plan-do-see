import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { BossScreenTracker, readBossScreen } from "../lib/ui/auto-boss-screen";
import { automaticTarget, bossTargets, formatBossDuration, manualBossTargets, measuredStopwatch, parseBossDuration, stageBossMeasurement, unstageBossMeasurement, type BossMeasurement, type BossTarget } from "../lib/ui/auto-boss-measurement";
import { emptyDraft, setTodoProgress, toChanges, type Baseline, type TodoDraft } from "../lib/ui/draft";
import { stopwatchView, toggleStopwatch } from "../lib/ui/exec";
import { todoClickProgress } from "../lib/ui/week-draft";

const epoch = Date.UTC(2026, 11, 4, 12);
const t = (second: number) => epoch + 1000 * second;
const lin = (tracker: BossScreenTracker, second: number, remaining: number, practice?: boolean) =>
  tracker.observe({ time: t(second), remaining, combatBoss: "limbo", practice });

function combatStart(tracker: BossScreenTracker, practice?: boolean) {
  lin(tracker, 5, 1195, practice);
  lin(tracker, 6, 1194, practice);
}

function reward(tracker: BossScreenTracker, second: number, remaining: number, normal = true) {
  return tracker.observe({ time: t(second), remaining, rewardBoss: "limbo", difficulty: normal ? "N" : undefined });
}

function unmapped(tracker: BossScreenTracker, second: number, remaining: number | null, blackout = false) {
  return tracker.observe({ time: t(second), remaining, blackout });
}

const adela: BossTarget = {
  todoId: "11", title: "노말 림보", characterId: "1", character: "아델", imageUrl: null,
};
const hoyoung: BossTarget = {
  todoId: "12", title: "노멀 림보", characterId: "2", character: "호영", imageUrl: null,
};
const clear: BossMeasurement = { id: "limbo:0", boss: "limbo", difficulty: "N", seconds: 127, endedAt: t(127) };

function lucidCombat(tracker: BossScreenTracker, second: number, remaining: number | null, lucidPhase: 1 | 2, practice?: boolean) {
  return tracker.observe({ time: t(second), remaining, combatBoss: "lucid", lucidPhase, difficulty: "H", practice });
}

function lucidTower(tracker: BossScreenTracker, second: number, remaining: number) {
  return tracker.observe({ time: t(second), remaining, rewardBoss: "lucid", difficulty: "H" });
}

type CaptureSample = Parameters<BossScreenTracker["observe"]>[0];
const willCombat = (second: number, remaining: number, willPhase: 1 | 2 | 3): CaptureSample =>
  ({ time: t(second), remaining, combatBoss: "will", difficulty: "H", willPhase });
const willReward = (second: number, remaining: number): CaptureSample =>
  ({ time: t(second), remaining, rewardBoss: "will", difficulty: "H" });
const willCountdown = (phase: 1 | 2 | 3, ...times: number[]) =>
  times.map((second) => willCombat(second, 1200 - second, phase));
const willCombatSamples = [
  ...willCountdown(1, 4, 5, 20, 35, 50, 65, 80, 99),
  willCombat(101, 4, 1), { time: t(107), remaining: null, blackout: true },
  ...willCountdown(2, 110, 125, 140, 155, 170, 187), willCombat(188, 4, 2),
  { time: t(194), remaining: null, blackout: true },
  ...willCountdown(3, 198, 209), willCombat(210, 5, 3),
];
const willRewardSamples = [willReward(217, 293), willReward(218, 292), willReward(219, 291)];

function captureMeasurements(samples: CaptureSample[]) {
  const tracker = new BossScreenTracker();
  return samples.flatMap((sample) => tracker.observe(sample).measurement ?? []);
}

describe("Hard Will capture", () => {
  it("stages only the independently ticking reward clock as a clear for the hard catalog title", () => {
    const tracker = new BossScreenTracker();
    for (const sample of [...willCombatSamples, willRewardSamples[0]]) {
      expect(tracker.observe(sample).measurement).toBeUndefined();
    }
    const measurement = tracker.observe(willRewardSamples[1]).measurement;
    expect(measurement).toMatchObject({ boss: "will", difficulty: "H", endedAt: t(210), seconds: 210, estimated: false });
    expect(tracker.observe(willRewardSamples[2]).measurement).toBeUndefined();
    const hard = { ...adela, title: "하드 윌" };
    const normal = { ...hoyoung, title: "노멀 윌" };
    expect(bossTargets(measurement!, [hard, normal, adela])).toEqual([hard]);
  });

  it("rejects later starts, skipped or mismatched phases, unverified difficulty and practice", () => {
    const missedPhase = willCombatSamples.filter((sample) => sample.willPhase !== 2);
    const restartedClock = willCombatSamples.map((sample) =>
      sample.willPhase === 2 && sample.remaining !== null && sample.remaining > 5
        ? { ...sample, remaining: sample.remaining + 108 } : sample);
    const unknownDifficulty = willCombatSamples.map((sample) =>
      sample.willPhase === 2 ? { ...sample, difficulty: undefined, willPhase: undefined } : sample);
    const practice = willCombatSamples.map((sample, i) => i === 0 ? { ...sample, practice: true } : sample);
    for (const combat of [willCombatSamples.filter((sample) => sample.time >= t(110)),
      willCombatSamples.filter((sample) => sample.time >= t(198)), missedPhase,
      restartedClock, unknownDifficulty, practice]) {
      expect(captureMeasurements([...combat, ...willRewardSamples])).toEqual([]);
    }
  });

  it("rejects a missing exit countdown, the shared map alone and an intervening exit or other boss", () => {
    const noPillar = willRewardSamples.map(({ time, remaining }) => ({
      time, remaining, combatBoss: "will", difficulty: "H", willPhase: 3,
    }) satisfies CaptureSample);
    expect(captureMeasurements([...willCombatSamples.slice(0, -1), ...willRewardSamples])).toEqual([]);
    expect(captureMeasurements([...willCombatSamples, ...noPillar])).toEqual([]);
    for (const interrupted of [
      { time: t(215), remaining: 599 },
      { time: t(215), remaining: 1199, combatBoss: "limbo" } as const,
    ]) {
      expect(captureMeasurements([...willCombatSamples, interrupted, ...willRewardSamples])).toEqual([]);
    }
  });

  it("requires consecutive fresh reward readings that backdate to the end of phase three", () => {
    for (const rewardSamples of [
      [willReward(217, 293), willReward(218, 293), willReward(219, 293)],
      [willReward(217, 293), { time: t(218), remaining: null }, willReward(219, 291)],
      [willReward(217, 300), willReward(218, 299)],
      [willReward(240, 293), willReward(241, 292)],
    ]) {
      expect(captureMeasurements([...willCombatSamples, ...rewardSamples])).toEqual([]);
    }
  });
});

describe("daily plan auto stopwatch", () => {
  it("measures one Lucid clear through both five-second transitions and the decimal countdown", () => {
    const tracker = new BossScreenTracker();
    expect(lucidTower(tracker, 4046, 598).recognition).toEqual({ phase: "waiting" });
    lucidCombat(tracker, 4051, 1197, 1);
    lucidCombat(tracker, 4052, 1196, 1);
    for (const [second, remaining] of [[4097, 4], [4098, 3], [4101, 0]]) {
      expect(lucidCombat(tracker, second, remaining, 1).measurement).toBeUndefined();
    }
    unmapped(tracker, 4103, null, true);
    lucidCombat(tracker, 4105, 1143, 2);
    lucidCombat(tracker, 4114, 1134, 2);
    expect(lucidCombat(tracker, 4115, null, 2).measurement).toBeUndefined();
    expect(lucidCombat(tracker, 4127, null, 2).measurement).toBeUndefined();
    expect(lucidCombat(tracker, 4128, 4, 2).measurement).toBeUndefined();
    expect(lucidCombat(tracker, 4129, 3, 2).measurement).toBeUndefined();
    expect(lucidTower(tracker, 4134, 294)).toMatchObject({
      recognition: { phase: "reward", boss: "lucid" }, measurement: undefined,
    });
    expect(lucidTower(tracker, 4135, 293).measurement)
      .toMatchObject({ boss: "lucid", difficulty: "H", seconds: 80, endedAt: t(4128), estimated: false });
    expect(lucidTower(tracker, 4136, 292).measurement).toBeUndefined();
  });

  it("requires Lucid's observed first-phase opening and rejects the same named lobby", () => {
    const missed = new BossScreenTracker();
    lucidCombat(missed, 60, 1199, 2);
    lucidCombat(missed, 61, 1198, 2);
    lucidTower(missed, 70, 299);
    expect(lucidTower(missed, 71, 298).measurement).toBeUndefined();

    const lobby = new BossScreenTracker();
    lucidCombat(lobby, 1, 1199, 1);
    lucidCombat(lobby, 2, 1198, 1);
    lucidCombat(lobby, 60, 1140, 2);
    expect(lucidTower(lobby, 70, 599).recognition).toEqual({ phase: "waiting" });
    lucidTower(lobby, 370, 299);
    expect(lucidTower(lobby, 371, 298).measurement).toBeUndefined();

    const unrelatedPhase = new BossScreenTracker();
    lucidCombat(unrelatedPhase, 1, 1199, 1);
    lucidCombat(unrelatedPhase, 2, 1198, 1);
    lucidCombat(unrelatedPhase, 60, 1199, 2);
    lucidCombat(unrelatedPhase, 61, 1198, 2);
    lucidTower(unrelatedPhase, 70, 299);
    expect(lucidTower(unrelatedPhase, 71, 298).measurement).toBeUndefined();
  });

  it("keeps a Lucid practice excluded across the unreadable third-phase timer", () => {
    const tracker = new BossScreenTracker();
    lucidCombat(tracker, 1, 1199, 1);
    lucidCombat(tracker, 2, 1198, 1);
    lucidCombat(tracker, 65, 1135, 2);
    lucidCombat(tracker, 70, null, 2, true);
    lucidCombat(tracker, 84, 4, 2);
    lucidTower(tracker, 90, 294);
    expect(lucidTower(tracker, 91, 293).measurement).toBeUndefined();
  });

  it("leaves same-map resets pending with the observed boss and difficulty", () => {
    const tracker = new BossScreenTracker();
    const hilla = (second: number, remaining: number) => tracker.observe({
      time: t(second), remaining, combatBoss: "verusHilla", difficulty: "H", sameMapClear: true,
    });
    hilla(1, 1199);
    hilla(2, 1198);
    expect(hilla(80, 300).measurement).toBeUndefined();
    const { measurement } = hilla(81, 299);
    expect(measurement).toMatchObject({ boss: "verusHilla", difficulty: "H", unverifiedClear: true, seconds: 80 });
    const target = { ...adela, title: "하드 진힐라" };
    expect(bossTargets(measurement!, [target])).toEqual([]);
    expect(manualBossTargets(measurement!, [target])).toEqual([target]);
  });

  it("requires exact difficulty and leaves multiple matching characters pending", () => {
    const extreme = { ...adela, title: "익스트림 스우" };
    const hard = { ...hoyoung, title: "하드 스우" };
    const secondExtreme = { ...hoyoung, title: "익스트림 스우" };
    const measurement: BossMeasurement = { ...clear, boss: "lotus", difficulty: "X" };
    expect(automaticTarget(bossTargets(measurement, [hard, extreme]))).toEqual(extreme);
    expect(automaticTarget(bossTargets(measurement, [hard, extreme, secondExtreme]))).toBeUndefined();
    expect(bossTargets({ ...measurement, estimated: true }, [extreme])).toEqual([]);

    const tracker = new BossScreenTracker();
    tracker.observe({ time: t(1), remaining: 1199, combatBoss: "lotus", difficulty: "H" });
    tracker.observe({ time: t(2), remaining: 1198, combatBoss: "lotus", difficulty: "H" });
    tracker.observe({ time: t(99), remaining: 299, rewardBoss: "lotus", difficulty: "X" });
    const clearWithConflict = tracker.observe({ time: t(100), remaining: 298, rewardBoss: "lotus", difficulty: "X" }).measurement;
    expect(clearWithConflict).toMatchObject({ boss: "lotus", difficulty: undefined });
    expect(bossTargets(clearWithConflict!, [extreme])).toEqual([]);
  });

  it("labels recognized maps without feeding unreadable timers to measurement", () => {
    const tracker = new BossScreenTracker();
    expect(tracker.observe({ time: t(0), remaining: 300 }).recognition).toEqual({ phase: "waiting" });
    expect(tracker.observe({ time: t(1), remaining: null, map: { combatBoss: "limbo" } }).recognition)
      .toEqual({ phase: "combat", boss: "limbo" });
    combatStart(tracker);
    expect(lin(tracker, 9, 1194).recognition).toEqual({ phase: "waiting" });
    expect(unmapped(tracker, 10, null, true).recognition).toEqual({ phase: "transition" });
    expect(tracker.observe({ time: t(20), remaining: null, map: { rewardBoss: "limbo" } }))
      .toMatchObject({ recognition: { phase: "reward", boss: "limbo" }, measurement: undefined });
  });

  it("requires a linked combat map and emits one completion through a blackout", () => {
    const tracker = new BossScreenTracker();
    tracker.observe({ time: t(0), remaining: 600 });
    expect(reward(tracker, 1, 300).measurement).toBeUndefined();
    combatStart(tracker);
    expect(tracker.observe({ time: t(30), remaining: null }).obscured).toBe(true);
    expect(lin(tracker, 33, 1167).obscured).toBe(false);
    expect(reward(tracker, 910, 290).measurement).toBeUndefined();
    expect(reward(tracker, 911, 290).measurement).toBeUndefined();
    expect(reward(tracker, 912, 288).measurement).toMatchObject({ boss: "limbo", seconds: 900, endedAt: t(900), difficulty: "N" });
    expect(reward(tracker, 913, 287).measurement).toBeUndefined();
  });

  it("does not use the last boss's start for a different reward map", () => {
    const tracker = new BossScreenTracker();
    combatStart(tracker);
    expect(tracker.observe({ time: t(90), remaining: 299, rewardBoss: "karing", difficulty: "N" }).measurement).toBeUndefined();
    expect(tracker.observe({ time: t(91), remaining: 298, rewardBoss: "karing", difficulty: "N" }).measurement).toBeUndefined();
    expect(reward(tracker, 100, 295).measurement).toBeUndefined();
    expect(reward(tracker, 101, 294).measurement).toBeUndefined();
  });

  it("drops practices and passes unconfirmed difficulty to the manual queue safely", () => {
    const tracker = new BossScreenTracker();
    combatStart(tracker, true);
    reward(tracker, 50, 300);
    expect(reward(tracker, 51, 299).measurement).toBeUndefined();

    lin(tracker, 105, 1195);
    lin(tracker, 106, 1194);
    reward(tracker, 150, 300, false);
    const unknown = reward(tracker, 151, 299, false).measurement;
    expect(unknown).toMatchObject({ difficulty: undefined, seconds: 50 });
    expect(bossTargets(unknown!, [adela])).toEqual([]);
  });

  it("tracks an unmapped 20-minute clock across an interruption and leaves a confirmed reset unnamed", () => {
    const tracker = new BossScreenTracker();
    unmapped(tracker, 501, 699);
    unmapped(tracker, 502, 698);
    expect(unmapped(tracker, 600, null, true).obscured).toBe(true);
    expect(unmapped(tracker, 620, 580).obscured).toBe(false);
    expect(unmapped(tracker, 701, 300).measurement).toBeUndefined();
    expect(unmapped(tracker, 702, 300).measurement).toBeUndefined();
    const { measurement } = unmapped(tracker, 703, 298);
    expect(measurement).toMatchObject({ boss: undefined, difficulty: undefined, seconds: 701, endedAt: t(701), estimated: false });
    expect(unmapped(tracker, 704, 297).measurement).toBeUndefined();
  });

  it("recognizes a late reward when an identified combat first produces an unnamed reset", () => {
    const tracker = new BossScreenTracker();
    combatStart(tracker);
    unmapped(tracker, 200, 300);
    const pending = unmapped(tracker, 201, 299).measurement;
    expect(pending).toMatchObject({ boss: undefined, difficulty: undefined });
    reward(tracker, 215, 285);
    expect(reward(tracker, 216, 284).measurement).toMatchObject({ id: pending!.id, boss: "limbo", difficulty: "N", seconds: 200 });
  });

  it("requires two ticking exit readings for a one-frame combat opening and ignores a 10-minute lobby", () => {
    const tracker = new BossScreenTracker();
    unmapped(tracker, 0, 600);
    unmapped(tracker, 1, 599);
    unmapped(tracker, 10, 300);
    expect(unmapped(tracker, 11, 299).measurement).toBeUndefined();

    unmapped(tracker, 101, 1199);
    unmapped(tracker, 102, null, true);
    unmapped(tracker, 103, 300);
    expect(unmapped(tracker, 104, 300).measurement).toBeUndefined();
    expect(unmapped(tracker, 105, 298).measurement).toMatchObject({ seconds: 3, estimated: false });
  });

  it("marks a collision with an observed blackout as an estimate and upgrades the same result after a later real reset", () => {
    const tracker = new BossScreenTracker();
    unmapped(tracker, 1, 1199);
    unmapped(tracker, 2, 1198);
    unmapped(tracker, 894, 306);
    unmapped(tracker, 898, null, true);
    unmapped(tracker, 900, 300);
    const provisional = unmapped(tracker, 901, 299).measurement;
    expect(provisional).toMatchObject({ seconds: 900, endedAt: t(900), estimated: true, boss: undefined });
    expect(unmapped(tracker, 902, 298).measurement).toBeUndefined();
    unmapped(tracker, 1030, 300);
    expect(unmapped(tracker, 1031, 299).measurement).toMatchObject({
      id: provisional!.id, seconds: 1030, endedAt: t(1030), estimated: false,
    });
  });

  it("does not treat a routine countdown or a non-visible interruption at 5 minutes as a clear", () => {
    const tracker = new BossScreenTracker();
    unmapped(tracker, 1, 1199);
    unmapped(tracker, 2, 1198);
    unmapped(tracker, 850, null, true);
    unmapped(tracker, 880, 320);
    unmapped(tracker, 899, null);
    expect(unmapped(tracker, 900, 300).measurement).toBeUndefined();
    expect(unmapped(tracker, 901, 299).measurement).toBeUndefined();
  });

  it("excludes unmapped practice runs, including ones recognized after a result was queued", () => {
    const tracker = new BossScreenTracker();
    tracker.observe({ time: t(0), remaining: 600, practice: true });
    unmapped(tracker, 101, 1199);
    unmapped(tracker, 102, 1198);
    unmapped(tracker, 300, 300);
    const pending = unmapped(tracker, 301, 299).measurement;
    expect(pending).toBeDefined();
    expect(tracker.observe({ time: t(302), remaining: 298, practice: true }).discard).toBe(pending!.id);
    expect(unmapped(tracker, 303, 297).measurement).toBeUndefined();

    tracker.observe({ time: t(401), remaining: 1199, practice: true });
    unmapped(tracker, 402, 1198);
    unmapped(tracker, 500, 300);
    expect(unmapped(tracker, 501, 299).measurement).toBeUndefined();
  });

  it("matches normalized difficulty and identity without relying on plan order", () => {
    const others = [
      { ...adela, todoId: "99", title: "하드 림보" },
      { ...adela, todoId: "98", title: "노멀 카링" },
    ];
    expect(automaticTarget(bossTargets(clear, [...others, adela]))).toEqual(adela);
    expect(automaticTarget(bossTargets(clear, [hoyoung, ...others, adela]))).toBeUndefined();
  });

  it("offers matching boss difficulties for explicit assignment when difficulty was unconfirmed", () => {
    const hard = { ...adela, todoId: "99", title: "하드 림보" };
    const karing = { ...adela, todoId: "98", title: "노멀 카링" };
    const unknown = { ...clear, difficulty: undefined };
    expect(automaticTarget(bossTargets(unknown, [hard]))).toBeUndefined();
    expect(manualBossTargets(unknown, [hard, karing, adela, hoyoung])).toEqual([hard, adela, hoyoung]);
    expect(manualBossTargets(unknown, [karing])).toEqual([]);
    expect(manualBossTargets(clear, [hard, karing, adela, hoyoung])).toEqual([adela, hoyoung]);
  });

  it("makes any eligible registered boss available to an unnamed measurement and accepts an edited duration", () => {
    const hard = { ...adela, todoId: "99", title: "하드 데미안" };
    const targets = [hard, adela, hoyoung];
    const unknown = { ...clear, boss: undefined, difficulty: undefined, estimated: true };
    expect(bossTargets(unknown, targets)).toEqual([]);
    expect(manualBossTargets(unknown, targets)).toEqual(targets);
    expect(formatBossDuration(127)).toBe("2:07");
    expect(parseBossDuration("0:00")).toBe(0);
    expect(parseBossDuration("20:00")).toBe(1200);
    expect(parseBossDuration("20:01")).toBeUndefined();
    expect(parseBossDuration("20:45", "lucid")).toBe(1245);
    expect(parseBossDuration("20:46", "lucid")).toBeUndefined();
    expect(parseBossDuration("3:60")).toBeUndefined();
    const seconds = parseBossDuration("2:18")!;
    expect(measuredStopwatch({ ...unknown, seconds })).toMatchObject({ elapsedMs: 138_000, startedAt: t(-11) });
  });

  const todo = { id: adela.todoId, is_done: false, target_count: 1, today_units: 0, other_days_units: 0 };
  const saved = { is_done: false, target_count: 1, today_units: 0, minutes: null };
  const base: Baseline = {
    today: "2026-12-04", chars: [], entries: [], todos: { [todo.id]: saved },
  };
  it("stages completion and exact time for a unique verified match before Apply", () => {
    const target = automaticTarget(bossTargets(clear, [adela]));
    expect(target?.todoId).toBe(todo.id);
    const draft = emptyDraft();
    const { timer, draft: staged } = stageBossMeasurement(draft, base, todo, clear, undefined)!;
    expect(timer).toEqual({ status: "finished", startedAt: epoch, changedAt: t(127), elapsedMs: 127000 });
    expect(toChanges(staged, base).map(({ change }) => change)).toEqual([
      { op: "todo.done", todoId: todo.id, runDate: base.today, done: true },
      { op: "run.times", todoId: todo.id, runDate: base.today, startedAt: new Date(epoch).toISOString(),
        endedAt: new Date(t(127)).toISOString(), seconds: 127 },
    ]);
    expect(toChanges(draft, base)).toEqual([]);
    expect(stageBossMeasurement(staged, base, todo, clear, timer)).toBeUndefined();
    expect(toChanges(setTodoProgress(staged, base, todo.id, todoClickProgress({ ...todo, is_done: true })), base)).toEqual([]);
  });

  it("uses the manually assigned duration and adds one counter unit while respecting earlier days", () => {
    const measurement = { ...clear, estimated: true };
    expect(automaticTarget(bossTargets(measurement, [adela]))).toBeUndefined();
    expect(manualBossTargets(measurement, [adela])).toEqual([adela]);
    const counter = { ...todo, target_count: 2, other_days_units: 1 };
    const counterBase = { ...base, todos: { [todo.id]: { ...saved, target_count: 2 } } };
    const { timer, draft: staged } = stageBossMeasurement(emptyDraft(), counterBase, counter, {
      ...measurement, seconds: parseBossDuration("10:29")!,
    }, undefined)!;
    expect(stopwatchView(timer, t(700), 10)).toEqual({ time: "10:29", tone: "finished" });
    expect(stopwatchView(measuredStopwatch({ ...measurement, seconds: 630 }), t(700), 10))
      .toEqual({ time: "10:30", tone: "finished-late" });
    expect(toChanges(staged, counterBase).map(({ change }) => change)).toMatchObject([
      { op: "todo.units", units: 1 }, { op: "run.times", seconds: 629 },
    ]);
    const undo = todoClickProgress({ ...counter, today_units: 1, is_done: true });
    expect(toChanges(setTodoProgress(staged, counterBase, todo.id, undo), counterBase)).toEqual([]);
  });

  it.each<TodoDraft>([{ done: true }, { units: 1 }, { minutes: 0 }, { startedAt: null }, { endedAt: null }, { seconds: 0 }])(
    "keeps an existing todo draft intact (%j)", (edit) => {
      const draft = { ...emptyDraft(), todos: { [todo.id]: edit } };
      expect(stageBossMeasurement(draft, base, todo, clear, undefined)).toBeUndefined();
    },
  );

  it("keeps existing saved completion, units, time and live or finished stopwatches", () => {
    for (const edit of [{ is_done: true }, { target_count: 2, today_units: 1 }, { minutes: 0 }]) {
      const recorded = { ...base, todos: { [todo.id]: { ...saved, ...edit } } };
      expect(stageBossMeasurement(emptyDraft(), recorded, todo, clear, undefined)).toBeUndefined();
    }
    for (const timer of [toggleStopwatch(undefined, epoch), measuredStopwatch(clear)]) {
      expect(stageBossMeasurement(emptyDraft(), base, todo, clear, timer)).toBeUndefined();
    }
  });

  it("unstages a wrongly attached measurement so it can be attached to another character", () => {
    const other = { id: "12", other_days_units: 0 };
    const twoCharBase: Baseline = {
      ...base,
      todos: { [todo.id]: saved, [other.id]: saved },
    };
    const first = stageBossMeasurement(emptyDraft(), twoCharBase, todo, clear, undefined)!;
    expect(toChanges(first.draft, twoCharBase)).toHaveLength(2);
    const reverted = unstageBossMeasurement(first.draft, twoCharBase, todo.id);
    expect(toChanges(reverted, twoCharBase)).toEqual([]);
    const second = stageBossMeasurement(reverted, twoCharBase, other, clear, undefined)!;
    expect(toChanges(second.draft, twoCharBase).map(({ change }) => change)).toMatchObject([
      { op: "todo.done", todoId: other.id, done: true },
      { op: "run.times", todoId: other.id, seconds: clear.seconds },
    ]);
  });
});

const fixtures = process.env.MAPLE_TIMER_FIXTURES;
it.skipIf(!fixtures)("recognizes the live diary's normal reward masks without confusing other phases", () => {
  const samples: { map: string; timer: string; practice: string }[] = JSON.parse(execFileSync("python", [
    "scripts/maple-boss-timer/calibrate.py", fixtures!, "--fixtures",
  ], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }));
  const expected = ["limbo", "karing", "hyungseong"];
  const recognized = samples.map((sample) => readBossScreen(
    epoch, Buffer.from(sample.timer, "base64"), Buffer.from(sample.map, "base64"),
    () => Buffer.from(sample.practice, "base64"),
  ));
  expect(recognized.some((reading) => reading.practice)).toBe(false);
  expect(recognized.filter((reading) => reading.difficulty === "N").map((reading) => reading.rewardBoss)).toEqual(expected);
});
