import { automaticTarget, bossTargets, manualBossTargets, type Boss, type BossDifficulty, type BossMeasurement, type BossTarget } from "./auto-boss-measurement";

export type OverlaySubject = { kind: "combat" | "result"; id: string };
export type OverlayChoice = { scope: string; encounterId: string; target: BossTarget };

export function capturePlanScopes(owner: string, day: string, plan: { root_id: string; id: string }) {
  const pending = JSON.stringify([owner, day, plan.root_id]);
  return { pending, encounter: JSON.stringify([pending, plan.id]) };
}

export function plannedOverlayTargets(order: readonly string[], targets: readonly BossTarget[], eligible: (id: string) => boolean) {
  const byId = new Map(targets.map((target) => [target.todoId, target]));
  return order.flatMap((id) => {
    const target = byId.get(id);
    return target && eligible(id) ? [target] : [];
  });
}

export function recognizedCharacter(boss: Boss | undefined, difficulty: BossDifficulty | undefined, targets: readonly BossTarget[]) {
  if (!boss) return undefined;
  const matches = manualBossTargets({ boss, difficulty }, targets);
  const first = matches[0];
  return first && matches.every((target) => target.characterId === first.characterId) ? first : undefined;
}

export function chooseOverlaySubject(
  pinned: OverlaySubject | undefined, combatId: string | undefined, pendingIds: readonly string[],
): OverlaySubject | undefined {
  if (pinned) {
    const stillPresent = pinned.kind === "combat" ? pinned.id === combatId : pendingIds.includes(pinned.id);
    return stillPresent ? pinned : undefined;
  }
  if (combatId) return { kind: "combat", id: combatId };
  const oldest = pendingIds[0];
  return oldest === undefined ? undefined : { kind: "result", id: oldest };
}

export function matchingOverlayChoice(choice: OverlayChoice | undefined, scope: string | null, encounterId: string | undefined) {
  return choice && choice.scope === scope && choice.encounterId === encounterId ? choice.target : undefined;
}

export function resolveCaptureTarget(measurement: BossMeasurement, targets: readonly BossTarget[], manual?: BossTarget) {
  const matches = bossTargets(measurement, targets);
  if (manual) return matches.find((target) => target.todoId === manual.todoId);
  return automaticTarget(matches);
}
