import {
  BossTimer, isCombatMap, isRewardMap, matchesLabel, readTimer, REGIONS,
  type Boss as PrototypeBoss, type Calibration, type Pixels, type Shape,
} from "../../scripts/maple-boss-timer/boss-timer";
import manifest from "./auto-boss-masks.json";
import { type Boss, type BossDifficulty, type BossMeasurement } from "./auto-boss-measurement";
import { LucidTimer } from "./lucid-timer";
import { readRecordedMap } from "./recorded-boss-maps";
import { WillTimer, type WillPhase } from "./will-timer";

const STANDARD_OFFSETS = [0, 49];
const WILL_PHASE_ONE_OFFSETS = [0, 34, 49];
const WILL_PHASES = { "will-one": 1, "will-two": 2, "will-three": 3 } as const;
type DiaryCalibration = Calibration & { normalRewards: Record<PrototypeBoss, Shape>; practice: Shape };
const masks = manifest as unknown as DiaryCalibration;
const PROTOTYPE_BOSSES = Object.keys(masks.rewardNames) as PrototypeBoss[];
export const BOSS_CAPTURE_REGIONS = {
  ...REGIONS,
  willReward: { x: 0, y: 300, width: 2560, height: 250 },
} as const;
export const WILL_REWARD_SIZE = { width: 256, height: 25 } as const;

type MapReading = {
  combatBoss?: Boss;
  rewardBoss?: Boss;
  difficulty?: BossDifficulty;
  lucidPhase?: 1 | 2;
  willPhase?: WillPhase;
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
    if (boss === "will" && difficulty !== "H") return {};
    if (stage === "reward") {
      const legacyKaringNormal = boss === "karing" && !difficulty
        && isRewardMap(pixels, masks, boss) && matchesLabel(pixels, REGIONS.map, masks.normalRewards[boss]);
      return { rewardBoss: boss, difficulty: legacyKaringNormal ? "N" : difficulty };
    }
    return {
      combatBoss: boss, difficulty,
      lucidPhase: stage === "lucid-opening" ? 1 : stage === "lucid-tower" ? 2 : undefined,
      willPhase: stage in WILL_PHASES
        ? WILL_PHASES[stage as keyof typeof WILL_PHASES] : undefined,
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

function hasWillRewardPillar(pixels: Pixels) {
  // The tall gold pillars keep their height as the camera pans horizontally.
  let adjacent = 0;
  for (let x = 0; x < WILL_REWARD_SIZE.width; x++) {
    let gold = 0;
    for (let y = 0; y < WILL_REWARD_SIZE.height; y++) {
      const i = 4 * (y * WILL_REWARD_SIZE.width + x);
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
      if (r > 174 && g > 100 && r - b > 85 && g - b > 50) gold++;
    }
    adjacent = gold >= 17 ? adjacent + 1 : 0;
    if (adjacent >= 4) return true;
  }
  return false;
}

export function readBossScreen(
  time: number,
  timerPixels: Pixels,
  mapPixels: Pixels,
  practicePixels: () => Pixels,
  willRewardPixels?: () => Pixels,
): ScreenSample {
  let map = readMap(mapPixels);
  const offsets = map.willPhase === 1 ? WILL_PHASE_ONE_OFFSETS : STANDARD_OFFSETS;
  const remaining = readTimer(timerPixels, masks, offsets);
  if (map.willPhase === 3 && remaining !== null && remaining > 5 && remaining <= 300
    && willRewardPixels && hasWillRewardPillar(willRewardPixels())) {
    map = { rewardBoss: "will", difficulty: "H" };
  }
  const practiceRegion = remaining !== null || map.combatBoss || map.rewardBoss ? practicePixels() : undefined;
  const practice = practiceRegion !== undefined && offsets.some(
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
    id?: number;
    boss?: Boss;
    timer: BossTimer | LucidTimer | WillTimer;
    difficulties: Set<BossDifficulty>;
    rewardDifficulty?: BossDifficulty;
    sameMapClear?: boolean;
    practice: boolean;
    emitted: BossTimer["preview"];
    publishedId?: string;
  };
  private nextEncounterId = 0;
  private obscuredSince?: number;
  private lastReading?: { time: number; remaining: number };

  observe(sample: ScreenSample) {
    const result = this.measure(sample);
    const { combatBoss, rewardBoss } = sample.map ?? sample;
    const frozen = sample.remaining !== null && this.lastReading?.remaining === sample.remaining
      && sample.time - this.lastReading.time > 2000;
    const timer = this.encounter?.timer;
    const encounterId = this.encounter?.practice ? undefined : this.encounter?.id;
    const difficulty = this.encounter?.difficulties.size === 1
      ? [...this.encounter.difficulties][0] : undefined;
    let recognition: ScreenRecognition = { phase: "waiting" };
    if (frozen) return { ...result, recognition, encounterId, difficulty, combatEncounterId: undefined };
    if (rewardBoss === "lucid") {
      if (timer?.phase === "reward" || result.measurement?.boss === "lucid") recognition = { phase: "reward", boss: rewardBoss };
    } else if (rewardBoss) recognition = { phase: "reward", boss: rewardBoss };
    else if (combatBoss) recognition = { phase: "combat", boss: combatBoss };
    else if (sample.blackout || timer?.phase === "provisional") recognition = { phase: "transition" };
    else if (timer?.phase === "combat" && timer.matchesCombat(sample.time, sample.remaining)) recognition = { phase: "combat" };
    const combatEncounterId = recognition.phase === "combat" && timer?.phase === "combat"
      && timer.matchesCombat(sample.time, sample.remaining) ? encounterId : undefined;
    return { ...result, recognition, encounterId, difficulty, combatEncounterId };
  }

  private measure(sample: ScreenSample) {
    const { combatBoss, rewardBoss, difficulty, lucidPhase, willPhase, sameMapClear } = sample.map ?? sample;
    if (combatBoss && combatBoss !== "lucid" && combatBoss !== "will" && this.encounter && !this.encounter.boss
      && this.encounter.timer.matchesCombat(sample.time, sample.remaining)) {
      this.encounter.boss = combatBoss;
    }
    if ((!this.encounter && sample.remaining !== null && !rewardBoss)
      || (combatBoss && this.encounter?.boss !== combatBoss)) {
      this.encounter = {
        boss: combatBoss,
        timer: combatBoss === "will" ? new WillTimer() : combatBoss === "lucid" ? new LucidTimer() : new BossTimer(),
        difficulties: new Set(), practice: false, emitted: null,
      };
      this.lastReading = undefined;
      this.obscuredSince = undefined;
    }
    const encounter = this.encounter;
    if (!encounter) return { obscured: false, measurementEncounterId: undefined };
    if (encounter.boss && rewardBoss && rewardBoss !== encounter.boss) {
      this.encounter = undefined;
      this.obscuredSince = undefined;
      return { obscured: false, measurementEncounterId: undefined };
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
    if ((reading === null && !lucidPhase && !willPhase) || frozen) this.obscuredSince ??= sample.time;
    else this.obscuredSince = undefined;

    const wasMeasured = encounter.timer.phase !== "waiting";
    const previousStart = encounter.timer.startedAt;
    if (!repeated || frozen || encounter.timer instanceof WillTimer) {
      const timerSample = {
        time: sample.time, remaining: frozen ? null : reading, reward, combatMap, unmapped, blackout: sample.blackout,
        lucidPhase: frozen ? undefined : lucidPhase,
        willPhase: frozen ? undefined : willPhase,
      };
      encounter.timer.observe(timerSample);
    }
    const newStart = previousStart !== null && encounter.timer.startedAt !== previousStart;
    if (newStart || (encounter.timer.phase === "waiting" && wasMeasured)) {
      encounter.id = undefined;
      if (encounter.timer instanceof BossTimer) encounter.boss = combatBoss;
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
    if (startedAt !== null) encounter.id ??= ++this.nextEncounterId;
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
    const leftWill = encounter.timer instanceof WillTimer && !combatMap && !reward && !encounter.timer.hasCombatEvidence();
    if (finished || leftWill) {
      this.encounter = undefined;
      this.lastReading = undefined;
      this.obscuredSince = undefined;
    }
    return {
      obscured: this.obscuredSince !== undefined && wasMeasured && !finished,
      measurement: available,
      measurementEncounterId: available ? encounter.id : undefined,
      discard,
    };
  }
}
