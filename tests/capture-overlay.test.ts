import { describe, expect, it } from "vitest";
import { BossScreenTracker } from "../lib/ui/auto-boss-screen";
import { bossTargets, manualBossTargets, type BossMeasurement, type BossTarget } from "../lib/ui/auto-boss-measurement";
import { capturePlanScopes, chooseOverlaySubject, matchingOverlayChoice, plannedOverlayTargets, recognizedCharacter, resolveCaptureTarget } from "../lib/ui/capture-overlay";

const limbo = { todoId: "1", title: "노말 림보", characterId: "a", character: "아델", imageUrl: null };
const secondLimbo = { ...limbo, todoId: "2", characterId: "b", character: "호영" };
const will = { ...limbo, todoId: "3", title: "하드 윌" };
const targets: BossTarget[] = [limbo, secondLimbo, will];
const clear: BossMeasurement = { id: "measurement", boss: "limbo", difficulty: "N", seconds: 125, endedAt: 200_000 };

describe("capture overlay choices", () => {
  it("offers eligible registered plan picks in saved order and derives character from matching evidence", () => {
    expect(plannedOverlayTargets(["3", "missing", "2", "1"], targets, (id) => id !== "2"))
      .toEqual([will, limbo]);
    expect(recognizedCharacter("limbo", "N", targets)).toBeUndefined();
    expect(recognizedCharacter("will", "H", targets)).toBe(will);
    expect(recognizedCharacter(undefined, undefined, [will])).toBeUndefined();
  });

  it("keeps just one review subject while the picker is open and never switches it on removal", () => {
    const pinned = chooseOverlaySubject(undefined, undefined, ["first", "second"]);
    expect(pinned).toEqual({ kind: "result", id: "first" });
    expect(chooseOverlaySubject(pinned, "new-combat", ["second", "first", "third"])).toEqual(pinned);
    expect(chooseOverlaySubject(pinned, undefined, ["second"])).toBeUndefined();
    expect(chooseOverlaySubject(undefined, "new-combat", ["second"])).toEqual({ kind: "combat", id: "new-combat" });
    expect(chooseOverlaySubject({ kind: "combat", id: "old" }, "new-combat", ["second"])).toBeUndefined();
  });

  it("honors a manual target only for the same capture encounter and plan scope", () => {
    const choice = { scope: "today:plan-v1", encounterId: "capture:1:1", target: secondLimbo };
    expect(matchingOverlayChoice(choice, choice.scope, choice.encounterId)).toBe(secondLimbo);
    expect(matchingOverlayChoice(choice, "today:plan-v2", choice.encounterId)).toBeUndefined();
    expect(matchingOverlayChoice(choice, "tomorrow:plan-v1", choice.encounterId)).toBeUndefined();
    expect(matchingOverlayChoice(choice, choice.scope, "capture:1:2")).toBeUndefined();
    expect(matchingOverlayChoice(choice, choice.scope, "capture:2:1")).toBeUndefined();
    expect(matchingOverlayChoice(undefined, choice.scope, choice.encounterId)).toBeUndefined();
  });

  it("keeps pending measurements through a plan revision while invalidating the encounter choice", () => {
    const plan = { root_id: "plan", id: "revision1" };
    const old = capturePlanScopes("owner", "today", plan);
    const revised = capturePlanScopes("owner", "today", { ...plan, id: "revision2" });
    expect(revised.pending).toBe(old.pending);
    expect(revised.encounter).not.toBe(old.encounter);
    expect(capturePlanScopes("other", "today", plan).pending).not.toBe(old.pending);
    expect(capturePlanScopes("owner", "tomorrow", plan).pending).not.toBe(old.pending);
  });

  it("uses a manual target to resolve a verified result but leaves conflict, estimates, and uncertainty in review", () => {
    expect(resolveCaptureTarget(clear, targets)).toBeUndefined();
    expect(resolveCaptureTarget(clear, [limbo])).toBe(limbo);
    expect(resolveCaptureTarget(clear, targets, secondLimbo)).toBe(secondLimbo);
    expect(resolveCaptureTarget(clear, [limbo, will], will)).toBeUndefined();
    for (const result of [
      { ...clear, estimated: true }, { ...clear, unverifiedClear: true },
      { ...clear, difficulty: undefined }, { ...clear, boss: undefined },
    ]) {
      expect(bossTargets(result, targets)).toEqual([]);
      expect(resolveCaptureTarget(result, targets, secondLimbo)).toBeUndefined();
    }
    expect(manualBossTargets({ boss: undefined }, targets)).toEqual(targets);
  });
});

describe("tracker identity for the capture overlay", () => {
  const combat = (tracker: BossScreenTracker, second: number, remaining: number, practice = false) =>
    tracker.observe({ time: second * 1000, combatBoss: "limbo", remaining, practice });

  it("ties a published result to the established combat, and issues a new token for the same boss next time", () => {
    const tracker = new BossScreenTracker();
    expect(combat(tracker, 5, 1195).combatEncounterId).toBeUndefined();
    const start = combat(tracker, 6, 1194);
    expect(start.combatEncounterId).toBeDefined();
    expect(combat(tracker, 7, 1193).combatEncounterId).toBe(start.combatEncounterId);
    const reward = (second: number, remaining: number) =>
      tracker.observe({ time: second * 1000, rewardBoss: "limbo", difficulty: "N", remaining });
    expect(reward(45, 299).measurement).toBeUndefined();
    const result = reward(46, 298);
    expect(result.measurement?.boss).toBe("limbo");
    expect(result.measurementEncounterId).toBe(start.combatEncounterId);
    expect(result.combatEncounterId).toBeUndefined();
    expect(combat(tracker, 100, 1199).combatEncounterId).toBeUndefined();
    const next = combat(tracker, 101, 1198);
    expect(next.combatEncounterId).toBeDefined();
    expect(next.combatEncounterId).not.toBe(start.combatEncounterId);
  });

  it("offers no manual combat lock on practice or the first reading of a restarted countdown", () => {
    const practice = new BossScreenTracker();
    combat(practice, 5, 1195, true);
    expect(combat(practice, 6, 1194, true).combatEncounterId).toBeUndefined();
    const restarted = new BossScreenTracker();
    combat(restarted, 5, 1195);
    const first = combat(restarted, 6, 1194).combatEncounterId;
    expect(combat(restarted, 30, 1199).combatEncounterId).toBeUndefined();
    const second = combat(restarted, 31, 1198).combatEncounterId;
    expect(second).toBeDefined();
    expect(second).not.toBe(first);
  });
});
