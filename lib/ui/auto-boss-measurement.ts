import { COMBAT_SECONDS, type Boss as PrototypeBoss } from "../../scripts/maple-boss-timer/boss-timer";
import type { WeekTodo } from "../../db/week";
import { difficultyBadge, displayName } from "./difficulty";
import { setTodoProgress, type Baseline, type Draft } from "./draft";
import { finishStopwatch, type Stopwatch } from "./exec";
import { LUCID_MAX_SECONDS } from "./lucid-timer";
import { todoClickProgress } from "./week-draft";

export const BOSS_NAMES = {
  limbo: "림보",
  karing: "카링",
  hyungseong: "찬란한 흉성",
  lotus: "스우",
  bellona: "벨로나",
  slime: "가디언 엔젤 슬라임",
  verusHilla: "진 힐라",
  darknell: "듄켈",
  gloom: "더스크",
  lucid: "루시드",
  will: "윌",
  kalos: "감시자 칼로스",
  adversary: "최초의 대적자",
} satisfies Record<PrototypeBoss, string> & Record<string, string>;

export type Boss = keyof typeof BOSS_NAMES;
export type BossDifficulty = "E" | "N" | "H" | "C" | "X";

export type BossMeasurement = {
  id: string;
  boss?: Boss;
  difficulty?: BossDifficulty;
  seconds: number;
  endedAt: number;
  estimated?: boolean;
  unverifiedClear?: boolean;
};

export type BossTarget = {
  todoId: string;
  title: string;
  characterId: string;
  character: string;
  imageUrl: string | null;
};

function targetBoss(title: string): Boss | undefined {
  const name = displayName(title).replace(/\s+/g, "");
  if (name === "흉성") return "hyungseong";
  return (Object.keys(BOSS_NAMES) as Boss[]).find((boss) => BOSS_NAMES[boss].replace(/\s+/g, "") === name);
}

export function bossTargets(measurement: BossMeasurement, targets: readonly BossTarget[]) {
  return measurement.boss && measurement.difficulty && !measurement.estimated && !measurement.unverifiedClear
    ? manualBossTargets(measurement, targets) : [];
}

export function manualBossTargets(measurement: BossMeasurement, targets: readonly BossTarget[]) {
  if (!measurement.boss) return targets;
  return targets.filter((target) => targetBoss(target.title) === measurement.boss
    && (!measurement.difficulty || difficultyBadge(target.title)?.letter === measurement.difficulty));
}

export function automaticTarget(targets: readonly BossTarget[]) {
  return targets.length === 1 ? targets[0] : undefined;
}

export function formatBossDuration(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function parseBossDuration(text: string, boss?: Boss) {
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(text.trim());
  if (!match) return undefined;
  const seconds = 60 * Number(match[1]) + Number(match[2]);
  return seconds <= (boss === "lucid" ? LUCID_MAX_SECONDS : COMBAT_SECONDS) ? seconds : undefined;
}

export function measuredStopwatch(measurement: BossMeasurement): Stopwatch {
  const elapsedMs = measurement.seconds * 1000;
  return {
    status: "finished",
    startedAt: measurement.endedAt - elapsedMs,
    changedAt: measurement.endedAt,
    elapsedMs,
  };
}

export function canAttachBossMeasurement(draft: Draft, base: Baseline, todoId: string, timer: Stopwatch | undefined) {
  const saved = base.todos[todoId];
  return !!saved && !saved.is_done && saved.minutes === null
    && (saved.target_count === 1 || saved.today_units === 0)
    && !draft.todos[todoId] && !timer;
}

export function stageBossMeasurement(
  draft: Draft, base: Baseline,
  todo: Pick<WeekTodo, "id" | "other_days_units">,
  measurement: BossMeasurement, existingTimer: Stopwatch | undefined,
) {
  if (!canAttachBossMeasurement(draft, base, todo.id, existingTimer)) return undefined;
  const progress = todoClickProgress({ ...base.todos[todo.id], other_days_units: todo.other_days_units });
  const finished = finishStopwatch(measuredStopwatch(measurement), measurement.endedAt);
  if (!finished) return undefined;
  return {
    timer: finished.timer,
    draft: setTodoProgress(draft, base, todo.id, progress, finished.patch),
  };
}

export function unstageBossMeasurement(draft: Draft, base: Baseline, todoId: string): Draft {
  const saved = base.todos[todoId];
  if (!saved) return draft;
  const progress = saved.target_count === 1 ? { done: saved.is_done } : { units: saved.today_units };
  return setTodoProgress(draft, base, todoId, progress);
}
