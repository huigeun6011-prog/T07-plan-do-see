// Contract of the screenshot recognition module.
// QHD scheduler screen only. Pixels never leave the browser.
export type Difficulty = "이지" | "노멀" | "하드" | "카오스" | "익스트림";

export type RecognizedBoss = { row: number; name: string | null; difficulty: Difficulty | null };

export type RecognitionIssue = {
  row: number;
  field: "bossName" | "difficulty";
  reason: "unreadable" | "ambiguous" | "clipped" | "obstructed";
};

export type SchedulerResult =
  | { kind: "scheduler"; status: "ok" | "partial"; bosses: RecognizedBoss[]; coverage: "visible-only"; issues: RecognitionIssue[] }
  | { kind: "scheduler"; status: "error"; reason: "invalid-image" | "unsupported-layout" | "panel-not-found" };
