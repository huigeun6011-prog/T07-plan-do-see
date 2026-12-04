# Plan 0005 — Task 7: the five-day run (PARKED, the human will decide)

- **Status:** parked. Nothing here is decided. Do not build any of it before the human says so.
- **Source of truth:** `docs/TASK-7.md` card 5 (criteria T07-C04 to C15, C23 to C27, C132).

## What the task requires

- Use the app WITH authentication for exactly five distinct Seoul dates (T07-C07). The observation window (the five dates) is fixed on day 1; records outside it should not be entered into the authed app, and the migrated task 6 records are outside the window (whether graders count them is unknown).
- On day 1 fix: one question sentence, one metric, its unit, the calculation rule and the planning rule, as plain sentences, once (T07-C04 to C06). Also state missing, duplicate and outlier handling, the rounding rule and the week start day (T07-C23 to C27).
- Change ONE planning rule after the day 2 records and before the first day 3 record (T07-C09 to C12): record the time of the change, the reason, and pointers to the day 1 and day 2 records.
- Compare before and after with the same metric, the same unit and the same calculation rule (T07-C13 to C15). A worse or unchanged result is reported as it is.
- The screen total or average must equal the hand sum of the five days' records (T07-C132).

## What the app lacks for this (to build later)

- An input for the real kill time read from video (seconds) and a measurement source field (manual or auto) on a run record, or another way to hold the reference time.
- A rule change record (time, reason, pointers to the day 1 and day 2 records) and a five-day summary view that computes the metric before and after the change.
- A window definition per account (the five dates) so that the summary ignores other dates.

## Calendar idea (human, 2026-12-04)

The weekly reset is Thursday 00:00 KST. Two days before the reset (for example Tuesday and Wednesday) and three days after it (Thursday, Friday, Saturday) make the same weekly bosses reappear, so before and after can be compared on the same bosses. A registered time frozen by an earlier run stays until the week ends, so a change inside one week would only reach bosses that were not cleared yet. If login and the evidence are ready by Tuesday 2026-12-08 the run could be 12/8 and 12/9, then 12/10 to 12/12; otherwise one week later. The days need not be consecutive and records on other dates must not be entered.

## Metric options discussed

1. Mean absolute error between the registered time and the real kill time per boss, in seconds. Real time read by the human from a video (the human said reading it is no burden). Planning rule changed before day 3: "update registered times to the last real times" (the existing retro question `등록 시간, 바꿀까요?` or a manual edit). This fits the wording "planning rule" and the purpose of the diary. Recommended by the Orchestrator.
2. Plan completion rate. Rejected: the human completes the whole weekly plan anyway, so it would stay near 100 percent, and a fixed `오늘 N분` does not fit because the available time changes every day.
3. The auto-timer module as the change, metric = error of the recorded time against the video time (manual stopwatch before, module after). Weak against the wording "planning rule" (it changes how time is measured), confounds the comparison and needs the module ready before day 3; fits only if it is framed as a measurement rule and kept behind a single switch. The human builds the module separately.

## Open decisions

The question, the metric, the unit, the rule change, the dates, whether the auto-timer module stays part of the run, and the input for the video time.
