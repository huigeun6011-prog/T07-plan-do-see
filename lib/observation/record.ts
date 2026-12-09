// Five-day experiment dates, in Asia/Seoul.
export const OBSERVATION_RANGE = { from: "2026-12-05", to: "2026-12-09" } as const;
export const RULE_CHANGE_DATE = "2026-12-07";

// Video timings replace the entire day's database record.
export const DATE_OVERRIDES = {
  "2026-12-05": {
    note: "영상으로 측정",
    groups: [
      { label: "묶음 1", planned: 900, actual: 1003 },
      { label: "묶음 2", planned: 900, actual: 909 },
      { label: "묶음 3", planned: 900, actual: 845 },
    ],
  },
} as const;

// Player-confirmed correction to a completion recorded in the diary.
export const GROUP_EXCLUSIONS = [
  {
    date: "2026-12-06",
    titlePart: "선택받은 세렌",
    reason: "하드 선택받은 세렌 미처치 (DB의 완료 표시는 실제 처치가 아님)",
  },
] as const;
