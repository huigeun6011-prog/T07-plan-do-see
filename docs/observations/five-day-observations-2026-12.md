# Five-day observation working record

## Day 1

- Observed on 2026-12-05 and entered and verified in the ALEPH process log on 2026-12-06 (Asia/Seoul).
- Question: Does a 29-minute cap for doping groups with three or more bosses reduce average overtime?
- Rule in use: up to 30 minutes regardless of boss count.
- Planned durations come from the diary version that was confirmed before each group started. Actual duration comes from the 2026-12-05 recording, measured from the first one-second sample showing the same 30-minute buff indicator activate or refresh to the first sample showing the final clear timer. Use the same marker in subsequent video measurements.

| Group as planned | Plan confirmed (KST) | Planned | Video buff start | Video final clear | Actual | Overtime |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Normal Brilliant Star | 21:11:04 | 15:00 | 00:03:24 | 00:20:07 | 16:43 | 103 s |
| Extreme Lotus, first character | 21:11:04 | 15:00 | 00:21:26 | 00:36:35 | 15:09 | 9 s |
| Extreme Lotus, second character | 23:35:43 | 15:00 | 02:20:52 | 02:34:57 | 14:05 | 0 s |

Total overtime is 112 seconds over 3 verified groups. Mean overtime is **37.3 seconds per group**. The original pre-departure multiboss groups were incomplete. A later plan revision was not used to relabel earlier play. Clears outside confirmed doping groups are not included.

The day's full plan also included Hard Seren, which was not defeated. This planned-but-uncompleted case was omitted from the Day 1 ALEPH description. The diary later showed a Day 2 Hard Seren completion record, but the player confirmed that boss was not defeated on Day 2 either; treat that completion flag as an unsuccessful attempt for this observation.

Video times are one-second frame offsets. These are group durations, which include time spent between the confirmed activation marker and the final clear. The diary's combat-only stopwatch values remain unchanged.

## Day 2

- Observed on 2026-12-06. The player reports submitting the Day 2 ALEPH entry on 2026-12-07 using the draft below; the submission screen was not independently rechecked.
- The saved plan has two doping blocks. Block 1 was planned for 30 minutes: Normal Watcher Kalos (19), Hard Seren (10), and Hard Damien (1). Block 2 was Easy Bellona, planned for 18 minutes.
- The player confirms Hard Seren was not defeated. Although the database has a 484-second run record marked done, this is an unsuccessful attempt. Block 1 is incomplete and excluded from the overtime calculation.
- The completed Easy Bellona run is 913 seconds (15:13) against an 18-minute plan. Overtime is 0 seconds.
- Verified groups: 1. Total overtime: 0 seconds. Mean: **0 seconds per group**. Incomplete groups: 1 (Hard Seren not defeated).
- Day 1 also included a planned Hard Seren that was not defeated; the first ALEPH entry did not mention the missed plan item.

### ALEPH Day 2 draft (Korean)

```text
관찰일 2026-12-06, 입력일 2026-12-07 (한국 시간). 질문: 보스 3마리 이상 도핑 묶음의 상한을 29분으로 낮추면 계획 대비 초과 시간이 줄어드는가? 2일차에는 보스 수와 관계없이 묶음당 최대 30분인 기존 규칙을 사용했다. 지표는 검증된 도핑 묶음당 평균 초과 시간(초)이다. 1일차에는 하드 선택받은 세렌을 계획했지만 처치하지 못했고, 당시 ALEPH 기록에 이 사실을 적지 못했다. 2일차에도 하드 선택받은 세렌을 계획했으나 처치하지 못했다. 다이어리에는 484초 완료 기록이 있으나 실제 처치가 아니므로, 노멀 감시자 칼로스·하드 선택받은 세렌·하드 데미안의 30분 묶음은 미완료로 보고 집계에서 제외했다. 검증된 묶음은 1개다. 이지 벨로나의 계획은 1080초, 기록 시간은 913초, 초과 시간은 0초다. 평균은 0초 / 1개 = 0초다. 제외한 묶음은 1개이며, 하드 선택받은 세렌을 처치하지 못했다.
```

### ALEPH entry text

The exact Korean description entered for Day 1 is on line 7 of the [archived input script](aleph-day-01-entry.mjs.txt). This plain-text copy preserves the script used to enter the record.

## Rule change

- Submitted in ALEPH on 2026-12-08 (Asia/Seoul), after the Day 2 entry and before the Day 3 entry.
- The exact Korean text entered in the two ALEPH fields is preserved below. The two fields have no place for a time or references, so they are stated here: the rule went live in the diary on 2026-12-07 at about 03:06 KST (commit `2101afa`, merged and pushed to `main`, then deployed), after the Day 1 and Day 2 observation days and entries described in the sections above and before the Day 3 entry.
- Implementation note, 2026-12-08: the first implementation applied the 29-minute limit only to the doping block, so a one-minute boss outside the block could still bring a six-boss card to 30 minutes. On 2026-12-08 (commit `63d2b54`) the same rule was corrected so a recommended group of three or more bosses reserves its minute as a whole (a request of 30 minutes fills at most 29). A later change the same day (commit `129494e`) counts bosses the player pinned (first, last or must-use) together with the recommended bosses of the same group, so a stretch with four bosses in total is also limited to 29 minutes. This is a correction of the recorded rule, not a second rule change. Manual picks, saved plans and groups of one or two bosses are unchanged.

**Changed rule**

```text
새 자동 계획에서 보스 1~2마리 묶음은 최대 30분, 보스 3마리 이상 묶음은 최대 29분으로 한다. 미션은 보스 수에 포함하지 않는다.
```

**Reason**

```text
30분에 딱 맞춰 계획하니 보스 이동 시간과 도핑 시간이 계획 시간에 반영되지 않아 실제 진행이 조금씩 밀렸다. 그 결과 계획했지만 실행하지 못한 보스가 많아졌다. 이를 줄이기 위해 보스 수에 따라 계획 시간 상한을 조정한다.
```

## Day 3

- Observed on 2026-12-07 and entered and verified in the ALEPH process log on 2026-12-08 (Asia/Seoul).
- The production diary database has one run record for 2026-12-07: Ren's hunting entry. It has no boss run records for that date. The saved daily-plan history for that date is empty.
- Verified doping groups: 0. Mean overtime is not available because there are no verified groups. The day was before any boss group was run under the changed rule.
- The exact Korean source-row text submitted to ALEPH is preserved below. The selected masked aggregate was `0`.

### ALEPH Day 3 entry text (Korean, submitted)

```text
관찰일 2026-12-07, 입력일 2026-12-08 (한국 시간). 다이어리 DB에서 해당 날짜의 기록을 확인했다. 렌의 사냥 1건이 기록되어 있고, 보스 처치 기록과 저장된 일일 계획은 없다. 따라서 실행한 보스 계획과 검증된 도핑 묶음은 없다. 유효 묶음이 0개이므로 평균 초과 시간은 산출할 수 없다. 규칙 변경 뒤 보스 계획을 실행한 날은 아니므로, 변경 규칙에 따른 보스 묶음 결과는 아직 없다.
```

## Day 4

- Observed on 2026-12-08 and entered and verified in the ALEPH process log on 2026-12-09 (Asia/Seoul). After the entry the process list showed six records (`4일차 · 2026-12-09`) and the page said that the Day 4 record was saved.
- The diary database showed two plan versions: version 1 (confirmed 20:52, recommended) and version 2 (confirmed 22:23, own), the second after the first group had finished. Planned durations come from version 1, the version confirmed before the group started.
- Group 1 (two bosses, 13 plus 17 minutes, planned 1800 seconds): first run started 21:39:18 and the last cleared run ended 22:10:16, 1858 seconds including 31 seconds between the two runs. Overtime 58 seconds. The player confirmed that both planned bosses were defeated.
- Group 2 (five bosses on another character, planned 29 minutes) was planned but not run because only about 22 minutes of the day were left; it is excluded as not executed. Two clears outside any plan version (340 and 227 seconds) are not groups and are not counted.
- Verified groups: 1. Total overtime: 58 seconds. Mean: **58.0 seconds per group**. Excluded groups: 1. The only verified group had two bosses, so the 30-minute limit applied; no verified group so far ran under the 29-minute limit for three or more bosses.
- The ALEPH field took the masked aggregate `1-4`.

### ALEPH Day 4 entry text (Korean, submitted)

```text
관찰일 2026-12-08, 입력일 2026-12-09 (한국 시간).
계획 규칙: 보스 1~2마리 묶음은 최대 30분, 3마리 이상 묶음은 최대 29분. 지표: 검증된 도핑 묶음당 평균 초과 시간(초).
초과 시간은 max(0, 실제 시간(초) - 계획 시간(초))으로 계산한다.
검증된 묶음: 1개. 계획 / 실제 / 초과 시간(초): 1800 / 1858 / 58.
초과 시간 합계: 58초. 평균: 58 / 1 = 58.0초.
제외한 묶음: 1개. 보스 5마리(계획 29분) 묶음을 계획했지만 시간이 부족해 실행하지 못했다. 계획에 없던 보스 2건은 묶음이 아니어서 집계하지 않았다.
계획 시간은 묶음을 시작하기 전(20:52)에 확정한 버전을 기준으로 했고, 이후 22:23의 계획 수정은 반영하지 않았다.
이날 검증된 묶음은 보스 2마리라 30분 기준이 적용되었고, 3마리 이상 묶음의 29분 규칙이 적용된 검증 묶음은 아직 없다.
```

## Day 5

- Observed on 2026-12-09 and entered in the ALEPH process log on 2026-12-10 (Asia/Seoul). After the entry the page said that the Day 5 record was saved and the process list showed seven records.
- The diary database showed one daily plan version (own picks, confirmed 19:45), saved before any group started and not revised.
- Group 1 (one boss, planned 1200 seconds): first run started 21:30:03, cleared 21:46:49, 1006 seconds. Overtime 0 seconds.
- Group 2 (six bosses on another character, planned 14 + 10 + 1 + 1 + 1 + 3 = 30 minutes = 1800 seconds): first run started 20:30:29, last cleared run ended 21:22:36, 3127 seconds. Overtime 1327 seconds. The span contains six clears of bosses that were not in this group (the same character's other weekly bosses), and the last two group bosses were cleared after 21:20. The plan was a manual one, so the 29-minute limit for three or more bosses was not applied. The player chose to record the value by the plan 0005 definition and to state these reasons in the entry.
- Verified groups: 2. Total overtime: 1327 seconds. Mean: **663.5 seconds per group**. Excluded groups: 0. Runs without timestamps (manual completions) are not groups.
- The player was not asked a separate question about whether every planned boss was defeated; all run records were marked done and the player approved the draft.
- The ALEPH field took the masked aggregate `1-4`.

### ALEPH Day 5 entry text (Korean, submitted)

```text
관찰일 2026-12-09, 입력일 2026-12-10 (한국 시간).
계획 규칙: 보스 1~2마리 묶음은 최대 30분, 3마리 이상 묶음은 최대 29분. 지표: 검증된 도핑 묶음당 평균 초과 시간(초).
초과 시간은 max(0, 실제 시간(초) - 계획 시간(초))으로 계산한다.
검증된 묶음: 2개. 계획 / 실제 / 초과 시간(초): 1200 / 1006 / 0, 1800 / 3127 / 1327.
초과 시간 합계: 1327초. 평균: 1327 / 2 = 663.5초.
제외한 묶음: 0개.
두 번째 묶음은 보스 6마리였지만 직접 짠 계획이라 29분 규칙이 적용되지 않고 30분으로 계획되었다. 실제 시간은 묶음의 첫 보스 시작부터 마지막 보스 처치까지이며, 그 사이에 같은 캐릭터의 묶음 밖 보스 6마리를 처치한 시간이 포함되어 있다.
계획 시간은 묶음을 시작하기 전(19:45)에 확정한 버전을 기준으로 했고, 이후 계획 수정은 없었다.
```
