import {
  BossTimer, isCombatMap, isRewardMap, matchesLabel, readTimer, REGIONS,
  type Boss as PrototypeBoss, type Calibration, type Pixels, type Shape,
} from "../../scripts/maple-boss-timer/boss-timer";
import manifest from "./auto-boss-masks.json";
import { type Boss, type BossDifficulty, type BossMeasurement } from "./auto-boss-measurement";
import { LucidTimer } from "./lucid-timer";
import { readRecordedMap } from "./recorded-boss-maps";

const PRACTICE_OFFSETS = [0, 49];
type DiaryCalibration = Calibration & { normalRewards: Record<PrototypeBoss, Shape>; practice: Shape };
const masks = manifest as unknown as DiaryCalibration;
const PROTOTYPE_BOSSES = Object.keys(masks.rewardNames) as PrototypeBoss[];
export const BOSS_CAPTURE_REGIONS = REGIONS;

type MapReading = {
  combatBoss?: Boss;
  rewardBoss?: Boss;
  difficulty?: BossDifficulty;
  lucidPhase?: 1 | 2;
  sameMapClear?: boolean;
};

type ScreenSample = MapReading & {
  time: number;
  remaining: number | null;
  practice?: boolean;
  blackout?: boolean;
  map?: MapReading;
};

export type ScreenRecognition = { phase: "combat" | "reward" | "transition" | "waiting"; boss?: Boss };

function uniquePrototypeBoss(check: (boss: PrototypeBoss) => boolean) {
  const matches = PROTOTYPE_BOSSES.filter(check);
  return matches.length === 1 ? matches[0] : undefined;
}

function readMap(pixels: Pixels): MapReading {
  const recorded = readRecordedMap(pixels);
  if (recorded) {
    const { boss, stage, difficulty } = recorded;
    if (stage === "reward") {
      const legacyKaringNormal = boss === "karing" && !difficulty
        && isRewardMap(pixels, masks, boss) && matchesLabel(pixels, REGIONS.map, masks.normalRewards[boss]);
      return { rewardBoss: boss, difficulty: legacyKaringNormal ? "N" : difficulty };
    }
    return {
      combatBoss: boss, difficulty,
      lucidPhase: stage === "lucid-opening" ? 1 : stage === "lucid-tower" ? 2 : undefined,
      sameMapClear: stage === "same-map",
    };
  }
  const rewardBoss = uniquePrototypeBoss((boss) => isRewardMap(pixels, masks, boss));
  if (rewardBoss) return {
    rewardBoss,
    difficulty: matchesLabel(pixels, REGIONS.map, masks.normalRewards[rewardBoss]) ? "N" : undefined,
  };
  return { combatBoss: uniquePrototypeBoss((boss) => isCombatMap(pixels, masks, boss)) };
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
  const map = readMap(mapPixels);
  const practiceRegion = remaining !== null || map.combatBoss || map.rewardBoss ? practicePixels() : undefined;
  const practice = practiceRegion !== undefined && PRACTICE_OFFSETS.some(
    (dy) => matchesLabel(practiceRegion, REGIONS.practice, masks.practice, dy),
  );
  if (remaining === null) return {
    time, remaining, map, practice,
    blackout: isDarkCrop(timerPixels, REGIONS.timer.width, REGIONS.timer.height)
      && isDarkCrop(mapPixels, REGIONS.map.width, REGIONS.map.height),
  };
  return { time, remaining, ...map, practice };
}

export class BossScreenTracker {
  private encounter?: {
    boss?: Boss;
    timer: BossTimer | LucidTimer;
    difficulties: Set<BossDifficulty>;
    rewardDifficulty?: BossDifficulty;
    sameMapClear?: boolean;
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
    if (rewardBoss === "lucid") {
      if (timer?.phase === "reward" || result.measurement?.boss === "lucid") recognition = { phase: "reward", boss: rewardBoss };
    } else if (rewardBoss) recognition = { phase: "reward", boss: rewardBoss };
    else if (combatBoss) recognition = { phase: "combat", boss: combatBoss };
    else if (sample.blackout || timer?.phase === "provisional") recognition = { phase: "transition" };
    else if (timer?.phase === "combat" && timer.matchesCombat(sample.time, sample.remaining)) recognition = { phase: "combat" };
    return { ...result, recognition };
  }

  private measure(sample: ScreenSample) {
    const { combatBoss, rewardBoss, difficulty, lucidPhase, sameMapClear } = sample.map ?? sample;
    if (combatBoss && combatBoss !== "lucid" && this.encounter && !this.encounter.boss
      && this.encounter.timer.matchesCombat(sample.time, sample.remaining)) {
      this.encounter.boss = combatBoss;
    }
    if ((!this.encounter && sample.remaining !== null && !rewardBoss)
      || (combatBoss && this.encounter?.boss !== combatBoss)) {
      this.encounter = {
        boss: combatBoss, timer: combatBoss === "lucid" ? new LucidTimer() : new BossTimer(),
        difficulties: new Set(), practice: false, emitted: null,
      };
      this.lastReading = undefined;
      this.obscuredSince = undefined;
    }
    const encounter = this.encounter;
    if (!encounter) return { obscured: false };
    if (encounter.boss && rewardBoss && rewardBoss !== encounter.boss) {
      this.encounter = undefined;
      this.obscuredSince = undefined;
      return { obscured: false };
    }

    const reward = rewardBoss !== undefined && rewardBoss === encounter.boss;
    const combatMap = combatBoss !== undefined && combatBoss === encounter.boss;
    if (sameMapClear && combatMap) encounter.sameMapClear = true;
    // Recognizing a reward alone doesn't identify the combat that started
    // this timer. Its ticking clock is still useful for a manual result.
    const unmapped = !reward && (!combatMap || sameMapClear);
    const reading = sample.remaining;
    // A frozen feed is common when a fullscreen game loses its display. A fresh
    // number resumes the same clock, but repeated images alone cannot confirm a clear.
    const frozen = reading !== null && this.lastReading?.remaining === reading
      && sample.time - this.lastReading.time > 2000;
    const repeated = reading !== null && reading === this.lastReading?.remaining;
    if (reading !== null && this.lastReading?.remaining !== reading) {
      this.lastReading = { time: sample.time, remaining: reading };
    }
    if ((reading === null && !lucidPhase) || frozen) this.obscuredSince ??= sample.time;
    else this.obscuredSince = undefined;

    const wasMeasured = encounter.timer.phase !== "waiting";
    const previousStart = encounter.timer.startedAt;
    if (!repeated || frozen) {
      const timerSample = {
        time: sample.time, remaining: frozen ? null : reading, reward, combatMap, unmapped, blackout: sample.blackout,
        lucidPhase: frozen ? undefined : lucidPhase,
      };
      encounter.timer.observe(timerSample);
    }
    const newStart = previousStart !== null && encounter.timer.startedAt !== previousStart;
    if (newStart || (encounter.timer.phase === "waiting" && wasMeasured)) {
      if (!(encounter.timer instanceof LucidTimer)) encounter.boss = combatBoss;
      encounter.difficulties.clear();
      encounter.rewardDifficulty = undefined;
      encounter.practice = false;
      encounter.emitted = null;
      encounter.publishedId = undefined;
    }
    if (encounter.timer.hasCombatEvidence() || encounter.timer.result) {
      if (sample.practice) encounter.practice = true;
      if (!frozen && difficulty && (reward || combatMap)) {
        encounter.difficulties.add(difficulty);
        if (reward) encounter.rewardDifficulty = difficulty;
      }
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
    const pendingBoss = encounter.sameMapClear ? encounter.boss : undefined;
    const verifiedDifficulty = encounter.difficulties.size === 1
      ? finished ? encounter.rewardDifficulty : pendingBoss ? [...encounter.difficulties][0] : undefined
      : undefined;
    const available = measurement && startedAt !== null && !encounter.practice ? {
      id: `capture:${Math.round(startedAt / 1000)}`,
      ...measurement,
      boss: finished ? encounter.boss : pendingBoss,
      difficulty: verifiedDifficulty,
      unverifiedClear: !!pendingBoss && !finished,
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
