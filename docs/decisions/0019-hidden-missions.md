# 0019 — Hidden missions: a third `entry.use_yn` value, `H`

- **Status:** accepted
- **Date:** 2026-12-21

## Context

The owner wants to switch a mission off for a while: it must vanish from the home tab, the day-plan candidates, the summary totals, the retro comparisons and the export view, exactly like a deleted one, but come back with one click from the edit tab. Hidden stays hidden until restored (no weekly reset). Bosses are out of scope.

Every read already filters `entry.use_yn = 'Y'`, and `syncRecurringTodos` (ADR 0004, 0011) retires or revives the current period's todos from the current entry row.

## Decision

- `entry.use_yn` also accepts `'H'` (hidden). No new column. Only the `entry` check constraint is widened; other tables keep `Y`/`N`.
- `hideEntry` flips the live row of a mission (tags: `mission`, not `boss`) from `Y` to `H` and runs the same todo sync as a delete. `restoreEntry` flips `H` back to `Y` and runs the sync again, which revives or creates the current period's todo. The row keeps its id, version and sort order, so nothing is copied.
- Because no read matches `H`, nothing else changes: home, day plan, summary, retro and boss-limit counts see a hidden mission as gone. The export lists the row with `use_yn: "H"` (deleted rows already appear there as `N`), so a backup keeps it.
- Restoring fails with the usual title message when a live mission with the same name was created meanwhile (`entry_one_per_title` only covers `Y`).
- The edit tab calls `PUT /api/entries/[id]/hidden` right away (not through the draft) and refreshes; `loadRegistration` returns `hidden` for the small collapsed list with a restore button.
- Schema: `db/schema.sql` drops and re-adds `entry_use_yn_check` with `('Y','N','H')`; rerunning it changes nothing.

## Alternatives considered

- A nullable `hidden_at` column: every `entry` read (about twenty) would need a second filter, and one missed place would leak a hidden mission.
- Putting hide in the draft (`Change[]`): more code in the draft, normalizer and apply labels for a rare action.
- Hiding only from the plan: the owner asked for delete-like behavior.

## Consequences

- The schema must be applied before the code is deployed; otherwise `H` is rejected by the old check.
- A todo that has a not-done run record stays retired on restore, as after an edit-after-delete (the sync never revives such todos).
- A mission with a recorded done run stays visible for that week, as for a delete.

## Amendment (2026-12-21, owner feedback)

- A hidden mission now also retires a todo that has a done run record (`syncRecurringTodos`: the `retired` clause skips the done-record exception when an `H` row exists). Records are never deleted; restoring runs the new `unhidden` clause, which sets such a todo back to `Y`. A delete keeps the old behavior.
- The edit tab no longer has a collapsed list. A hidden mission stays in its character's mission row, dimmed, with an eye button that restores it (`listHiddenEntries` still feeds `reg.hidden`).
- Missions hidden before this change keep their visible todo until the next sync. One-off SQL for the production branch (run only with the owner's OK): `UPDATE todo t SET use_yn = 'N' WHERE t.use_yn = 'Y' AND EXISTS (SELECT 1 FROM entry e WHERE e.root_id = t.entry_id AND e.owner_id = t.owner_id AND e.use_yn = 'H') AND NOT EXISTS (SELECT 1 FROM entry e WHERE e.root_id = t.entry_id AND e.use_yn = 'Y');` Restoring then revives them.

## Amendment 2 (2026-12-21, owner feedback): hiding goes through the draft

- The eye button in the edit tab no longer calls the server. It changes the draft (`draft.entries.hide`: root id → wanted hidden state) like every other edit, so nothing is sent before `반영`, a reload before `반영` drops it, and the change shows up as a changed tile.
- `반영` sends `entry.hide` / `entry.restore` in the same batch (`db/changes.ts`, calling `hideEntry` / `restoreEntry`); order inside the batch: deletes, restores, edits, hides, adds, orders. Bosses, other owners' entries and entries in the wrong state fail with the usual per-change message; a restore that collides with a live title fails the same way as before.
- `PUT /api/entries/[id]/hidden` and `HiddenMissions.tsx` are removed (nothing else used them). The baseline now carries the hidden missions (`BaseEntry.hidden`, listed last), and `entriesOf` marks them `hidden`.
- No schema change.
