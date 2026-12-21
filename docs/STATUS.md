# Status

> The first thing a new agent reads after `AGENTS.md`. Keep it short and true.

- **Phase:** maintenance. No large changes planned.
- **Last updated:** 2026-12-10.

## Summary

Live and working (https://plan-do-see-t07-blue.vercel.app, a push to `main` deploys):
- Login screen as the first screen; email and password sign-up and sign-in, sign-out (icon button), email verification with a 6-digit code at sign-up, password reset by email code. Neon Auth (managed Better Auth, `@neon/auth` 0.8.2), ADR 0013.
- Owner-only access: every database function takes an `OwnerId` and filters by `owner_id` (ADR 0014); `requireOwner()` checks the server session on every request (cookie cache off) and the allowlist `ALLOWED_EMAILS` (fail closed; a signed-in stranger gets 403 and no database call). Sign-up is CLOSED at the service on production (`Disable Sign Up`). `/export` answers 401 without a session and 403 for a stranger, and returns only the owner's rows.
- A JSON API for every browser-to-server call (ADR 0017); account deletion that also deletes the owner's data, `DELETE /api/account` plus a trash icon with a confirmation panel (ADR 0018). Production note: sign-up is closed, so using the button there locks the owner out.
- The whole diary: weekly screen, edit mode, daily plan (30-minute groups, completed cards kept after a revision), weekly retro, automatic boss timing from a screen share with manual `Apply`.
- A hidden, login-protected, read-only page `/observation` recomputes a doping-group overtime metric from the diary database (constants in `lib/observation/record.ts`).
- Hidden missions (ADR 0019): the edit tab's eye-off button hides a mission at once (`entry.use_yn='H'`, treated like a delete everywhere), and a collapsed `숨긴 미션` list restores it. Needs the schema applied to a database before the code runs there; `t07-production` is NOT yet updated (owner approval pending).
- A quiet image credit line is on every screen (`lib/ui/credit-text.ts`).
- Recommendation rule: for one character's 30-minute group, pinned and recommended bosses are counted together; three or more bosses use 29 minutes (one minute reserved), two or fewer keep 30; missions do not count; manual picking is never limited (ARCHITECTURE row "Daily plan code layout and recommendation reserve").
- Capture: an automatic clear of a boss registered this week but not in today's plan is attached to its weekly todo and shown as an off-plan card; ambiguous or unregistered results wait for manual assignment; nothing is saved before the human presses Apply.

## Not verified

A session issued before a password reset is rejected afterwards (the service setting `Revoke Sessions On Reset` is ON); the stored password hash format (scrypt is the Better Auth default per its docs); the exact session lifetime (about 7 days is an assumption); the session cookie attributes (HttpOnly, Secure, SameSite); Vercel firewall rate limits on `/api/auth/*` (none configured); dark mode, full phone width and Firefox on the newest screens.

## Parked follow-ups

- Request body size cap on the API routes and the 400 versus 404 difference for a malformed id on `PATCH /api/characters/[id]`.
- The recommendation does not always fill the budget to the maximum (13 four-minute high-doping bosses at 52 minutes miss the second block).
- Clear the stale session cookie from a route handler instead of repeating a failed lookup on each visit (small, optional).
- The floating capture overlay prototype stays on the separate branch `feat/boss-capture-overlay` (`1acea53`) for reference; integration is parked (browser-owned origin and close controls around the Document Picture-in-Picture window).

## Notes

- Git history: the human's private sign-up email appeared once in a public commit (`2738b27`); the files were cleaned and the history is LEFT AS IT IS (no rewrite, no force push). Do not repeat the address in any file or message.
- `plan-do-see-t07.vercel.app` (without `-blue`) belongs to someone else; never use it.

## Environment (what exists right now)

| Thing | State |
|---|---|
| GitHub | `huigeun6011-prog/T07-plan-do-see` (this repo, public); the older `T06-plan-do-see` (no-login version) is frozen: do not touch |
| Vercel (team `4pplemint`, Hobby) | project `plan-do-see-t07` (production alias https://plan-do-see-t07-blue.vercel.app, also `plan-do-see-t07-4pplemint.vercel.app`); Function Region `sin1`; production variables of task 7 (all hidden): `DATABASE_URL` (branch `t07-production`, pooled), `NEON_AUTH_BASE_URL`, `NEON_AUTH_COOKIE_SECRET`, `ALLOWED_EMAILS` |
| Neon (project `long-math-90290988`, org `org-polished-glitter-91829602`, region `aws-ap-southeast-1`) | branches: `production` (old no-login data, default; frozen, do not touch), `dev`, `test`, `dev-before-reset-2026-12-03`, `prod-copy` (expires 2026-12-09), and `t07-production` (real data, claimed to the owner, Neon Auth ON, sign-up disabled, verification required, revoke sessions on reset ON, trusted domains = the two Vercel aliases), `t07-dev` (Neon Auth ON, verification off, sign-up open, revoke ON), `t07-test` (tests reset it), `t07-base-2026-12-04` (old copy, parent of `t07-dev` and `t07-test`, can go when they go) |
| Neon Auth settings | read and change with `neon neon-auth config email-password get\|update --project-id long-math-90290988 --branch <branch>`; mail comes from Neon's shared sender (development grade, delivery can be slow or land in spam) |
| Other PC (2026-12-04; paths relative to the project directory on that PC) | main folder `.` (`main`; its `.env.local` holds only a Vercel token, the production marker lines were removed after the schema step); test and dev worktree `../T07-dev` (`check/*` branches, `.env.local` with the `t07-dev` and `t07-test` addresses and the Neon Auth variables); finished Paseo worktrees under `~/.paseo/worktrees/3p1ytpt6/` (`owner-scoping`, `auth-login`, `claim-data`, `owner-only-access`, `signout-icon`, `password-reset`, `image-credit`; can be archived); the task 6 repo `../T06-plan-do-see` (its `.env.local` holds the task 6 production address: never start a dev server there); backups in `../T06-backups` (not in git) |
| Another computer | follow `docs/LOCAL-SETUP.md`; the secrets are NOT in git; recreate `.env.local` from the Neon CLI as described there |
| Claim script | `npm run db:claim -- --user-id <id>` (dry run first; `--apply`; production needs `NEON_BRANCH=production` plus `--i-know-this-is-the-real-data`); already applied on `t07-production` |

## How work runs (learned)

- The shared Neon `test` branch is used by every test run: never run two full test runs at the same time.
- Verify a worker's result yourself: read the diff and run the checks.
- Vercel CLI notes: `vercel env rm` needs the human's approval (use `vercel env update` to change a value); `vercel curl <path>` reaches a protected deployment; on Windows Git Bash prefix `MSYS_NO_PATHCONV=1` when a path starts with `/`.
- Never put a real email address, password or connection string into a repository file or a chat message.

## Decisions (short form; full reasons in `docs/decisions/`)

- Auth = Neon Auth (ADR 0013); owner scoping with `owner_id` text on six tables and an `OwnerId` parameter on every db function (ADR 0014).
- Only the owner uses the app: allowlist (fail closed), email verification code once at sign-up, sign-up closed at the service, no CAPTCHA; Google sign-in discarded; password reset by email code; sign-out is an icon; credit line on every screen.
- All browser-to-server calls go through a JSON API; Server Actions are removed (ADR 0017); order routes skip ids that are not the owner's.
- Account deletion deletes the auth rows directly in the database, in one transaction with the six diary tables, because the managed Neon Auth refuses `delete-user` (ADR 0018).
- Daily plan: 30-minute chunks of whole runs, reorderable by drag; automatic recommendation reserves one minute per group of three or more bosses (pinned bosses counted; an order pin means working out which group the boss belongs to); manual picking is never limited.
- Automatic timing is connected to the daily plan through the existing stopwatch and completion flow; only the calibrated bosses match automatically; manual `Apply` is always the write step, even when the plan is complete.
- Observation calculations use database run timestamps; a whole planned group is excluded if any planned boss was not defeated.
- The floating capture overlay is parked (separate branch).
