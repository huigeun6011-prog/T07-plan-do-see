import { COMBAT_SECONDS, type Boss as PrototypeBoss } from "../../scripts/maple-boss-timer/boss-timer";
import { difficultyBadge, displayName } from "./difficulty";
import type { Stopwatch } from "./exec";
import { LUCID_MAX_SECONDS } from "./lucid-timer";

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
