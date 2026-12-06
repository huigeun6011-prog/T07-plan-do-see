import { describe, expect, it } from "vitest";
import { afterApply, emptyDraft, normalizeDraft, parseDraft, setTodo, setTodoProgress, toChanges, type Baseline } from "../lib/ui/draft";
import { actualMinutes, clearTimesPatch, diffText, finishStopwatch, parseMinutesInput, reasonText, recordedToday, startPatch, stopPatch, stopwatchView, timerState, toggleStopwatch, withReason } from "../lib/ui/exec";
import { describeFailure } from "../lib/ui/apply-result";

const base: Baseline = {
  today: "2026-12-02", chars: [], entries: [],
  todos: {
    t1: { is_done: false, target_count: 1, today_units: 0, minutes: null },
    t2: { is_done: true, target_count: 1, today_units: 1, minutes: 12 },
    c1: { is_done: false, target_count: 6, today_units: 1, minutes: null },
  },
  day: { planId: "P", miss: { t1: null } },
};
const at = new Date("2026-12-02T03:00:00.000Z");
const ops = (d: ReturnType<typeof emptyDraft>) => toChanges(d, base).map((k) => k.change.op);

describe("day stopwatch", () => {
  const start = at.getTime();
  const sec = (n: number) => start + n * 1000;

  it("keeps independent wall-clock measurements and compares rounded active minutes", () => {
    const first = toggleStopwatch(undefined, start);
    const second = toggleStopwatch(undefined, sec(180));
    expect(stopwatchView(undefined, sec(240), 4)).toEqual({ time: "00:00", tone: "idle" });
    expect(stopwatchView(first, sec(240), 4)).toEqual({ time: "04:00", tone: "running" });
    expect(stopwatchView(first, sec(240) + 1, 4)).toEqual({ time: "04:00", tone: "running" });
    expect(stopwatchView(first, sec(277), 4)).toEqual({ time: "04:37", tone: "late" });
    expect(stopwatchView(second, sec(277), 4)).toEqual({ time: "01:37", tone: "running" });
  });

  it("turns red at 10:30 for a 10-minute plan, including when finished", () => {
    const running = toggleStopwatch(undefined, start);
    expect(stopwatchView(running, sec(629) + 999, 10)).toEqual({ time: "10:29", tone: "running" });
    expect(stopwatchView(running, sec(630), 10)).toEqual({ time: "10:30", tone: "late" });
    const before = finishStopwatch(running, sec(629) + 999)!.timer;
    const atThreshold = finishStopwatch(running, sec(630))!.timer;
    expect(stopwatchView(before, sec(700), 10)).toEqual({ time: "10:29", tone: "finished" });
    expect(stopwatchView(atThreshold, sec(700), 10)).toEqual({ time: "10:30", tone: "finished-late" });
    expect(stopwatchView(toggleStopwatch(running, sec(630)), sec(700), 10)).toEqual({ time: "10:30", tone: "paused" });
  });

  it("freezes on pause and excludes the gap from elapsed minutes and the late threshold", () => {
    const running = toggleStopwatch(undefined, start);
    const paused = toggleStopwatch(running, sec(70));
    expect(stopwatchView(paused, sec(150), 2)).toEqual({ time: "01:10", tone: "paused" });
    expect(finishStopwatch(paused, sec(150))?.patch).toEqual({
      startedAt: at.toISOString(), endedAt: new Date(sec(70)).toISOString(), seconds: 70,
    });
    const resumed = toggleStopwatch(paused, sec(190));
    expect(stopwatchView(resumed, sec(240), 2)).toEqual({ time: "02:00", tone: "running" });
    expect(finishStopwatch(resumed, sec(270))?.patch).toEqual({
      startedAt: at.toISOString(), endedAt: new Date(sec(270)).toISOString(), seconds: 150,
    });
  });

  it("rechecks with the same finished measurement, even after normalization, and clears the sent edits", () => {
    const paused = toggleStopwatch(toggleStopwatch(undefined, start), sec(40));
    const finished = finishStopwatch(toggleStopwatch(paused, sec(160)), sec(210))!;
    const checked = setTodoProgress(emptyDraft(), base, "t1", { done: true }, finished.patch);
    const undone = setTodoProgress(checked, base, "t1", { done: false });
    expect(undone.todos).toEqual({});
    expect(ops(undone)).toEqual([]);
    const recheck = finishStopwatch(finished.timer, sec(500))!;
    expect(recheck.patch).toEqual(finished.patch);
    const draft = normalizeDraft(setTodoProgress(undone, base, "t1", { done: true }, recheck.patch), base);
    const sent = toChanges(draft, base);
    expect(sent.map((k) => k.change)).toEqual([
      { op: "todo.done", todoId: "t1", runDate: base.today, done: true },
      { op: "run.times", todoId: "t1", runDate: base.today, startedAt: at.toISOString(), endedAt: new Date(sec(210)).toISOString(), seconds: 90 },
    ]);
    expect(afterApply(draft, sent, {}, base).todos).toEqual({});
    // Reset removes only the local timer. A subsequent unmeasured recheck writes ordinary progress.
    expect(finishStopwatch(undefined, sec(500))).toBeUndefined();
    expect(ops(setTodoProgress(undone, base, "t1", { done: true }))).toEqual(["todo.done"]);
    expect(ops(checked)).toEqual(["todo.done", "run.times"]);
    expect(setTodo(checked, base, "t1", { minutes: 4 }).todos.t1.seconds).toBeUndefined();
    expect(setTodo(checked, base, "t1", clearTimesPatch()).todos.t1.seconds).toBeUndefined();
  });

  it("keeps ordinary cumulative clicks as unit changes, including a wrap to zero", () => {
    const more = setTodoProgress(emptyDraft(), base, "c1", { units: 2 });
    expect(toChanges(more, base).map((k) => k.change)).toEqual([{ op: "todo.units", todoId: "c1", runDate: base.today, units: 2 }]);
    const zero = setTodoProgress(more, base, "c1", { units: 0 });
    expect(toChanges(zero, base).map((k) => k.change)).toEqual([{ op: "todo.units", todoId: "c1", runDate: base.today, units: 0 }]);
  });

  it("keeps a finished manual time fixed and colors it against the budget", () => {
    const finished = finishStopwatch(toggleStopwatch(undefined, start), sec(120))!.timer;
    expect(toggleStopwatch(finished, sec(500))).toBe(finished);
    expect(stopwatchView(finished, sec(500), 2)).toEqual({ time: "02:00", tone: "finished" });
    expect(stopwatchView(finished, sec(500), 1)).toEqual({ time: "02:00", tone: "finished-late" });
  });
});

describe("diffText", () => {
  it("shows expected, actual and the difference; faster is just a number", () => {
    expect(diffText(15, 12)).toBe("15 → 12 (−3)");
    expect(diffText(15, 17)).toBe("15 → 17 (+2)");
    expect(diffText(15, 15)).toBe("15 → 15 (0)");
    expect(diffText(15, null)).toBe("");
  });
});

describe("actual minutes and the typed field", () => {
  it("a typed number wins over times, times over the recorded value", () => {
    expect(actualMinutes({ typed: 9, startedAt: "2026-12-02T03:00:00Z", endedAt: "2026-12-02T03:20:00Z", recorded: 5 })).toBe(9);
    expect(actualMinutes({ startedAt: "2026-12-02T03:00:00Z", endedAt: "2026-12-02T03:20:00Z", recorded: 5 })).toBe(20);
    expect(actualMinutes({ recorded: 5 })).toBe(5);
    expect(actualMinutes({ startedAt: "2026-12-02T03:00:00Z", recorded: null })).toBeNull(); // running: nothing yet
    expect(actualMinutes({ startedAt: "2026-12-02T03:20:00Z", endedAt: "2026-12-02T03:00:00Z", recorded: null })).toBeNull(); // negative span ignored
  });
  it("only today's recorded minutes count", () => {
    expect(recordedToday({ last_run_date: "2026-12-02", last_run_minutes: 12 }, "2026-12-02")).toBe(12);
    expect(recordedToday({ last_run_date: "2026-12-01", last_run_minutes: 12 }, "2026-12-02")).toBeNull();
  });
  it("parseMinutesInput: empty removes, digits set, junk is ignored", () => {
    expect(parseMinutesInput("")).toBeUndefined();
    expect(parseMinutesInput(" 12 ")).toBe(12);
    expect(parseMinutesInput("99999")).toBe(10000);
    expect(parseMinutesInput("1a")).toBe("ignore");
  });
});

describe("start and stop", () => {
  it("start stores only the start; a restart drops an old stop; clear sets both null", () => {
    let d = setTodo(emptyDraft(), base, "t1", startPatch(at));
    expect(d.todos.t1).toEqual({ startedAt: at.toISOString() });
    expect(timerState(d.todos.t1)).toBe("running");
    d = setTodo(d, base, "t1", { endedAt: "2026-12-02T03:10:00.000Z" });
    expect(timerState(d.todos.t1)).toBe("stopped");
    d = setTodo(d, base, "t1", startPatch(at));
    expect(d.todos.t1.endedAt).toBeUndefined();
    d = setTodo(d, base, "t1", clearTimesPatch());
    expect(d.todos.t1).toEqual({ startedAt: null, endedAt: null });
  });
  it("stop marks a plain todo done, a counter up to the plan's units", () => {
    const todo = { target_count: 1, is_done: false, today_units: 0, other_days_units: 0 };
    expect(stopPatch(at, todo, { units_before: 0, planned_units: 1 })).toEqual({ endedAt: at.toISOString(), done: true });
    expect(stopPatch(at, { ...todo, is_done: true }, { units_before: 0, planned_units: 1 })).toEqual({ endedAt: at.toISOString() });
    const counter = { target_count: 6, is_done: false, today_units: 1, other_days_units: 2 };
    expect(stopPatch(at, counter, { units_before: 1, planned_units: 2 })).toEqual({ endedAt: at.toISOString(), units: 3 });
    expect(stopPatch(at, counter, { units_before: 0, planned_units: 1 })).toEqual({ endedAt: at.toISOString() }); // already at 1
    expect(stopPatch(at, counter, { units_before: 1, planned_units: 9 })).toEqual({ endedAt: at.toISOString(), units: 4 }); // capped by the target
  });
});

describe("the change batch", () => {
  it("a running timer alone sends nothing (no run record yet)", () => {
    expect(ops(setTodo(emptyDraft(), base, "t1", startPatch(at)))).toEqual([]);
  });
  it("stop sends done, then run.times, then the typed minutes", () => {
    let d = setTodo(emptyDraft(), base, "t1", startPatch(new Date("2026-12-02T02:50:00.000Z")));
    d = setTodo(d, base, "t1", stopPatch(at, { target_count: 1, is_done: false, today_units: 0, other_days_units: 0 }, { units_before: 0, planned_units: 1 }));
    d = setTodo(d, base, "t1", { minutes: 14 });
    const changes = toChanges(normalizeDraft(d, base), base).map((k) => k.change);
    expect(changes.map((c) => c.op)).toEqual(["todo.done", "run.times", "todo.minutes"]);
    expect(changes[1]).toEqual({ op: "run.times", todoId: "t1", runDate: "2026-12-02", startedAt: "2026-12-02T02:50:00.000Z", endedAt: at.toISOString() });
  });
  it("times on an already recorded todo go out; clearing sends null and null; minutes need a record", () => {
    expect(toChanges(setTodo(emptyDraft(), base, "t2", clearTimesPatch()), base).map((k) => k.change)).toEqual([
      { op: "run.times", todoId: "t2", runDate: "2026-12-02", startedAt: null, endedAt: null },
    ]);
    expect(ops(setTodo(emptyDraft(), base, "t1", { minutes: 14 }))).toEqual([]); // not recorded: nothing to attach to
    expect(ops(setTodo(emptyDraft(), base, "t2", { minutes: 14 }))).toEqual(["todo.minutes"]);
  });
  it("typing nothing removes a typed value again", () => {
    const d = setTodo(setTodo(emptyDraft(), base, "t2", { minutes: 14 }), base, "t2", { minutes: undefined });
    expect(d.todos).toEqual({});
  });
  it("after apply the times and minutes are removed where they match what was sent", () => {
    const d = setTodo(emptyDraft(), base, "t2", { startedAt: "2026-12-02T02:50:00.000Z", endedAt: at.toISOString(), minutes: 14 });
    const sent = toChanges(d, base);
    expect(afterApply(d, sent, {}).todos).toEqual({});
  });
});

describe("pick reasons", () => {
  it("a changed reason is sent against today's plan; empty clears; unchanged and another plan send nothing", () => {
    const d = withReason(emptyDraft(), "P", "t1", "  접속 못 함 ");
    expect(toChanges(d, base).map((k) => k.change)).toEqual([{ op: "pick.miss", planId: "P", todoId: "t1", reason: "  접속 못 함 " }]);
    expect(ops(withReason(emptyDraft(), "P", "t1", ""))).toEqual([]); // saved is null already
    expect(toChanges(withReason(emptyDraft(), "P", "t9", ""), { ...base, day: { planId: "P", miss: { t9: "x" } } }).map((k) => k.change)).toEqual([
      { op: "pick.miss", planId: "P", todoId: "t9", reason: null },
    ]);
    expect(ops(withReason(emptyDraft(), "OLD", "t1", "x"))).toEqual([]);
    expect(toChanges(withReason(emptyDraft(), "P", "t1", "x"), { ...base, day: undefined })).toEqual([]); // the plan is not loaded yet
  });
  it("normalize drops a reason equal to the saved one or for another plan; the text is capped at 200", () => {
    expect(normalizeDraft(withReason(emptyDraft(), "P", "t1", ""), base).pickMiss).toBeUndefined();
    expect(normalizeDraft(withReason(emptyDraft(), "OLD", "t1", "x"), base).pickMiss).toBeUndefined();
    expect(normalizeDraft(withReason(emptyDraft(), "P", "t1", "x"), base).pickMiss).toEqual({ t1: { planId: "P", reason: "x" } });
    expect(withReason(emptyDraft(), "P", "t1", "가".repeat(300)).pickMiss!.t1.reason).toHaveLength(200);
  });
  it("after apply the reason is removed only when it still equals what was sent", () => {
    const sent = toChanges(withReason(emptyDraft(), "P", "t1", "a"), base);
    expect(afterApply(withReason(emptyDraft(), "P", "t1", "a"), sent, {}).pickMiss).toBeUndefined();
    expect(afterApply(withReason(emptyDraft(), "P", "t1", "ab"), sent, {}).pickMiss).toEqual({ t1: { planId: "P", reason: "ab" } });
  });
  it("reasonText: the typed draft text, else the saved one", () => {
    expect(reasonText(emptyDraft(), "t1", "saved")).toBe("saved");
    expect(reasonText(withReason(emptyDraft(), "P", "t1", ""), "t1", "saved")).toBe("");
  });
});

it("a stored draft with times and reasons is still valid; wrong types are not", () => {
  const d = { ...emptyDraft(), todos: { t1: { startedAt: "x", endedAt: null } }, pickMiss: { t1: { planId: "P", reason: null } } };
  expect(parseDraft(JSON.stringify(d))).not.toBeNull();
  expect(parseDraft(JSON.stringify({ ...d, todos: { t1: { startedAt: 5 } } }))).toBeNull();
  expect(parseDraft(JSON.stringify({ ...d, pickMiss: { t1: { planId: 1, reason: null } } }))).toBeNull();
});

it("failures of the new ops get a short label", () => {
  const ctx = { charName: () => "", entry: () => undefined };
  expect(describeFailure("k", { op: "run.times", todoId: "t", runDate: "d", startedAt: null, endedAt: null }, "완료와 함께 기록하세요", ctx).label).toBe("시간 기록");
  expect(describeFailure("k", { op: "pick.miss", planId: "p", todoId: "t", reason: null }, "x", ctx).label).toBe("사유");
});

import { koMessage } from "../lib/ui/messages";
it("English server messages of the new fields get a Korean hint; Korean ones stay", () => {
  expect(koMessage("started_at", "Use a valid timestamp.")).toBe("시작 시각을 확인하세요");
  expect(koMessage("miss_reason", "too long")).toBe("사유는 200자까지 입력할 수 있습니다");
  expect(koMessage("ended_at", "종료 시각이 서버 시간보다 2분 넘게 앞서 있습니다. 기기의 시계를 확인하세요.")).toContain("2분");
});

import { fasterBy, minutesFromTimes } from "../lib/run-minutes";
describe("minutesFromTimes: half-up, never 0", () => {
  const from = (seconds: number) => minutesFromTimes("2026-12-02T03:00:00.000Z", new Date(Date.parse("2026-12-02T03:00:00.000Z") + seconds * 1000));
  it.each([[0, 1], [29, 1], [30, 1], [89, 1], [90, 2], [12 * 60 + 29, 12], [12 * 60 + 30, 13]])("%is -> %i min", (s, m) => expect(from(s)).toBe(m));
  it("null without both times, with junk, or when the end is before the start", () => {
    expect(minutesFromTimes(null, "2026-12-02T03:00:00Z")).toBeNull();
    expect(minutesFromTimes("2026-12-02T03:00:00Z", undefined)).toBeNull();
    expect(minutesFromTimes("nope", "2026-12-02T03:00:00Z")).toBeNull();
    expect(minutesFromTimes("2026-12-02T03:10:00Z", "2026-12-02T03:00:00Z")).toBeNull();
  });
  it("the execution list uses the same rule", () => {
    expect(actualMinutes({ startedAt: "2026-12-02T03:00:00Z", endedAt: "2026-12-02T03:00:10Z", recorded: null })).toBe(1);
  });
});

describe("fasterBy", () => {
  it("whole minutes saved, 0 when not faster or unknown", () => {
    expect(fasterBy(15, 12)).toBe(3);
    expect(fasterBy(15, 14)).toBe(1);
    expect(fasterBy(15, 15)).toBe(0);
    expect(fasterBy(15, 17)).toBe(0);
    expect(fasterBy(15, null)).toBe(0);
  });
});
