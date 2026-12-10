# Plan-Do-See Diary

A diary for the owner's weekly MapleStory boss routine: plan, todo, run record and retro are linked and stored in a server database. The week screen shows every character's bosses and missions as cells, in a view mode and an edit mode that works on a browser draft and is saved with one `반영`.

The first screen is a login screen; the diary is private to the owner's account. Purpose and scope: `docs/PROJECT.md`.

Live site: https://plan-do-see-t07-blue.vercel.app (a push to `main` deploys it).

Stack: Next.js (React, TypeScript) on Vercel, Neon Postgres with plain parameterized SQL, Neon Auth (managed Better Auth), Vitest.

## Getting started

```bash
npm ci
npm run dev -- -p 3010
```

It needs a `.env.local` with the Neon addresses of the `dev` branch (never `production`). The full setup, where to get the addresses and the safety rules are in [`docs/LOCAL-SETUP.md`](docs/LOCAL-SETUP.md).

Tests: `npm test` (needs the `dev` and `test` addresses; it refuses to run next to the production address) or, without a database, `npx vitest run tests/ui-*.test.ts tests/recognition-*.test.ts tests/week-summary.test.ts` · Lint: N/A (the type check runs inside `npm run build`)

## Repository layout

| Path | Contents |
|---|---|
| `app/` | Pages, screens and the JSON API routes in `app/api/` (Next.js App Router), fonts in `app/fonts/` |
| `lib/` | Pure logic: time, validation, week summary, change contract, UI helpers (`lib/ui/`), screenshot recognizer (`lib/recognition/`) |
| `db/` | Plain SQL data access (server only) and `schema.sql` |
| `data/`, `public/maple/` | Boss catalog CSV, boss, item, doping and badge images |
| `contracts/` | The schema contract compared with the database by a test |
| `tests/` | Tests (DB suites use the `test` branch; `tests/private-fixtures/` is git-ignored) |
| `scripts/` | Schema apply scripts and the recognition experiments |
| `docs/` | Status, project, architecture, roadmap, decisions, local setup |

## Working on this project with AI agents

New agent or new session? Read `AGENTS.md`, then `docs/STATUS.md`. Docs index: `docs/README.md`.
