# 0009 — Daily plan: kind `daily`, picks over weekly todos, immutable

- **Status:** accepted (human decisions of 2026-12-02; nothing was built when this was written)
- **Date:** 2026-12-02

The one-confirm rule and the C08 evidence path were superseded by [0012 — Daily plan revisions](0012-daily-plan-revisions.md).

## Context

Task 6 wants plan, do and see linked, and it wants to expose how plans keep missing. A weekly plan gives one plan-versus-actual point a week. The owner's real routine is decided daily: "I have N minutes today, what should I do?". The data already has a weekly plan with the todos of all registrations, run records per todo per Seoul day, a versioned plan row and a retro that works per plan. The weekly rings and progress must not be counted twice.

## Decision

1. A daily plan is a `plan` row of kind `daily`, one per Seoul day (the existing unique index `plan_one_per_period` already gives that). It stores the budget `N` minutes, whether the picks came from the recommendation (`recommended`) or from the human (`own`), and the confirm time (the row's `created_at`, server clock).
2. It owns picks in a new table `plan_pick` (weekly todo, planned checks, position, doping block, snapshots of title, minutes and doping, `units_before`). A pick only SELECTS a weekly todo; completion stays on the weekly todo and its run record, so weekly rings, progress and the `todo_state` view never double count.
3. The human gives only a time budget; the algorithm chooses over all characters; the human accepts the result or picks his own set; either way he confirms ONCE.
4. The plan is made once per day and is immutable after the confirm, so it keeps its meaning. The retro measures against it with three groups: planned and done, planned and not done, done but not planned (anything done before the confirm counts as not planned). The plan is advisory: it can be exceeded, missed or ignored.
5. Task 6 criterion C08 (an edit keeps the old plan) is shown on the weekly plan header, which stays editable with history, and on the versioned registrations; the daily plan is not editable by design.
6. The confirm is an immediate server action, not a draft `Change`, so a stale draft in `localStorage` cannot replay it; it is idempotent (double click, two tabs) through one insert statement and the unique index.

## Alternatives considered

- Separate `day_plan` tables: needs a second unique index and a new column for the improvement todo link; the improvement mechanism (`saveImprovement`, `todo.source_plan_id`) works unchanged on a `plan` row.
- Copying todos per day plan: double counts completion, rejected.
- An editable daily plan: the human pointed out that a plan he can rewrite always "was followed".
- Only weekly plans: one data point a week, too little to see how plans miss.

## Consequences

- One additive schema change on production (widen the `period_kind` CHECK, three nullable plan columns, one table): needs a fresh `/export` and the human's OK; rollback while `plan_pick` is empty is `DROP TABLE plan_pick`.
- `getRetro`, `listRetroHistory` and `listPlansNeedingRetro` must not treat daily plans as weekly ones; the export and `contracts/pds-schema-v2.json` grow.
- Immutability is enforced in the app (no update function, `editPlan` rejects `daily`), not by a database trigger; revisit if another writer appears.
