# Plan-Do-See Diary — Agent Instructions

Single source of truth for every AI agent in this repo (Claude Code, Codex, …). `CLAUDE.md` only points here.
The project is in **maintenance mode**: no large changes are planned. Talk to the human in Korean, in plain words, short; write repo files in English.

## 1. Cold start

1. Read this file.
2. Read `docs/STATUS.md` (state, environment, parked items).
3. Run `git status`, `git log -10 --oneline`. If they disagree with STATUS.md, trust git, then fix STATUS.md.
4. Read `docs/PROJECT.md` (purpose, scope) and `docs/ARCHITECTURE.md` (structure) if your task needs them. Why something is the way it is: `docs/decisions/`.

## 2. Project snapshot

- **What:** a diary where plan, todo, run record and retro are linked in a server database, with accounts and per-account access control. Used by the owner only. Real data: the owner's weekly MapleStory boss routine. Details: `docs/PROJECT.md`.
- **Stack:** Next.js (React, TypeScript) on Vercel, Neon Postgres, plain parameterized SQL (ADR 0003), Neon Auth (ADR 0013), owner scoping on every record (ADR 0014).
- **Install:** `npm ci`
- **Test:** `npm test` (Vitest). Run it in a worktree whose `.env.local` has the `t07-dev` and `t07-test` addresses and the branch markers; it refuses in the main folder (production). Never run two full test runs at once (they share the `t07-test` branch).
- **Lint/format:** `N/A`; the type check runs inside `npm run build`
- **Run:** `npm run dev` (local); `npm run build` then `npm start` for a production run. Needs `.env.local` (`docs/LOCAL-SETUP.md`; names in `.env.example`).

## 3. Working rules

- Small diffs, one concern per commit, Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`).
- Change behavior → add or update a test. Run the tests before saying "done" and report what you actually ran and what you did not verify.
- Stay in scope; things you notice outside it go to "Parked follow-ups" in `docs/STATUS.md`.
- Simplicity first. If a request is ambiguous, state your assumption or ask. Do not invent project facts.
- Hard-to-reverse decisions (data model, public API, dependency, folder restructure) get an ADR in `docs/decisions/`; never delete an ADR, supersede it.
- Keep docs true: update `docs/STATUS.md` when state changes, `docs/ARCHITECTURE.md` when structure or conventions change.
- Blocked twice on the same problem: stop, report what you tried, do not loop.
- Question first: when the human asks a question, answer it and change nothing. Only an explicit go-ahead ("반영해", "해", "ㅇㅇ") starts work.
- Judge honestly; the human may overrule.
- Be economical with tokens and agents; print only the values you need.

## 4. Approvals and safety

- Merging to `main` (which deploys), changes to the production database, new accounts, secrets and paid services are the human's call each time. **Exception:** a small UI-only change (label, icon, credit line, styling; no database, authentication, access control or schema change) is merged and deployed without asking and is checked with the touched tests and the build only. Everything else gets a full test run.
- **Real data:** the Neon branch `t07-production` holds data that cannot be recreated. Never truncate, delete from or change its schema without the human's explicit OK, and tell the human to download `/export` first. Schema changes must be additive and idempotent. The task 6 branch `production` is frozen: do not touch it.
- **Secrets and personal data:** never print or log connection strings, cookie secrets, passwords, tokens or the human's real email address, and never write them into a repository file or commit message (the repository is public). Read secrets only through code that uses them without showing them. Throwaway test accounts use `@example.com` and random passwords that are never stored.
- **Test data:** use the `t07-dev` database with fake data and remove your own test data afterwards; never write test data to production.
- Access control is the most sensitive area: every database function takes an `OwnerId` and filters by it. Any change near it needs a test that a second account cannot read, change, delete or detect the first account's rows.

## 5. The human's taste

Minimal visible text, a calm off-white base with pastel color points, PC first with the phone usable. Numbers the human tunes later (such as the 12-boss limit) live in one named constant. Game knowledge (boss list, prices, doping) is entered as data; do not fetch it from the Nexon Open API and do not scrape sites that forbid it. Browser interaction: use ego-browser, not Aside; the human normally uses Firefox. Paths in docs are relative to the project directory.
