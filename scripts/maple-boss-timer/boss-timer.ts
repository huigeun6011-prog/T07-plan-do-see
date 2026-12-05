export const REGIONS = {
  map: { x: 80, y: 10, width: 420, height: 110 },
  timer: { x: 1080, y: 120, width: 390, height: 130 },
  practice: { x: 1180, y: 215, width: 245, height: 90 },
} as const;

export type Boss = "limbo" | "karing" | "hyungseong";
type Point = readonly [number, number];
type Region = typeof REGIONS[keyof typeof REGIONS];
export type Shape = { lit: Point[]; dark: Point[] };
export type Calibration = {
  timerLabel: Shape;
  rewardNames: Record<Boss, Shape>;
  combatNames: Record<Boss, Shape[]>;
};
export type Pixels = Uint8Array | Uint8ClampedArray;

const DIGITS = [0b0111111, 0b0000110, 0b1011011, 0b1001111, 0b1100110,
  0b1101101, 0b1111101, 0b0000111, 0b1111111, 0b1101111];
const DIGIT_X = [1235, 1274, 1361, 1400];
const SECONDS_PER_MINUTE = 60;
const COMBAT_SECONDS = 20 * SECONDS_PER_MINUTE;
const EXIT_SECONDS = 5 * SECONDS_PER_MINUTE;
const FIRST_COMBAT_SECONDS = COMBAT_SECONDS - 30;
const CLOCK_TOLERANCE_SECONDS = 3;

function pixelIndex(region: Region, x: number, y: number) {
  return ((y - region.y) * region.width + x - region.x) * 4;
}

function matchShape(pixels: Pixels, region: Region, shape: Shape, dx: number, dy: number) {
  let lit = 0;
  let dark = 0;
  for (const [x, y] of shape.lit) {
    const index = pixelIndex(region, x + dx, y + dy);
    if (Math.min(pixels[index], pixels[index + 1], pixels[index + 2]) >= 137) lit++;
  }
  for (const [x, y] of shape.dark) {
    const index = pixelIndex(region, x + dx, y + dy);
    if (Math.min(pixels[index], pixels[index + 1], pixels[index + 2]) < 134) dark++;
  }
  return 0.8 * lit / shape.lit.length + 0.2 * dark / shape.dark.length;
}

function litPixel(pixels: Pixels, x: number, y: number) {
  const index = pixelIndex(REGIONS.timer, x, y);
  const r = pixels[index];
  const g = pixels[index + 1];
  const b = pixels[index + 2];
  return r > 158 && g > 101 && (r - b > 42 || b > 148);
}

function litSegment(pixels: Pixels, x: number, y: number, bottom: boolean) {
  // The lower bar can be partially covered by a gold game message. Use
  // multiple rows and the bar's width instead of checking a single pixel.
  if (bottom) {
    let rows = 0;
    for (let dy = -2; dy <= 2; dy++) {
      let count = 0;
      for (let dx = -9; dx <= 9; dx++) {
        if (litPixel(pixels, x + dx, y + dy)) count++;
      }
      if (count >= 10) rows++;
    }
    return rows >= 2;
  }
  let count = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (litPixel(pixels, x + dx, y + dy)) count++;
    }
  }
  return count >= 5;
}

const SEGMENTS = [[15, 1], [30, 13], [30, 37], [15, 49], [5, 37], [5, 13], [15, 26]];

function readDigit(pixels: Pixels, x: number, y: number, leading: boolean) {
  let lit = 0;
  for (let segment = 0; segment < SEGMENTS.length; segment++) {
    const [dx, dy] = SEGMENTS[segment];
    if (litSegment(pixels, x + dx, y + dy, segment === 3)) lit |= 1 << segment;
  }
  if (leading && (lit === 0 || lit === (1 << 3))) return 0;
  return DIGITS.indexOf(lit);
}

export function readTimer(pixels: Pixels, calibration: Calibration): number | null {
  // The supplied game layout uses two panel heights. Check both with a
  // small tolerance and read the digits relative to the best label match.
  let bestScore = 0.86;
  let bestOffset: number | null = null;
  for (const center of [0, 49]) {
    for (let offset = center - 2; offset <= center + 2; offset++) {
      const score = matchShape(pixels, REGIONS.timer, calibration.timerLabel, 0, offset);
      if (score > bestScore) {
        bestScore = score;
        bestOffset = offset;
      }
    }
  }
  if (bestOffset === null) return null;
  const digits = DIGIT_X.map((x, index) => readDigit(pixels, x, 131 + bestOffset, index === 0));
  if (digits.includes(-1) || digits[2] > 5) return null;
  const seconds = (10 * digits[0] + digits[1]) * 60 + 10 * digits[2] + digits[3];
  return seconds <= COMBAT_SECONDS ? seconds : null;
}

export function matchesLabel(pixels: Pixels, region: Region, name: Shape, baseOffset = 0) {
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      if (matchShape(pixels, region, name, dx, baseOffset + dy) >= 0.87) return true;
    }
  }
  return false;
}

export function isRewardMap(pixels: Pixels, calibration: Calibration, boss: Boss) {
  return matchesLabel(pixels, REGIONS.map, calibration.rewardNames[boss]);
}

export function isCombatMap(pixels: Pixels, calibration: Calibration, boss: Boss) {
  return calibration.combatNames[boss].some((name) => matchesLabel(pixels, REGIONS.map, name));
}

export type Sample = {
  time: number;
  remaining: number | null;
  reward: boolean;
  combatMap?: boolean;
};
export type Phase = "waiting" | "combat" | "unreadable" | "provisional" | "reward" | "finished";
export type Result = { seconds: number; source: "reset" | "reward" };
type Reading = { time: number; remaining: number };

function countdownEnd(reading: Reading) {
  return reading.time + 1000 * reading.remaining;
}

function agree(first: Reading, second: Reading) {
  return Math.abs(countdownEnd(first) - countdownEnd(second)) <= 1000 * CLOCK_TOLERANCE_SECONDS;
}

export class BossTimer {
  phase: Phase = "waiting";
  result: Result | null = null;
  resultTime: number | null = null;
  private startCandidate: Reading | null = null;
  private combat: Reading | null = null;
  private startTime = 0;
  private exitCandidate: Reading | null = null;
  private rewardCandidate: Reading | null = null;

  observe(sample: Sample) {
    if (sample.remaining === null) {
      if (this.combat) {
        this.phase = sample.reward ? "reward" : "unreadable";
      }
      return;
    }
    const current = { time: sample.time, remaining: sample.remaining };
    const isOpening = !sample.reward && current.remaining >= FIRST_COMBAT_SECONDS;
    if (!this.combat) {
      const verifiedCombat = !sample.reward && sample.combatMap === true;
      const candidate = this.startCandidate;
      if (candidate && agree(candidate, current)) {
        const openingConfirmed = isOpening && candidate.remaining >= FIRST_COMBAT_SECONDS;
        const combatConfirmed = verifiedCombat && current.time > candidate.time
          && current.remaining < candidate.remaining;
        if (openingConfirmed || combatConfirmed) {
          this.startTime = countdownEnd(candidate) - 1000 * COMBAT_SECONDS;
          this.combat = current;
          this.phase = "combat";
          this.result = null;
          this.resultTime = null;
          this.startCandidate = null;
          return;
        }
        // A repeated frame is not evidence of a ticking combat clock.
        if (verifiedCombat && current.remaining === candidate.remaining) return;
      }
      this.startCandidate = isOpening || (verifiedCombat && current.remaining > EXIT_SECONDS) ? current : null;
      return;
    }

    if (sample.reward && current.remaining > 0 && current.remaining <= EXIT_SECONDS) {
      this.phase = "reward";
      if (this.rewardCandidate && agree(this.rewardCandidate, current)) {
        this.finish(current);
      } else {
        this.rewardCandidate = current;
      }
      return;
    }
    this.rewardCandidate = null;

    if (agree(this.combat, current)) {
      this.combat = current;
      this.phase = "combat";
      this.exitCandidate = null;
      return;
    }
    if (this.exitCandidate && agree(this.exitCandidate, current)) {
      this.phase = "provisional";
      return;
    }
    if (current.remaining <= EXIT_SECONDS && current.remaining >= EXIT_SECONDS - 5) {
      this.exitCandidate = current;
      this.phase = "provisional";
      return;
    }
    if (isOpening || current.time - this.startTime > 1000 * (COMBAT_SECONDS + EXIT_SECONDS)) {
      this.combat = null;
      this.exitCandidate = null;
      this.startCandidate = isOpening ? current : null;
      this.phase = "waiting";
      return;
    }
    this.phase = "unreadable";
  }

  private finish(current: Reading) {
    const reset = this.exitCandidate && agree(this.exitCandidate, current) ? this.exitCandidate : null;
    const finishReading = reset ?? current;
    const clearTime = countdownEnd(finishReading) - 1000 * EXIT_SECONDS;
    const elapsed = Math.round((clearTime - this.startTime) / 1000);
    if (elapsed >= 0 && elapsed <= COMBAT_SECONDS) {
      this.result = { seconds: elapsed, source: reset ? "reset" : "reward" };
      this.resultTime = clearTime;
      this.phase = "finished";
    } else {
      this.phase = "waiting";
    }
    this.combat = null;
    this.exitCandidate = null;
    this.rewardCandidate = null;
  }
}
