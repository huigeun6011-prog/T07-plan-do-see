import { expect, it } from "vitest";
import { computeObservation, parseObservationRange, type ObservationRows } from "../lib/observation/compute";
import { DATE_OVERRIDES, GROUP_EXCLUSIONS, OBSERVATION_RANGE } from "../lib/observation/record";

const [day1, day2, day3, day4, day5] = ["2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09"] as const;
const time = (day: string, clock: string) => new Date(`${day}T${clock}+09:00`);
const version = (id: string, date: string, clock: string) => ({ id, date, created_at: time(date, clock) });
const pick = (plan_id: string, todo_id: string, block_no: number | null, planned_minutes: number, title = `Boss ${todo_id}`) =>
  ({ plan_id, todo_id, block_no, planned_minutes, title, character_id: `character-${block_no}` });

function run(run_date: string, todo_id: string, start: string | null, end: string | null, actual_seconds: number | null = null): ObservationRows["runs"][number] {
  return {
    todo_id, run_date, started_at: start ? time(run_date, start) : null, ended_at: end ? time(run_date, end) : null,
    actual_seconds, done: true, use_yn: "Y",
  };
}

const rows: ObservationRows = {
  versions: [
    version("1", day1, "19:00:00"), version("2", day2, "19:00:00"),
    version("42", day4, "22:23:00"), version("41", day4, "20:52:00"), version("5", day5, "19:45:00"),
  ],
  picks: [
    pick("1", "ignore", 1, 1),
    pick("2", "a", 1, 18), pick("2", "b", 2, 20, `Hard ${GROUP_EXCLUSIONS[0].titlePart}`),
    pick("41", "c", 1, 13), pick("41", "d", 1, 17), pick("41", "e", 2, 29),
    pick("42", "d", 3, 14), pick("42", "c", 3, 10),
    pick("5", "f", 1, 20), ...[14, 10, 1, 1, 1, 3].map((minutes, i) => pick("5", `group-${i}`, 2, minutes)),
    pick("5", "extra-0", null, 5),
  ],
  runs: [
    run(day1, "ignore", "20:00:00", "21:00:00"),
    run(day2, "a", "20:00:00", "20:16:30", 913), run(day2, "b", "21:00:00", "21:30:00"),
    run(day3, "unplanned", "20:00:00", "21:00:00"),
    run(day4, "c", "21:39:18", "21:53:30", 852), run(day4, "d", "21:54:01", "22:10:16", 975),
    run(day5, "f", "21:30:03", "21:46:49"),
    run(day5, "group-0", "20:30:29", "20:42:00"), run(day5, "group-1", "20:42:10", "20:50:00"),
    run(day5, "group-2", "20:50:05", "20:51:00"), run(day5, "group-3", "20:51:05", "20:52:00"),
    ...Array.from({ length: 6 }, (_, i) => run(day5, `extra-${i}`, `21:0${i}:00`, `21:0${i}:50`)),
    run(day5, "group-4", "21:20:10", "21:21:00"), run(day5, "group-5", "21:21:05", "21:22:36"),
  ],
};

const report = computeObservation(OBSERVATION_RANGE, rows);

it("uses the version in force at first start and keeps a retired, unrun block", () => {
  expect(report.days[3].groups).toMatchObject([
    { label: "캐릭터 1", bosses: ["Boss c", "Boss d"], planned: 1800, actual: 1858, overtime: 58, source: "DB" },
    { label: "캐릭터 2", planned: 1740, actual: null, overtime: null, exclusion: { code: "not run" } },
  ]);
});

it("uses the last clear and first start across off-plan runs, and ignores null blocks", () => {
  expect(report.days[4].groups).toMatchObject([
    { planned: 1200, actual: 1006, overtime: 0 },
    { planned: 1800, actual: 3127, overtime: 1327 },
  ]);
});

it("uses stored seconds for a single boss and applies the manual Seren correction", () => {
  expect(report.days[1].groups).toMatchObject([
    { planned: 1080, actual: 913, overtime: 0, source: "DB" },
    { source: "수동", overtime: null, exclusion: { code: "manual exclusion", label: GROUP_EXCLUSIONS[0].reason } },
  ]);
});

it("uses only video measurements for the entire override date", () => {
  expect(report.days[0]).toMatchObject({
    note: DATE_OVERRIDES[day1].note,
    groups: [
      { label: "묶음 1", planned: 900, actual: 1003, overtime: 103, source: "수동", bosses: [] },
      { label: "묶음 2", planned: 900, actual: 909, overtime: 9, source: "수동" },
      { label: "묶음 3", planned: 900, actual: 845, overtime: 0, source: "수동" },
    ],
    summary: { count: 3, total: 112, mean: "37.3" },
  });
});

it("excludes incomplete, untimed and deleted runs and leaves an empty mean", () => {
  const result = computeObservation({ from: day3, to: day3 }, {
    versions: [version("3", day3, "19:00:00")],
    picks: [pick("3", "u", 1, 5), pick("3", "v", 1, 5), pick("3", "w", 2, 5), pick("3", "x", 3, 5)],
    runs: [
      run(day3, "u", "20:00:00", "20:06:00"), { ...run(day3, "v", null, null), done: false },
      run(day3, "w", null, null), { ...run(day3, "x", "21:00:00", "21:06:00"), use_yn: "N" },
    ],
  });
  expect(result.days[0].groups.map((group) => group.exclusion?.code)).toEqual(["incomplete", "no timestamps", "not run"]);
  expect(result.days[0].summary).toEqual({ count: 0, total: 0, mean: null });
});

it("includes empty days and matches the experiment hand totals", () => {
  expect(report.days.map((day) => day.date)).toEqual([day1, day2, day3, day4, day5]);
  expect(report.days[2].groups).toEqual([]);
  expect(report.before).toEqual({ count: 4, total: 112, mean: "28.0" });
  expect(report.after).toEqual({ count: 3, total: 1385, mean: "461.7" });
  expect(report.all).toEqual({ count: 7, total: 1497, mean: "213.9" });
});

it("rounds single-boss durations before summing and rounds a midpoint mean up", () => {
  const result = computeObservation({ from: day3, to: day3 }, {
    versions: [version("old", day3, "19:00:00"), version("new", day3, "20:00:00")],
    picks: [pick("old", "a", 1, 2), pick("new", "a", 1, 1), pick("new", "b", 2, 1), pick("new", "c", 3, 1), pick("new", "d", 4, 1)],
    runs: [
      run(day3, "a", "20:00:00", "20:01:00.500"), run(day3, "b", "21:00:00", "21:01:00.350"),
      run(day3, "c", "22:00:00", "22:01:00"), run(day3, "d", "23:00:00", "23:01:00"),
    ],
  });
  expect(result.days[0].groups.map(({ actual }) => actual)).toEqual([61, 60, 60, 60]);
  expect(result.all).toEqual({ count: 4, total: 1, mean: "0.3" });
});

it("adds whole overtime seconds when multi-boss spans include milliseconds", () => {
  const runs = rows.runs.map((record) => {
    if (record.todo_id === "d") return { ...record, ended_at: time(day4, "22:10:16.057") };
    if (record.todo_id === "group-5") return { ...record, ended_at: time(day5, "21:22:36.191") };
    return record;
  });
  const result = computeObservation(OBSERVATION_RANGE, { ...rows, runs });
  expect(result.days[3].groups[0]).toMatchObject({ actual: 1858, overtime: 58 });
  expect(result.days[4].groups[1]).toMatchObject({ actual: 3127, overtime: 1327 });
  expect(result.before).toEqual({ count: 4, total: 112, mean: "28.0" });
  expect(result.after).toEqual({ count: 3, total: 1385, mean: "461.7" });
  expect(result.all).toEqual({ count: 7, total: 1497, mean: "213.9" });
});

it("accepts stored single-boss seconds without timestamps", () => {
  const result = computeObservation({ from: day3, to: day3 }, {
    versions: [version("3", day3, "19:00:00")],
    picks: [pick("3", "a", 1, 1)], runs: [run(day3, "a", null, null, 75)],
  });
  expect(result.days[0].groups).toMatchObject([{ planned: 60, actual: 75, overtime: 15 }]);
});

it("validates both query endpoints as calendar dates in ascending order", () => {
  expect(parseObservationRange({ from: "2028-02-29", to: "2028-02-29" })).toEqual({ from: "2028-02-29", to: "2028-02-29" });
  for (const from of ["2026-02-29", "2026-1-01", "2026-12-10", "0000-01-01", [day1, day1], undefined]) {
    expect(parseObservationRange({ from, to: day5 })).toEqual(OBSERVATION_RANGE);
  }
  expect(parseObservationRange({ from: day2 })).toEqual(OBSERVATION_RANGE);
});
