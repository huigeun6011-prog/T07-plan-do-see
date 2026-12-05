# 0016 — Save active run seconds

- **Status:** Accepted 2026-12-06

## Decision

Store a nullable whole-second active duration on a run record. The automatic measurement and the manual stopwatch both submit it when the owner checks the boss and applies the changes. A manual stopwatch excludes time spent paused. The existing minute value still drives planning and retro calculations.

The weekly boss card reads the saved seconds from the current period's latest active run for that boss. When a run only has saved minutes, display the minute value. Start and end timestamps represent clock time and can include pauses.

## Consequences

Existing rows need no backfill. The added column is nullable, and the schema change can be reapplied. Apply the schema before releasing the app code that reads it. The owner must approve the production change and download the existing export first. Subsequent exports include the new run field.
