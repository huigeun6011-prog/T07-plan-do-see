import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { BossScreenTracker, readBossScreen } from "../lib/ui/auto-boss-screen";
import { automaticTarget, bossTargets, manualBossTargets, measuredStopwatch, type BossMeasurement, type BossTarget } from "../lib/ui/auto-boss-measurement";
import { emptyDraft, setTodoProgress, toChanges, type Baseline } from "../lib/ui/draft";
import { finishStopwatch } from "../lib/ui/exec";

const epoch = Date.UTC(2026, 11, 4, 12);
const t = (second: number) => epoch + 1000 * second;
const lin = (tracker: BossScreenTracker, second: number, remaining: number, practice?: boolean) =>
  tracker.observe({ time: t(second), remaining, combatBoss: "limbo", practice });

function combatStart(tracker: BossScreenTracker, practice?: boolean) {
  lin(tracker, 5, 1195, practice);
  lin(tracker, 6, 1194, practice);
}

function reward(tracker: BossScreenTracker, second: number, remaining: number, normal = true) {
  return tracker.observe({ time: t(second), remaining, rewardBoss: "limbo", normal });
}

const adela: BossTarget = {
  todoId: "11", title: "노말 림보", characterId: "1", character: "아델", imageUrl: null,
};
const hoyoung: BossTarget = {
  todoId: "12", title: "노멀 림보", characterId: "2", character: "호영", imageUrl: null,
};
const clear: BossMeasurement = { id: "limbo:0", boss: "limbo", normal: true, seconds: 127, endedAt: t(127) };

describe("daily plan auto stopwatch", () => {
  it("requires a linked combat map and emits one completion through a blackout", () => {
    const tracker = new BossScreenTracker();
    tracker.observe({ time: t(0), remaining: 600 });
    expect(reward(tracker, 1, 300).measurement).toBeUndefined();
    combatStart(tracker);
    expect(tracker.observe({ time: t(30), remaining: null }).obscured).toBe(true);
    expect(lin(tracker, 33, 1167).obscured).toBe(false);
    expect(reward(tracker, 910, 290).measurement).toBeUndefined();
    expect(reward(tracker, 911, 290).measurement).toBeUndefined();
    expect(reward(tracker, 912, 288).measurement).toMatchObject({ boss: "limbo", seconds: 900, endedAt: t(900), normal: true });
    expect(reward(tracker, 913, 287).measurement).toBeUndefined();
  });

  it("does not use the last boss's start for a different reward map", () => {
    const tracker = new BossScreenTracker();
    combatStart(tracker);
    expect(tracker.observe({ time: t(90), remaining: 299, rewardBoss: "karing", normal: true }).measurement).toBeUndefined();
    expect(tracker.observe({ time: t(91), remaining: 298, rewardBoss: "karing", normal: true }).measurement).toBeUndefined();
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
    expect(unknown).toMatchObject({ normal: false, seconds: 50 });
    expect(bossTargets(unknown!, [adela])).toEqual([]);
  });

  it("matches normalized difficulty and identity without relying on plan order", () => {
    const others = [
      { ...adela, todoId: "99", title: "하드 림보" },
      { ...adela, todoId: "98", title: "노멀 카링" },
    ];
    expect(automaticTarget(bossTargets(clear, [...others, adela]), undefined)).toEqual(adela);
    expect(automaticTarget(bossTargets(clear, [hoyoung, ...others, adela]), undefined)).toBeUndefined();
    expect(automaticTarget(bossTargets(clear, [hoyoung, ...others, adela]), hoyoung.characterId)).toEqual(hoyoung);
    expect(automaticTarget(bossTargets(clear, [adela, hoyoung]), "99")).toBeUndefined();
  });

  it("offers matching boss difficulties for explicit assignment when difficulty was unconfirmed", () => {
    const hard = { ...adela, todoId: "99", title: "하드 림보" };
    const karing = { ...adela, todoId: "98", title: "노멀 카링" };
    const unknown = { ...clear, normal: false };
    expect(automaticTarget(bossTargets(unknown, [hard]), adela.characterId)).toBeUndefined();
    expect(manualBossTargets(unknown, [hard, karing, adela, hoyoung])).toEqual([hard, adela, hoyoung]);
    expect(manualBossTargets(unknown, [karing])).toEqual([]);
    expect(manualBossTargets(clear, [hard, karing, adela, hoyoung])).toEqual([adela, hoyoung]);
  });

  it("keeps a measured stopwatch outside the draft until the existing completion action", () => {
    const draft = emptyDraft();
    const base: Baseline = {
      today: "2026-12-04",
      chars: [],
      entries: [],
      todos: { "11": { is_done: false, target_count: 1, today_units: 0, minutes: null } },
    };
    const timer = measuredStopwatch(clear);
    expect(timer).toEqual({ status: "finished", startedAt: epoch, changedAt: t(127), elapsedMs: 127000 });
    expect(toChanges(draft, base)).toEqual([]);

    const patch = finishStopwatch(timer, t(140))?.patch;
    const edited = setTodoProgress(draft, base, adela.todoId, { done: true }, patch);
    expect(toChanges(edited, base).map(({ change }) => change.op)).toEqual(["todo.done", "run.times", "todo.minutes"]);
    expect(edited.todos[adela.todoId]).toMatchObject(patch!);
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
  expect(recognized.filter((reading) => reading.normal).map((reading) => reading.rewardBoss)).toEqual(expected);
});
