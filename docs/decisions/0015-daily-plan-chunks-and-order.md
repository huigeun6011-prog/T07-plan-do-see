# 0015 — Thirty-minute daily plan chunks and order revisions

- **Status:** Accepted 2026-12-05
- **Amends:** [0010 — Doping levels and blocks](0010-doping-levels-and-blocks.md), [0012 — Revise today's plan](0012-daily-plan-revisions.md)

## Decision

Show daily work in whole-run groups of up to 30 planned minutes per character. Keep existing doping block eligibility. A run or counter batch that exceeds 30 minutes stays together in its own group. Boss-to-boss transition time continues to be tracked separately.

Store the group in `plan_pick.block_no`. A numbered group with a null `block_level` is an undoped group. Levels 2 and 3 retain their established meanings. Older unnumbered picks keep their saved order and can be displayed in groups derived from that order. This uses the existing nullable columns.

Drag to reorder within a group. First and last pins, character visits, and completed positions constrain valid moves. Saving a new order for a confirmed plan creates a version under the same root using an owner- and date-scoped expected-version check. The new version copies the previous picks and completion baselines with new positions.

## Consequences

Planning, confirmation, and reloading agree on group boundaries. The prior plan remains in history and the underlying work records are shared with the new version. A reader that predates this change may interpret a numbered undoped group as a doping block, so rolling back the app requires retaining the new read behavior for these rows.
