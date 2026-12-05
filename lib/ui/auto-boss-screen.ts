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
  blackout?: boolean;
  map?: { combatBoss?: Boss; rewardBoss?: Boss };
};

export type ScreenRecognition = { phase: "combat" | "reward" | "transition" | "waiting"; boss?: Boss };

function uniqueBoss(check: (boss: Boss) => boolean) {
  const matches = BOSSES.filter(check);
  return matches.length === 1 ? matches[0] : undefined;
}

function isDarkCrop(pixels: Pixels, width: number, height: number) {
  const step = 16;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = 4 * (y * width + x);
      if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 24) return false;
    }
  }
  return true;
}

export function readBossScreen(
  time: number,
  timerPixels: Pixels,
  mapPixels: Pixels,
  practicePixels: () => Pixels,
): ScreenSample {
  const remaining = readTimer(timerPixels, masks);
  const rewardBoss = uniqueBoss((boss) => isRewardMap(mapPixels, masks, boss));
  const combatBoss = rewardBoss ? undefined : uniqueBoss((boss) => isCombatMap(mapPixels, masks, boss));
  if (remaining === null) return {
    time, remaining,
    map: { combatBoss, rewardBoss }, // Display evidence only when there is no readable timer.
    blackout: isDarkCrop(timerPixels, REGIONS.timer.width, REGIONS.timer.height)
      && isDarkCrop(mapPixels, REGIONS.map.width, REGIONS.map.height),
  };
  const normal = rewardBoss !== undefined && matchesLabel(mapPixels, REGIONS.map, masks.normalRewards[rewardBoss]);
  const practiceRegion = practicePixels();
  const practice = PRACTICE_OFFSETS.some(
    (dy) => matchesLabel(practiceRegion, REGIONS.practice, masks.practice, dy),
  );
  return { time, remaining, combatBoss, rewardBoss, normal, practice };
}

export class BossScreenTracker {
  private encounter?: {
    boss?: Boss;
    timer: BossTimer;
    normal: boolean;
    practice: boolean;
    emitted: BossTimer["preview"];
    publishedId?: string;
  };
  private obscuredSince?: number;
  private lastReading?: { time: number; remaining: number };

  observe(sample: ScreenSample) {
    const result = this.measure(sample);
    const { combatBoss, rewardBoss } = sample.map ?? sample;
    const frozen = sample.remaining !== null && this.lastReading?.remaining === sample.remaining
      && sample.time - this.lastReading.time > 2000;
    const timer = this.encounter?.timer;
    let recognition: ScreenRecognition = { phase: "waiting" };
    if (frozen) return { ...result, recognition };
    if (rewardBoss) recognition = { phase: "reward", boss: rewardBoss };
    else if (combatBoss) recognition = { phase: "combat", boss: combatBoss };
    else if (sample.blackout || timer?.phase === "provisional") recognition = { phase: "transition" };
    else if (timer?.phase === "combat" && timer.matchesCombat(sample.time, sample.remaining)) recognition = { phase: "combat" };
    return { ...result, recognition };
  }

  private measure(sample: ScreenSample) {
    const combatBoss = sample.combatBoss;
    if (combatBoss && this.encounter && !this.encounter.boss && this.encounter.timer.matchesCombat(sample.time, sample.remaining)) {
      this.encounter.boss = combatBoss;
    }
    if ((!this.encounter && sample.remaining !== null && !sample.rewardBoss)
      || (combatBoss && this.encounter?.boss !== combatBoss)) {
      this.encounter = { boss: combatBoss, timer: new BossTimer(), normal: false, practice: false, emitted: null };
      this.lastReading = undefined;
      this.obscuredSince = undefined;
    }
    const encounter = this.encounter;
    if (!encounter) return { obscured: false };
    if (encounter.boss && sample.rewardBoss && sample.rewardBoss !== encounter.boss) {
      this.encounter = undefined;
      this.obscuredSince = undefined;
      return { obscured: false };
    }

    const reward = sample.rewardBoss !== undefined && sample.rewardBoss === encounter.boss;
    const combatMap = combatBoss !== undefined && combatBoss === encounter.boss;
    // Recognizing a reward alone doesn't identify the combat that started
    // this timer. Its ticking clock is still useful for a manual result.
    const unmapped = !reward && !combatMap;
    const reading = sample.remaining;
    // A frozen feed is common when a fullscreen game loses its display. A fresh
    // number resumes the same clock, but repeated images alone cannot confirm a clear.
    const frozen = reading !== null && this.lastReading?.remaining === reading
      && sample.time - this.lastReading.time > 2000;
    const repeated = reading !== null && reading === this.lastReading?.remaining;
    if (reading !== null && this.lastReading?.remaining !== reading) {
      this.lastReading = { time: sample.time, remaining: reading };
    }
    if (reading === null || frozen) this.obscuredSince ??= sample.time;
    else this.obscuredSince = undefined;

    if (reward && sample.normal) encounter.normal = true;
    const wasMeasured = encounter.timer.phase !== "waiting";
    const previousStart = encounter.timer.startedAt;
    if (!repeated || frozen) encounter.timer.observe({
      time: sample.time, remaining: frozen ? null : reading, reward, combatMap, unmapped, blackout: sample.blackout,
    });
    const newStart = previousStart !== null && encounter.timer.startedAt !== previousStart;
    if (newStart || (encounter.timer.phase === "waiting" && wasMeasured)) {
      encounter.boss = combatBoss;
      encounter.normal = false;
      encounter.practice = false;
      encounter.emitted = null;
      encounter.publishedId = undefined;
    }
    if (encounter.timer.hasCombatEvidence() || encounter.timer.result) {
      if (sample.practice) encounter.practice = true;
    } else {
      encounter.practice = false;
    }
    const { result, resultTime, preview, startedAt, phase } = encounter.timer;
    const finished = phase === "finished" && result && resultTime !== null
      ? { seconds: result.seconds, endedAt: resultTime, estimated: false }
      : null;
    const measurement = finished ?? (preview !== encounter.emitted ? preview : null);
    encounter.emitted = preview;
    const discard = encounter.practice ? encounter.publishedId : undefined;
    if (discard) encounter.publishedId = undefined;
    const available = measurement && startedAt !== null && !encounter.practice ? {
      id: `capture:${Math.round(startedAt / 1000)}`,
      ...measurement,
      boss: finished ? encounter.boss : undefined,
      normal: !!finished && encounter.normal,
    } satisfies BossMeasurement : undefined;
    if (available) encounter.publishedId = available.id;
    if (finished) {
      this.encounter = undefined;
      this.lastReading = undefined;
      this.obscuredSince = undefined;
    }
    return {
      obscured: this.obscuredSince !== undefined && wasMeasured && !finished,
      measurement: available,
      discard,
    };
  }
}
