# Plan 0005 — Task 7 five-day observation

The player confirmed the doping-group experiment discussed with the boss-timer agent on December 5, 2026. Day 1 uses the December 5 diary activity. After it was complete, its ALEPH process entry was saved and verified on December 6. The portal displays December 6 for both the observation start and the Day 1 entry. The [de-identified observation record](../observations/five-day-observations-2026-12.md) links the original observation date, verified durations and archived input text.

The grading requirements are in [Task 7, card 5](../TASK-7.md). The live ALEPH Task 7 form describes the process-entry order.

## Question and rules

**Question.** Does lowering the planning cap to 29 minutes for doping groups with at least three bosses reduce the amount by which a group runs past its own planned duration?

| Item | Rule |
| --- | --- |
| Observation unit | One 30-minute doping activation and its preplanned boss group on one character. Record the planned group before starting it. |
| Metric and unit | Mean overtime per doping group, in seconds. For each group, overtime is `max(0, actual seconds − planned seconds)`. A group planned for 29 minutes and finished in 30 minutes 20 seconds contributes 80 seconds. |
| Days 1 and 2 | Use the existing 30-minute cap regardless of boss count. |
| Days 3 to 5 | Keep the 30-minute cap for one or two bosses. Use 29 minutes for three or more bosses. Change this cap only. |
| Planned duration | Use the group duration agreed before departure. Multiply the agreed minutes by 60 for the calculation. Keep the relevant plan version if the plan changes later. |
| Actual duration | Time from the doping activation through the last boss clear. In video, use the first one-second sample showing the chosen 30-minute buff activate or refresh. Use the same marker throughout. Include loading, moves and any time between bosses within the group. |
| Missing values | When a saved plan, activation or final clear cannot be verified, mark the group missing and report the excluded count. A group with no valid observations has no daily mean. |
| Duplicates | Count an activation once. Confirm both endpoints and keep the final verified row if a local note was corrected. |
| Outliers | Keep valid overruns. Document excluded practice runs, incomplete groups and rows with an unverified start or finish. |
| Rounding | Use whole seconds per group, sum unrounded overtime, and round the displayed mean to one decimal place. |
| Week start | Thursday at 00:00 Asia/Seoul. |

## Five-day record

- Record five actual Seoul dates from the diary. Put the observed date and the ALEPH entry date in each note.
- After writing Day 2 and before starting the first Day 3 group, record the time and reason for the cap change and refer to the Day 1 and Day 2 entries. The remaining play dates depend on when the groups were actually run.
- Compare days 1–2 with days 3–5 using the same group-level formula. Divide the total overtime in each period by its verified group count, and check screen results against the hand totals for T07-C132.
- The diary stores plan versions, pick-level planned minutes and boss run times. Use the recording or a separate timed note for doping activation and the last clear. Keep raw game recordings and diary exports in private storage. A dedicated group timing and five-day comparison view remain unbuilt.

## Handoff for the remaining entries

Write both the private observation notes and the ALEPH description in **English** from Day 2 onward. The Day 1 private record already uses English. The Day 1 ALEPH description was entered in Korean.

1. After the observed Seoul date has ended, take the group composition and planned minutes from the diary plan version saved before each group started. Read the actual start and final clear from the video or timed notes. For video, reuse the Day 1 marker: the recurring 30-minute buff icon with a red jagged top and a pale blue center appears or resets to about 29 minutes. The first sample showing the clear timer marks the end.
2. Append de-identified evidence to [the repository observation record](../observations/five-day-observations-2026-12.md). Use the Day 1 columns for the plan confirmation time, planned duration, video start, final clear, actual duration and overtime. Note excluded groups and why they were excluded.
3. In ALEPH, open Task 7 and expand `과정 기록 남기기`. Select the masked range containing the number of verified groups (Day 1 used `1-4` for three groups). Fill `개인정보를 제거한 로컬 원본 행 설명` with the English summary below. Keep the observed date and the ALEPH entry date explicit in Seoul time, and omit character and account identifiers. The form stores an identifier derived from the description, so retain the de-identified figures in the observation record.
4. Use the button for the requested day and verify the new entry and its server date in the process list. After entering Day 2, write the separate rule-change entry in English once the cap has changed and before the first Day 3 group starts. Include the change time in Seoul, the reason, and references to the Day 1 and Day 2 entries.

```text
Day [N]. Observed on [YYYY-MM-DD], entered on [YYYY-MM-DD] (Asia/Seoul).
Planning rule: [cap by boss count]. Metric: mean overtime per verified doping
group, in seconds. Overtime is max(0, actual seconds minus planned seconds).
Verified groups: [count]. Planned / actual / overtime seconds: [one triple
per group]. Total overtime: [sum] s. Mean: [sum] / [count] = [mean] s
[use "unavailable" for the mean when no group could be verified].
Excluded groups: [count and reasons].
```
