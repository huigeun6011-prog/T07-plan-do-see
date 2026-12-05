import { COMBAT_SECONDS, type Phase, type Result, type Sample } from "../../scripts/maple-boss-timer/boss-timer";

type LucidSample = Sample & { lucidPhase?: 1 | 2 };
type Reading = { time: number; remaining: number };
const REWARD_SECONDS = 300;
const OPENING_TOLERANCE = 6;
const REWARD_ENTRY_TOLERANCE = 15;
const MAX_TRANSITION_MS = 30_000;
export const LUCID_MAX_SECONDS = COMBAT_SECONDS + 45;

function clockEnd(time: number, remaining: number) {
  return time + remaining * 1000;
}

function ticks(previous: Reading | undefined, current: Reading) {
  return previous !== undefined && current.time > previous.time && current.remaining < previous.remaining
    && Math.abs(clockEnd(previous.time, previous.remaining) - clockEnd(current.time, current.remaining)) <= 3000;
}

export class LucidTimer {
  phase: Phase = "waiting";
  startedAt: number | null = null;
  result: Result | null = null;
  resultTime: number | null = null;
  readonly preview = null;
  private opening?: Reading;
  private lastCombat?: Reading;
  private phaseTwo?: { enteredAt: number; seenAt: number };
  private rewardOpening?: Reading;

  matchesCombat(time: number, remaining: number | null) {
    return this.lastCombat !== undefined && remaining !== null
      && Math.abs(clockEnd(time, remaining) - clockEnd(this.lastCombat.time, this.lastCombat.remaining)) <= 3000;
  }

  hasCombatEvidence() {
    return this.opening !== undefined || this.startedAt !== null;
  }

  observe(sample: LucidSample) {
    const { time, remaining, lucidPhase, reward } = sample;
    if (this.startedAt !== null && (time - this.startedAt > (LUCID_MAX_SECONDS + REWARD_ENTRY_TOLERANCE) * 1000
      || (reward && remaining !== null && remaining > REWARD_SECONDS))) {
      this.reset();
    }
    if (remaining === null) {
      if (lucidPhase === 2 && this.phaseTwo) this.phaseTwo.seenAt = time;
      if (this.startedAt !== null && !(reward && this.phase === "reward")) this.phase = "unreadable";
      return;
    }

    const current = { time, remaining };
    if (lucidPhase === 1 && remaining >= COMBAT_SECONDS - OPENING_TOLERANCE
      && (this.startedAt === null || !this.matchesCombat(time, remaining))) {
      if (this.startedAt !== null) this.reset();
      if (this.opening && ticks(this.opening, current)) {
        this.startedAt = clockEnd(this.opening.time, this.opening.remaining) - COMBAT_SECONDS * 1000;
        this.lastCombat = current;
        this.phase = "combat";
      } else {
        this.opening = current;
      }
      return;
    }
    if (this.startedAt === null) {
      this.opening = undefined;
      return;
    }
    if (lucidPhase) {
      if (lucidPhase === 2) {
        // The normal P2 countdown resumes the P1 clock. Establish that link
        // before accepting the shorter P3/transition clocks on the same map.
        if (!this.phaseTwo && Math.abs(clockEnd(time, remaining) - clockEnd(this.startedAt, COMBAT_SECONDS)) > 3000) return;
        this.phaseTwo = { enteredAt: this.phaseTwo?.enteredAt ?? time, seenAt: time };
      }
      this.lastCombat = current;
      this.rewardOpening = undefined;
      this.phase = "combat";
      return;
    }

    // The clock tower lobby uses the same name as the reward room. Require a
    // recent second phase and an independently ticking reward clock near 5:00.
    if (!reward || remaining <= 0 || remaining > REWARD_SECONDS || !this.phaseTwo
      || time - this.phaseTwo.seenAt > MAX_TRANSITION_MS) return;
    const first = this.rewardOpening;
    if (first && ticks(first, current)) {
      const end = clockEnd(first.time, first.remaining) - REWARD_SECONDS * 1000;
      const seconds = Math.round((end - this.startedAt) / 1000);
      if (seconds < 0 || seconds > LUCID_MAX_SECONDS || end < this.phaseTwo.enteredAt) return;
      this.result = { seconds, source: "reward" };
      this.resultTime = end;
      this.phase = "finished";
    } else {
      this.rewardOpening = remaining >= REWARD_SECONDS - REWARD_ENTRY_TOLERANCE ? current : undefined;
      if (this.rewardOpening) this.phase = "reward";
    }
  }

  private reset() {
    this.phase = "waiting";
    this.startedAt = null;
    this.opening = undefined;
    this.lastCombat = undefined;
    this.phaseTwo = undefined;
    this.rewardOpening = undefined;
  }
}
