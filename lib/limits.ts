export const MAX_WEEKLY_BOSSES_PER_CHARACTER = 12;
export const DEFAULT_BOSS_MINUTES = 20; // time of a boss added by hand or by the scheduler import
export const MAX_SOLD_CRYSTALS = 90;

export const DAY_PLAN = {
  BLOCK_MINUTES: 30,
  MULTI_BOSS_BLOCK: { MIN_BOSSES: 3, MINUTES: 29 },
  MIN_BLOCK_FILL: 0.8,
  UNKNOWN_ITEM_MINUTES: 30,
  SWITCH_MINUTES: 0,
  TRANSITION_MINUTES: 1,
  MAX_RECOMMEND_RUNS: 13,
  MAX_BUDGET_MINUTES: 1440,
  MAX_BLOCK_PERMUTATION_RUNS: 7,
};

export function entryKind(tags: string[]): "boss" | "mission" {
  return tags.includes("mission") && !tags.includes("boss") ? "mission" : "boss";
}
