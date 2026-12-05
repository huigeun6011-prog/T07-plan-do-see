# Status

> The first thing a new agent reads after `AGENTS.md`. Keep it short and true. Owned by the Orchestrator. The long task 6 status is archived in `docs/history/status-task6-and-early-task7-2026-12-04.md`.

- **Phase:** ALEPH task 7 (accounts, sessions, access control) in progress. Task 6 is submitted and frozen.
- **Last updated:** 2026-12-06 by Codex (Orchestrator).

## Summary

This repository (`T07-plan-do-see`) is the task 6 diary extended for task 7. Task text: `docs/TASK-7.md` (source of truth for the pass criteria T07-Cxx; task 6 is `docs/TASK.md`). The task 6 submission is pinned at commit `db636f1` (tag `t06-submitted` in the repository `T06-plan-do-see`); this repository contains that commit as an ancestor (T07-C78). Talk to the human in Korean, in plain words, short; write repo files in English (`AGENTS.md` section 8).

**Live and working** (https://plan-do-see-t07-blue.vercel.app, a push to `main` deploys):
- Login screen as the first screen; email and password sign-up and sign-in, sign-out (icon button), email verification with a 6-digit code at sign-up, password reset by email code. Neon Auth (managed Better Auth, `@neon/auth` 0.8.2), ADR 0013. Google sign-in was discarded by the human.
- Owner-only access: every database function takes an `OwnerId` and filters by `owner_id` (ADR 0014, plan 0004); `requireOwner()` checks the server session on every request (cookie cache off) and the allowlist `ALLOWED_EMAILS` (fail closed; a signed-in stranger gets 403 and no database call). Sign-up is CLOSED at the service on production (`Disable Sign Up`). `/export` answers 401 without a session and 403 for a stranger, and returns only the owner's rows.
- The task 6 data was moved into the owner's account (claim script, `npm run db:claim`; 79 entries, 4 characters, 5 plans, 6 picks, 62 runs, 111 todos). The whole diary screen set of task 6 works on top (weekly screen, edit mode, daily plan, weekly retro).
- A quiet image credit line (`게임 이미지의 저작권은 NEXON Korea 및 원 권리자에게 있습니다. 비공식 개인 프로젝트입니다.`, `lib/ui/credit-text.ts`) is on every screen; it was added to task 6 too (`cf147f9` in `T06-plan-do-see`).

**Not built yet (task 7 criteria):**
- A JSON API for graded evidence (`/api/todos`, `/api/characters`, plan 0004 section 3) so that rejected cross-account requests show real 403/404 responses; server actions cannot return those codes.
- Account deletion that also deletes the owner's data (T07-C134, plan 0004 section 6). Export exists.
- The five-day run: observation window, the question, metric, unit, calculation rules, the rule change record, a five-day summary view (T07-C04 to C15, C23 to C27, C132). Design is parked, see `docs/plans/0005-five-day-run.md`.
- Evidence for the submission and the submission text: `docs/SUBMISSION-T07.md` is a skeleton with the facts known so far and a list of what still has to be recorded.

**Not verified yet:** a session issued before a password reset is rejected afterwards (T07-C114; the service setting `Revoke Sessions On Reset` is ON); the stored password hash format in `neon_auth` (scrypt is the Better Auth default per its docs); Vercel firewall rate limits on `/api/auth/*` (the Hobby plan limits were not checked; no firewall config exists); the signed-in screens were seen by the human and, on a local dev server, by the Orchestrator on 2026-12-04 only.

## Work in flight

- The Implementer is working on `feat/recorded-boss-recognition` in its Paseo worktree. The owner provided a local recording to calibrate boss recognition and Lucid's phase transitions. The recording has no Will encounter; Will remains parked. The source video and reference crops stay outside Git.
- Daily plan and timing follow-ups are committed on `feat/daily-plan-capture-followups` (`7e68003`) in its clean Paseo worktree. Includes visible capture state, boss additions and removals in today's plan, plan fold animation, weekly clear times and finished stopwatch behavior. The build and 88 focused tests passed (one fixture test skipped). Local PostgreSQL verified schema reapplication, saving and reloading seconds, export, retry, owner isolation, minute override and undo. Browser capture and the full Neon suite were not run. Production schema application and release await the owner's approval and an export backup.
- Unknown boss timing, initial recommendation ordering, daily plan reordering and the 40 px check-button alignment were released in `574033e` on `main`. The owner requested skipping tests for that release. Earlier verification included a build, 632 database-independent checks, local recording replays and PostgreSQL checks of order persistence and version history. See ADR 0015.
- Standalone boss timer prototype on `feat/boss-timer-prototype` (`ae1effd`) in the sibling worktree `T07-boss-timer-prototype`. Start it from that worktree with `node scripts/maple-boss-timer/server.mjs <path-to-private-boss-timer-fixtures>` to serve `http://127.0.0.1:10595/`. The recognizer samples once a second and confirms clears in the selected boss's reward map. It can recover a missed opening from the selected combat map and a consistent countdown whose first reading exceeds five minutes. Nine standalone tests passed, including the 21 private screenshots and the simulated five-minute collision. Three offline recording replays started mid-fight and finished within one second of the corresponding opening-based estimate. The map references were calibrated on the supplied screenshots. Firefox verification was skipped for that change per the human. The five-day run remains parked.
- Day-plan timing integration was implemented on `feat/boss-timer-day-plan` (`9363be3`) in `T07-boss-timer-day-plan`. The UI worktree `T07-boss-timer-day-plan-ui` is clean at `f3e1191`; its changes are included in the integration. The integration fills the existing stopwatch for a confirmed target, groups off-plan runs under their character, and presents unresolved measurements for explicit assignment. The production build, 622 database-independent Vitest checks and nine prototype checks passed, with three existing fixture tests skipped. The 18 database test suites require the isolated Neon configuration. Ego-browser verified placement, controls, pending assignment and the unchanged plan count using fake diary data. Its screenshot call timed out. Offline recordings confirmed two clears and the exclusion of a practice run. Live shared-screen and DB-backed checks remain unverified; the dev/test credentials are absent. The human approved merging and publishing this feature, and both local preview servers were stopped.

## Next step

1. Evidence API and account deletion (one Implementer chunk each, plan 0004 sections 3 and 6); the human has not yet said go. Run the full test suite for these (database and access control).
2. Collect the evidence on the `t07-dev` branch with throwaway accounts (sign-up, duplicate sign-up, wrong password versus unknown email, stored hash, two accounts with the same password, logout then replay, cross-account read/update/delete both ways with before and after counts, list isolation, unauthenticated requests); mask every password, cookie and token; delete the throwaway accounts afterwards. The Implementer already did a first run on 2026-12-04 (sign-up, duplicate `422`, the same `401` for wrong password and unknown email, logout replay `401`, about 7 days session expiry) but the masked transcripts were not saved.
3. Write the submission (`docs/SUBMISSION-T07.md`): six sections, four-line check, three AI lines, images with annotations (the task 6 submission in `docs/SUBMISSION.md` and `docs/submission/img/` is the model).
4. Decide the five-day run with the human (`docs/plans/0005-five-day-run.md`); start it only after the evidence API exists.
5. Before the submission: the production alias is already public (the login screen opens without a Vercel login, `/export` answers 401), keep sign-up closed; check T07-C01 and T07-C03 in a private window; final Reviewer run (`AGENTS.md` section 4); state in the submission that the live task 6 site differs from the pinned commit only by the credit line (T07-C77).

## Open questions for the human

- Go for step 1 (evidence API, account deletion).
- The five-day run: question, metric, unit, rule change, dates (plan 0005). The auto-timer module is built by the human separately and was parked as the rule change.
- Vercel firewall rate limit on `/api/auth/*`: try it if the Hobby plan allows (the human's OK before changing the project).
- Git history (decided 2026-12-04, the human): the human's private sign-up email appeared once in a public commit (`2738b27`); the files were cleaned the same day and the history is LEFT AS IT IS (no rewrite, no force push). Do not repeat the address in any file or message.
- Remember: `plan-do-see-t07.vercel.app` (without `-blue`) belongs to someone else; never use it.

## Environment (what exists right now)

| Thing | State |
|---|---|
| GitHub | `huigeun6011-prog/T06-plan-do-see` (task 6, frozen except the credit line; tag `t06-submitted` = `db636f1`), `huigeun6011-prog/T07-plan-do-see` (this repo, public) |
| Vercel (team `4pplemint`, Hobby) | project `plan-do-see-diary` = task 6 (https://plan-do-see-diary-six.vercel.app); project `plan-do-see-t07` = task 7 (production alias https://plan-do-see-t07-blue.vercel.app, also `plan-do-see-t07-4pplemint.vercel.app`); Function Region `sin1`; production variables of task 7 (all hidden): `DATABASE_URL` (branch `t07-production`, pooled), `NEON_AUTH_BASE_URL`, `NEON_AUTH_COOKIE_SECRET`, `ALLOWED_EMAILS` |
| Neon (project `long-math-90290988`, org `org-polished-glitter-91829602`, region `aws-ap-southeast-1`) | branches: `production` (task 6 real data, default; do not touch), `dev`, `test`, `dev-before-reset-2026-12-03`, `prod-copy` (expires 2026-12-09), and for task 7: `t07-production` (real data, claimed to the owner, Neon Auth ON, sign-up disabled, verification required, revoke sessions on reset ON, trusted domains = the two Vercel aliases), `t07-dev` (Neon Auth ON, verification off, sign-up open, revoke ON), `t07-test` (tests reset it), `t07-base-2026-12-04` (old copy, parent of `t07-dev` and `t07-test`, can go when they go) |
| Neon Auth settings | read and change with `neon neon-auth config email-password get\|update --project-id long-math-90290988 --branch <branch>`; mail comes from Neon's shared sender (development grade, delivery can be slow or land in spam) |
| This PC (2026-12-04) | main folder `C:\Users\User\Desktop\T07-plan-do-see` (`main`; its `.env.local` holds only a Vercel token, the production marker lines were removed after the schema step); test and dev worktree `C:\Users\User\Desktop\T07-dev` (`check/*` branches, `.env.local` with the `t07-dev` and `t07-test` addresses and the Neon Auth variables); finished Paseo worktrees under `C:\Users\User\.paseo\worktrees\3p1ytpt6\` (`owner-scoping`, `auth-login`, `claim-data`, `owner-only-access`, `signout-icon`, `password-reset`, `image-credit`; can be archived); the task 6 repo `C:\Users\User\Desktop\T06-plan-do-see` (its `.env.local` holds the task 6 production address: never start a dev server there); backups in `C:\Users\User\Desktop\T06-backups` (not in git) |
| Another computer | follow `docs/LOCAL-SETUP.md`; the secrets are NOT in git; recreate `.env.local` from the Neon CLI as described there |
| Claim script | `npm run db:claim -- --user-id <id>` (dry run first; `--apply`; production needs `NEON_BRANCH=production` plus `--i-know-this-is-the-real-data`); already applied on `t07-production` |

## How work runs (learned)

- Loop mode with delegation (ADR 0002): the human states a chunk, the Orchestrator vets it, waits for an explicit OK, delegates to Paseo workers (Planner plan only, Implementer = Codex, UI = Claude, Reviewer of the other provider), verifies, writes the docs, merges. Worker prompts are self-contained (`docs/agents/HANDOFF.md`); worker worktrees get a COPY of `T07-dev/.env.local` (git-ignored, never read or printed by the agent).
- Verify worker results yourself: read the diff and run the tests. A worker report can be garbled (it happened once on 2026-12-04): read the files and run the checks instead of trusting the text.
- Human rules given in this phase: speak Korean only (never Japanese); keep answers short; small UI-only changes are merged and deployed without asking and are NOT run through the full test suite (touched tests and the build only); database, authentication, access control and schema changes still need the human's OK and a full run; the five-day run and the auto-timer are parked; the human builds the auto-timer module himself.
- The shared Neon `test` branch is used by every test run: never run two full test runs at the same time.
- Vercel CLI notes: `vercel env rm` needs the human's approval (use `vercel env update` to change a value); `vercel curl <path>` reaches a protected deployment; on Windows Git Bash prefix `MSYS_NO_PATHCONV=1` when a path starts with `/`.
- Never put a real email address, password or connection string into a repository file or a chat message.

## Decision log (task 7, short form)

- 2026-12-04: auth = Neon Auth (ADR 0013); owner scoping with `owner_id` text on six tables and an `OwnerId` parameter on every db function (ADR 0014, plan 0004); one-phase schema change because the task 7 site was an unused copy; the claim script handles the empty plans created at the first page load; a JSON API for graded evidence is planned (server actions cannot return 403 or 404).
- 2026-12-04: only the owner uses the app: allowlist (fail closed), email verification code once at sign-up, sign-up closed at the service, no CAPTCHA (T07-C01), rate limit if the plan allows; Google sign-in discarded; password reset by email code added after the human forgot the password; sign-out is an icon; credit line on every screen.
- 2026-12-04: the five-day run and the auto-timer module are PARKED (plan 0005).
- 2026-12-05: approved a standalone boss timer prototype, to verify timing on three supplied boss samples before designing the diary workflow. Use full-display Firefox capture because the MapleStory window stream froze in the local test. Verify clears against the reward map so a transition at exactly five minutes can still be measured.
- 2026-12-05: approved late-start recovery after video replay showed that a readable countdown and reward room could still yield a blank result. The lobby is optional. After a missed opening, verify the selected combat map and a countdown above five minutes before reconstructing the start.
- 2026-12-05: approved connecting automatic timing to the daily plan, using the existing stopwatch and completion flow. Route by boss, difficulty and character regardless of planned order. Show off-plan runs in their character group and hold ambiguous results for assignment. Use portraits, icons and accessible names for a compact panel.
- 2026-12-05: explicitly retain manual `Apply` even if the entire daily plan is complete. Automatic timing can fill an existing stopwatch, and completion can stage its timestamps, but only applying the draft writes to the server.
- 2026-12-05: approved the release of the daily plan automatic timer to `main`. The direct duration editor and expanded boss recognition are follow-ups.
- 2026-12-05: approved tracking timers without a recognized boss map. Only the three calibrated bosses can match automatically. Keep other measured or estimated clears pending for manual assignment and duration correction, using the existing Apply flow.
- 2026-12-05: approved grouping the daily plan into 30-minute chunks of whole runs, reordering planned bosses by drag, and matching the daily plan card tint and icon size to the regular cards.
- 2026-12-05: restricted 30-minute packing to initial automatic recommendations. Show one reorderable row per character and allow moves across previous time boundaries. The human also directed agents to stop using Aside.
- 2026-12-05: approved matching the height of the check-icon buttons to neighboring controls and releasing the current planner changes without a new test run.
- 2026-12-06: approved showing screen recognition status, editing the remaining bosses in today's saved plan, retaining the plan fold animation, showing saved clear times in the current week, and keeping finished stopwatch results colored and protected from accidental restarts. Recording-dependent work stays parked.
- 2026-12-06: approved calibrating automatic boss matching and Lucid timing against the latest recording. Confirm a boss and its difficulty from visible game cues; leave ambiguous results for manual review. Will needs another recording.
- Task 6 decisions: `docs/history/decision-log-2026-11.md` and the archived status.
