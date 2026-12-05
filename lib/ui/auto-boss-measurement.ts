import { COMBAT_SECONDS, type Boss } from "../../scripts/maple-boss-timer/boss-timer";
import { difficultyBadge, displayName } from "./difficulty";
import type { Stopwatch } from "./exec";

export const BOSS_NAMES: Record<Boss, string> = {
  limbo: "림보",
  karing: "카링",
  hyungseong: "찬란한 흉성",
};

export type BossMeasurement = {
  id: string;
  boss?: Boss;
  normal: boolean;
  seconds: number;
  endedAt: number;
  estimated?: boolean;
};

export type BossTarget = {
  todoId: string;
  title: string;
  characterId: string;
  character: string;
  imageUrl: string | null;
};

function targetBoss(title: string): Boss | undefined {
  const name = displayName(title);
  if (name === "흉성") return "hyungseong";
  return (Object.keys(BOSS_NAMES) as Boss[]).find((boss) => BOSS_NAMES[boss] === name);
}

export function bossTargets(measurement: BossMeasurement, targets: readonly BossTarget[]) {
  return measurement.boss && measurement.normal && !measurement.estimated ? manualBossTargets(measurement, targets) : [];
}

export function manualBossTargets(measurement: BossMeasurement, targets: readonly BossTarget[]) {
  if (!measurement.boss) return targets;
  return targets.filter((target) => targetBoss(target.title) === measurement.boss
    && (!measurement.normal || difficultyBadge(target.title)?.letter === "N"));
}

export function automaticTarget(targets: readonly BossTarget[], characterHint: string | undefined) {
  if (characterHint !== undefined) {
    const matches = targets.filter((target) => target.characterId === characterHint);
    if (matches.length === 1) return matches[0];
    if (targets.length > 1) return undefined;
  }
  return targets.length === 1 ? targets[0] : undefined;
}

export function formatBossDuration(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function parseBossDuration(text: string) {
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(text.trim());
  if (!match) return undefined;
  const seconds = 60 * Number(match[1]) + Number(match[2]);
  return seconds <= COMBAT_SECONDS ? seconds : undefined;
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
