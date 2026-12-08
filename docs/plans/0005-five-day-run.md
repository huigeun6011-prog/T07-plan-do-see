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
| Days 3 to 5 | Keep the 30-minute cap for one or two bosses. Use 29 minutes for three or more bosses. Change this cap only. The first implementation (2026-12-07) limited only the doping block; on 2026-12-08 it was corrected to apply to the whole recommended group (a 30-minute request fills at most 29 when the group has three or more bosses). The same day pinned bosses (fixed first or last, or must-use) were also counted together with the recommended bosses of their group, so two pinned plus two recommended bosses in one stretch count as four. Same rule, no second change; see the observation record. |
| Planned duration | Use the group duration agreed before departure. Multiply the agreed minutes by 60 for the calculation. Keep the relevant plan version if the plan changes later. |
| Actual duration | Use the diary database. For a complete group, subtract the first run's `started_at` from the last cleared run's `ended_at`, including time between runs. For a single-boss group, use that run's stored duration. If the player confirms a planned boss was not defeated, the group is incomplete even if the database has a completion flag; exclude the whole group and report why. |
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

Write both the private observation notes and the ALEPH description in **Korean** from Day 2 onward. Day 1's ALEPH description was entered in Korean, and subsequent entries should use the same language.

1. After the observed Seoul date has ended, take the group composition and planned minutes from the diary plan version saved before each group started. Calculate actual group duration from the database run timestamps as defined above. Check with the player whether every planned boss was defeated; a run record alone does not establish a successful clear when the player reports otherwise.
2. Append de-identified evidence to [the repository observation record](../observations/five-day-observations-2026-12.md). Record the plan confirmation time, planned duration, first run start, last successful clear, calculated group duration and overtime. Note excluded groups and why they were excluded.
3. In ALEPH, open Task 7 and expand `과정 기록 남기기`. Select the masked range containing the number of verified groups (Day 1 used `1-4` for three groups). Fill `개인정보를 제거한 로컬 원본 행 설명` with the Korean summary below. Keep the observed date and the ALEPH entry date explicit in Seoul time, and omit character and account identifiers. The form stores an identifier derived from the description, so retain the de-identified figures in the observation record.
4. Use the button for the requested day and verify the new entry and its server date in the process list. After entering Day 2, write the separate rule-change entry in Korean once the cap has changed and before the first Day 3 group starts. Include the change time in Seoul, the reason, and references to the Day 1 and Day 2 entries.

```text
관찰일 [YYYY-MM-DD], 입력일 [YYYY-MM-DD] (한국 시간).
계획 규칙: [보스 수별 상한]. 지표: 검증된 도핑 묶음당 평균 초과 시간(초).
초과 시간은 max(0, 실제 시간(초) - 계획 시간(초))으로 계산한다.
검증된 묶음: [개수]. 계획 / 실제 / 초과 시간(초): [묶음별 값].
초과 시간 합계: [합계]초. 평균: [합계] / [개수] = [평균]초
[검증된 묶음이 없으면 평균은 "산출 불가"로 기록].
제외한 묶음: [개수와 사유].
```
