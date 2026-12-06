import { COMBAT_SECONDS, type Phase, type Result, type Sample } from "../../scripts/maple-boss-timer/boss-timer";

export type WillPhase = 1 | 2 | 3;
type WillSample = Sample & { willPhase?: WillPhase };
type Reading = { time: number; remaining: number };

const CLOCK_TOLERANCE_MS = 3000;
const OPENING_TOLERANCE_SECONDS = 10;
const PHASE_EXIT_SECONDS = 5;
const REWARD_SECONDS = 300;
const REWARD_ENTRY_TOLERANCE_SECONDS = 15;
const MAX_PHASE_GAP_MS = 20_000;
const MAX_FINISH_GAP_MS = 8_000;

function deadline({ time, remaining }: Reading) {
  return time + remaining * 1000;
}

export class WillTimer {
  phase: Phase = "waiting";
  startedAt: number | null = null;
  result: Result | null = null;
  resultTime: number | null = null;
  readonly preview = null;
  private opening?: Reading;
  private combat?: { phase: WillPhase; time: number };
  private phaseThreeEnd?: number;
  private rewardOpening?: Reading;

  matchesCombat(time: number, remaining: number | null) {
    return this.startedAt !== null && remaining !== null
      && Math.abs(time + remaining * 1000 - (this.startedAt + COMBAT_SECONDS * 1000)) <= CLOCK_TOLERANCE_MS;
  }

  hasCombatEvidence() {
    return this.opening !== undefined || this.combat !== undefined;
  }

  observe({ time, remaining, willPhase, reward }: WillSample) {
    if (this.combat && time - this.combat.time > MAX_PHASE_GAP_MS) this.reset();
    const combat = this.combat;
    if (this.startedAt === null || !combat) {
      this.readOpening(time, remaining, willPhase);
      return;
    }

    if (reward && remaining !== null && this.phaseThreeEnd !== undefined) {
      this.readReward({ time, remaining }, this.startedAt, this.phaseThreeEnd);
      return;
    }
    this.rewardOpening = undefined;
    if (remaining === null || willPhase === undefined) {
      if (remaining !== null && remaining > PHASE_EXIT_SECONDS && !this.matchesCombat(time, remaining)) this.reset();
      else this.phase = "unreadable";
      return;
    }

    // Each combat map must continue the original 20-minute clock in order.
    if (this.matchesCombat(time, remaining) && willPhase >= combat.phase && willPhase <= combat.phase + 1) {
      this.combat = { phase: willPhase, time };
      this.phaseThreeEnd = undefined;
      this.phase = "combat";
    } else if (willPhase === 3 && combat.phase === 3 && remaining <= PHASE_EXIT_SECONDS
      && time - combat.time <= MAX_FINISH_GAP_MS) {
      this.phaseThreeEnd ??= time + (remaining - PHASE_EXIT_SECONDS) * 1000;
      this.phase = "provisional";
    } else if (willPhase === 1 && remaining >= COMBAT_SECONDS - OPENING_TOLERANCE_SECONDS) {
      this.reset();
      this.readOpening(time, remaining, willPhase);
    }
  }

  private readOpening(time: number, remaining: number | null, willPhase?: WillPhase) {
    if (willPhase !== 1 || remaining === null) {
      this.opening = undefined;
      return;
    }
    const current = { time, remaining };
    const first = this.opening;
    if (first && time > first.time && time - first.time <= CLOCK_TOLERANCE_MS
      && Math.abs(deadline(first) - deadline(current)) <= CLOCK_TOLERANCE_MS) {
      if (remaining === first.remaining) return;
      if (remaining < first.remaining) {
        this.startedAt = deadline(first) - COMBAT_SECONDS * 1000;
        this.combat = { phase: 1, time };
        this.phase = "combat";
        return;
      }
    }
    this.opening = remaining >= COMBAT_SECONDS - OPENING_TOLERANCE_SECONDS ? current : undefined;
  }

  private readReward(current: Reading, startedAt: number, phaseThreeEnd: number) {
    // Backdate from the new five-minute clock and agree with the P3 exit.
    const end = deadline(current) - REWARD_SECONDS * 1000;
    const seconds = Math.round((end - startedAt) / 1000);
    if (current.remaining > REWARD_SECONDS || current.remaining < REWARD_SECONDS - REWARD_ENTRY_TOLERANCE_SECONDS
      || Math.abs(end - phaseThreeEnd) > CLOCK_TOLERANCE_MS || seconds < 0 || seconds > COMBAT_SECONDS) {
      this.rewardOpening = undefined;
      return;
    }
    const first = this.rewardOpening;
    if (first && current.time > first.time && current.time - first.time <= CLOCK_TOLERANCE_MS
      && Math.abs(deadline(first) - deadline(current)) <= CLOCK_TOLERANCE_MS) {
      if (current.remaining === first.remaining) return;
      if (current.remaining < first.remaining) {
        this.resultTime = deadline(first) - REWARD_SECONDS * 1000;
        this.result = { seconds: Math.round((this.resultTime - startedAt) / 1000), source: "reward" };
        this.phase = "finished";
        return;
      }
    }
    this.rewardOpening = current;
    this.phase = "reward";
  }

  private reset() {
    this.phase = "waiting";
    this.startedAt = null;
    this.opening = undefined;
    this.combat = undefined;
    this.phaseThreeEnd = undefined;
    this.rewardOpening = undefined;
  }
}
