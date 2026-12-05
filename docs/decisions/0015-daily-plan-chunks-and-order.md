# 0015 — Recommendation order and daily plan revisions

- **Status:** Accepted 2026-12-05
- **Amends:** [0010 — Doping levels and blocks](0010-doping-levels-and-blocks.md), [0012 — Revise today's plan](0012-daily-plan-revisions.md)

## Decision

Use 30-minute packing for the initial automatic recommendation. Keep every selected boss and counter batch whole. Show each character's resulting order in one row. Manual arrangement and reordering can cross the recommendation's 30-minute boundaries.

Store plan position and existing doping information in `plan_pick`. Older rows with a numbered group and a null `block_level` remain readable in their stored order.

Drag to reorder within a character's row. First and last pins and completed positions constrain valid moves. Saving a new order for a confirmed plan creates a version under the same root using an owner- and date-scoped expected-version check. The new version retains pick identities, notes and completion baselines.

## Consequences

Plan positions persist on confirmation and reloading. Prior versions remain in history and share underlying work records with the new version.
