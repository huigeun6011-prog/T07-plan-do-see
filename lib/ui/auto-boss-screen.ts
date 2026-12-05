import {
  BossTimer, isCombatMap, isRewardMap, matchesLabel, readTimer, REGIONS,
  type Boss, type Calibration, type Pixels, type Shape,
} from "../../scripts/maple-boss-timer/boss-timer";
import manifest from "./auto-boss-masks.json";
import { BOSS_NAMES, type BossMeasurement } from "./auto-boss-measurement";

const BOSSES = Object.keys(BOSS_NAMES) as Boss[];
const PRACTICE_OFFSETS = [0, 49];
type DiaryCalibration = Calibration & { normalRewards: Record<Boss, Shape>; practice: Shape };
const masks = manifest as unknown as DiaryCalibration;
export const BOSS_CAPTURE_REGIONS = REGIONS;

type ScreenSample = {
  time: number;
  remaining: number | null;
  combatBoss?: Boss;
  rewardBoss?: Boss;
  normal?: boolean;
  practice?: boolean;
};

function uniqueBoss(check: (boss: Boss) => boolean) {
  const matches = BOSSES.filter(check);
  return matches.length === 1 ? matches[0] : undefined;
}

export function readBossScreen(
  time: number,
  timerPixels: Pixels,
  mapPixels: Pixels,
  practicePixels: () => Pixels,
): ScreenSample {
  const remaining = readTimer(timerPixels, masks);
  if (remaining === null) return { time, remaining };
  const rewardBoss = uniqueBoss((boss) => isRewardMap(mapPixels, masks, boss));
  const combatBoss = rewardBoss ? undefined : uniqueBoss((boss) => isCombatMap(mapPixels, masks, boss));
  const normal = rewardBoss !== undefined && matchesLabel(mapPixels, REGIONS.map, masks.normalRewards[rewardBoss]);
  const practiceRegion = combatBoss || rewardBoss ? practicePixels() : undefined;
  const practice = practiceRegion !== undefined && PRACTICE_OFFSETS.some(
    (dy) => matchesLabel(practiceRegion, REGIONS.practice, masks.practice, dy),
  );
  return { time, remaining, combatBoss, rewardBoss, normal, practice };
}

// A single pending encounter ties the eventual reward room to its earlier combat map.
export class BossScreenTracker {
  private encounter?: { boss: Boss; timer: BossTimer; normal: boolean; practice: boolean };
  private obscuredSince?: number;
  private lastReading?: { time: number; remaining: number };

  observe(sample: ScreenSample) {
    if (sample.combatBoss && this.encounter?.boss !== sample.combatBoss) {
      this.encounter = { boss: sample.combatBoss, timer: new BossTimer(), normal: false, practice: false };
      this.lastReading = undefined;
      this.obscuredSince = undefined;
    }
    const encounter = this.encounter;
    if (!encounter) return { obscured: false };
    if (sample.rewardBoss && sample.rewardBoss !== encounter.boss) {
      this.encounter = undefined;
      this.obscuredSince = undefined;
      return { obscured: false };
    }

    const reward = sample.rewardBoss === encounter.boss;
    const combatMap = sample.combatBoss === encounter.boss;
    const reading = sample.remaining !== null && (reward || combatMap) ? sample.remaining : null;
    // A frozen feed is common when a fullscreen game loses its display. A fresh
    // number resumes the same clock, but repeated images alone cannot confirm a clear.
    const frozen = reading !== null && this.lastReading?.remaining === reading
      && sample.time - this.lastReading.time > 2000;
    const repeatedReward = reward && reading === this.lastReading?.remaining;
    if (reading !== null && this.lastReading?.remaining !== reading) {
      this.lastReading = { time: sample.time, remaining: reading };
    }
    if (reading === null || frozen) this.obscuredSince ??= sample.time;
    else this.obscuredSince = undefined;

    if (sample.practice) encounter.practice = true;
    if (reward && sample.normal) encounter.normal = true;
    const wasMeasured = encounter.timer.phase !== "waiting";
    if (reward || combatMap || wasMeasured) {
      encounter.timer.observe({ time: sample.time, remaining: frozen || repeatedReward ? null : reading, reward, combatMap });
    }
    if (encounter.timer.phase === "waiting" && wasMeasured) {
      encounter.normal = false;
      encounter.practice = sample.practice === true;
    }
    const result = encounter.timer.result;
    const endedAt = encounter.timer.resultTime;
    if (encounter.timer.phase === "finished" && result && endedAt !== null) {
      this.encounter = undefined;
      this.lastReading = undefined;
      this.obscuredSince = undefined;
      return {
        obscured: false,
        measurement: encounter.practice ? undefined : {
          id: `${encounter.boss}:${Math.round(endedAt / 1000)}`,
          boss: encounter.boss, normal: encounter.normal, seconds: result.seconds, endedAt,
        } satisfies BossMeasurement,
      };
    }
    return { obscured: this.obscuredSince !== undefined && wasMeasured && encounter.timer.phase !== "finished" };
  }
}
