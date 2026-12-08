# Plan 0004 — Task 7: accounts and owner scoping

- **Status:** IMPLEMENTED (written by the Planner on 2026-12-04, confirmed by the human the same day). Changes against this plan: Google sign-in was discarded; the JSON API of section 3 now serves every browser call, not only the evidence (ADR 0017); account deletion of section 6 deletes the auth rows directly in one transaction with the diary tables instead of calling `auth.deleteUser()`, because the managed service refuses it (ADR 0018). The evidence run of section 7 is still to do at submission time.
- **Source of truth for grading:** `docs/TASK-7.md`. Auth decision: ADR 0013 (Neon Auth, managed Better Auth).

## 0. Decisions recommended

- **Owner id:** `text` column `owner_id` holding `neon_auth.user.id`. The docs do not state the id column type. First Implementer step: a read-only check on `t07-dev`: `SELECT data_type FROM information_schema.columns WHERE table_schema='neon_auth' AND table_name='user' AND column_name='id'`.
- **No FK to `neon_auth.user`:** `t07-test` and `t07-production` have no `neon_auth` schema yet and `schema.sql` must apply everywhere. Account deletion removes the owner's rows explicitly (section 6).
- **`owner_id` on all six tables:** `game_character`, `entry`, `plan`, `plan_pick`, `todo`, `run_record` (no inheritance through joins). Every list query carries its own condition, the scope is greppable, export and deletion are one `WHERE owner_id=$1` per table. Children copy the owner from the parent inside the same INSERT (`INSERT … SELECT … FROM parent WHERE id=$x AND owner_id=$o`), never from the client. A test asserts no child owner differs from its parent's.
- **Rejected:** Postgres RLS with `set_config('app.owner')` (the HTTP driver runs one query per request; the owner role probably bypasses RLS).

## 1. Schema (additive, idempotent, in `db/schema.sql`)

- `ADD COLUMN IF NOT EXISTS owner_id text` (nullable) plus `CREATE INDEX IF NOT EXISTS … (owner_id)` on the six tables.
- Recreate `todo_state` with `t.owner_id` appended as the last column (`CREATE OR REPLACE VIEW` only allows appended columns).
- Global unique rules that change:
  - `game_character_one_active_name (name)` becomes `(owner_id, name)`; drop the old index.
  - `plan_one_per_period (period_kind, starts_at)` becomes `(owner_id, period_kind, starts_at)`, same WHERE; drop the old index.
  - `entry_one_per_title (COALESCE(character_id,0), title)` gets an `owner_id` prefix (defensive).
  - `ON CONFLICT (period_kind, starts_at) WHERE …` at `db/plans.ts:88` and `db/day-plan.ts:270` must follow; the `ON CONFLICT (name) WHERE use_yn='Y'` at `schema.sql:104` also stops matching.
- Stay global (ids are global sequences): `entry_one_current(root_id)`, `plan_one_current(root_id)`, `todo UNIQUE(plan_id,entry_id)`, `todo_one_improvement(source_plan_id)`, `run_one_per_day(todo_id,run_date)`, `plan_pick` uniques.
- **Remove the legacy block at `schema.sql:96-116`** (moves NULL-character entries to a `계정` character, matched by name across all owners). First run a read-only check on `t07-production`: `SELECT count(*) FROM entry WHERE character_id IS NULL` must be 0.
- `NOT NULL` only through a guarded `DO` block (set only if no NULL owner rows exist).
- `set_weekly_run_miss_reason` and `weekly_run_delay` need no change. The `ping` table stays as is.

## 2. Forcing ownership in the db layer

- New `db/owner.ts`: `type OwnerId = string & { readonly __brand: "owner" }`, `asOwner()` (only `requireOwner()` and tests call it).
- Every exported db function takes `(sql, owner: OwnerId, …)`, so a forgotten owner is a compile error. Every statement filters or inserts `owner_id` for each owned table it touches, including subqueries and shared SQL fragments; child-row reads (`run_record`, `plan_pick`) carry their own condition.
- Writes are one statement with the owner in the WHERE (no read-then-write); zero rows means "not found".
- Every id from a body or action argument (`character_id`, plan id, todo ids in picks, entry ids, reorder lists, improvement source plan) is resolved through an owner-filtered parent. `updateTodo` can patch `character_id` through the `todoFields` whitelist: check the new character against the owner. `owner_id` is never patchable.
- Backstops: a registry test that enumerates all exports of `db/*.ts` and fails when one has no entry in the cross-access matrix; optionally a static test that each SQL string touching an owned table contains `owner_id`.

Files (all under `db/`): `characters.ts` (all), `entries.ts` (createEntry, editEntry, deleteEntry, getActiveEntry, setEntryOrder, listEntries, getEntryHistory), `entry-limits.ts` (`BOSS_OVERFLOW_SQL`, `checkBossSlots`), `register.ts` (loadRegistration, reorderEntries, reorderOwnerEntries, reorderCharacters, commitEntryLines; rename the `characterId` param so it is not confused with the owner), `plans.ts` (ensurePeriodPlan, generateTodos, ensureCurrentPlans, createEventPlan, editPlan, getPlan, getPlanHistory, listPlans), `todos.ts` (createTodo, getTodo, updateTodo, deleteTodo, listTodos, listWeekView), `runs.ts` (lockTodoRunTarget, completeTodo, uncompleteTodo, setRunMinutes, setRunTimes, setRunDetails, deleteRun, listRuns, setMissReason), `registration-sync.ts`, `week.ts`, `day-plan.ts`, `retro.ts`, `weekly-retro.ts`, `improvement.ts`, `changes.ts` (applyChanges incl. the `todoId()` lookup SQL), `export.ts` (buildExport, buildResponse).

Callers: `app/page.tsx`, `app/export/route.ts`, `app/week/actions.ts`, `app/week/day-actions.ts`, `app/week/retro-actions.ts`, `app/register/actions.ts`, `app/register/action-result.ts` (add an auth-failure result).

## 3. Session and failure responses

- New `app/auth/server.ts`: `createNeonAuth({ baseUrl, cookies:{secret} })` and `requireOwner(): Promise<OwnerId>` (throws `AuthError` when `session?.user` is missing). A catch-all `app/api/auth/[...path]/route.ts` exports `auth.handler()`.
- Every Server Action, route handler and page calls `requireOwner()` first (a Server Action is a public POST). `/` without a session renders the login screen and reads no data (T07-C03). `proxy.ts` only for session refresh if the SDK needs it; it is not a security boundary.

| Case | Response |
|---|---|
| Unauthenticated `/api/*` or `/export` | 401 `{error:"unauthenticated"}`, `Cache-Control: no-store` |
| Foreign or missing id | 404, identical body for both |
| Server Action, unauthenticated or foreign | HTTP 200 `{ok:false}`; UI returns to `/` |

- **Gap:** Server Actions cannot return 403/404 at HTTP level, so the graded evidence cannot be Server Actions. Add a thin JSON API reusing the existing, currently unused db CRUD: `app/api/todos/route.ts` (GET list, POST), `app/api/todos/[id]/route.ts` (GET, PATCH, DELETE), `app/api/characters/route.ts` and `[id]/route.ts`. Handlers ignore owner hints in URL, header or body; the owner comes from the session only. State-changing handlers require `Content-Type: application/json` and a matching `Origin`.
- **Session strength (T07-C109, C114):** the SDK caches the session in a signed cookie for `sessionDataTtl` (default 300 s), so a replayed cookie may pass for 5 minutes after sign-out. Option A: `sessionDataTtl: 0` or a per-call cache bypass. Option B: `getSession()` plus one query on `neon_auth.session` (id, `expiresAt`). Recommendation: A first; acceptance by curl (sign in, save the cookie jar, sign out, replay the jar, expect 401); add B if it still passes.

## 4. Lazy plan and todo generation per owner

`ensureCurrentPlans`, `ensurePeriodPlan`, `generateTodos`: the `registrations` CTE, `NOT EXISTS`, `needs_todos`, `eligible` queries filter `owner_id`; inserted `plan` and `todo` rows carry the owner (todos copy from the plan); conflict target `(owner_id, period_kind, starts_at)`. Only called from the owner's own page load. A new account gets an empty weekly and monthly plan on first load.

## 5. Migration of the task 6 data

Script `scripts/claim-data.mjs --email <owner email> [--apply]`: refuses without a branch marker; default is a dry run printing per-table counts of `owner_id IS NULL`; looks up the user id by email in `neon_auth."user"` (aborts unless exactly one match); with `--apply` one `sql.transaction` runs `UPDATE <6 tables> SET owner_id=$1 WHERE owner_id IS NULL` (re-running changes 0 rows); asserts zero NULLs and prints before/after counts. The core is a function `claim(sql, ownerId)` so vitest on `t07-test` can test it.

Order on `t07-production`: (1) human downloads a fresh `/export`; (2) apply the schema in ONE phase (owner columns, new per-owner unique indexes and the drops of the old global ones together; the Implementer found that dropping the old `(period_kind, starts_at)` index breaks the old code's `ON CONFLICT`, which does not matter because the task 7 site is a protected copy that nobody uses; owner stays nullable until the claim); the check `entry.character_id IS NULL` = 0 on `t07-production` was run on 2026-12-04 by the Orchestrator and is 0, so the legacy block can go; (3) human enables Neon Auth on the branch, sets the cookie secret and trusted domain in Vercel, decides on the Google production OAuth app; (4) deploy the new code (until the claim nothing is visible to anyone); (5) the owner signs up, then human OK for `claim-data --apply`; (6) human OK for NOT NULL enforcement and the old-index drops (rerun `db:apply`), compare counts to the export.

Rehearsal: the vitest on `t07-test` (fake id, idempotence, counts, a second owner sees nothing); then the real script on `t07-dev` with a throwaway account; preferably also on a disposable `t07-prodcopy` branch with Neon Auth enabled. Never `reset --parent` `t07-dev` (its auth state would be lost).

## 6. Export and account deletion

`/export`: `requireOwner()`, every table and the retro CTE filtered by `owner_id`, `owner_id` stripped, nothing from `neon_auth`. Delete account: one transaction deleting the owner's `run_record`, `plan_pick`, `todo`, `plan`, `entry`, `game_character` (children first), then `auth.deleteUser()` (retry-able); the screen states that data and account are removed.

## 7. Tests

- DB level on `t07-test` (no `neon_auth` needed): two fake owners with fixtures; every exported function called as A with B's ids must return not-found, false or empty; B's counts in all tables identical before and after rejected updates and deletes; B to A the same; both owners may use the same character name; foreign `character_id`, plan, todo, entry ids in bodies are covered.
- Route level: `vi.mock` the `requireOwner` module (A, B, or throw): 401, 404 (same body for foreign and missing), 200 for own, no foreign id anywhere in list JSON, owner hints in URL/header/body ignored.
- End to end on `t07-dev`: a scripted curl run with two real accounts and cookie jars (also the logout replay); this produces the submission evidence; test accounts removed afterwards.

## 8. Chunks (riskiest first)

1. **Schema + core scoping** (Implementer): `schema.sql`, `db/owner.ts`, two-owner test helper, core group (characters, entries, register, entry-limits, plans, todos, runs, registration-sync, week). Check: matrix tests pass on `t07-test`; `schema.test.ts` and `schema-contract.test.ts` updated; a second owner can use the same character name.
2. **Rest of the db layer and all callers** (Implementer, same branch): day-plan, retro, weekly-retro, improvement, changes, export, `app/auth/server.ts`, the auth handler route, every action and page. Check: registry test passes; `npm test` and `npm run build` pass; no `connectDatabase()` caller without an owner.
3. **Login at `/`** (UI for screens, Implementer for session strength): sign-up, sign-in with email and Google, sign-out, same message for wrong password and unknown email. Check: a private window shows login without data; the logout replay returns 401 (decides option A or B).
4. **JSON API for evidence** (Implementer): `/api/todos`, `/api/characters`, `/export` 401, Origin and Content-Type checks. Check: route tests; curl on `t07-dev` shows 404 and 401 with before/after counts.
5. **Claim script and rehearsal** (Implementer builds, Orchestrator runs). Check: vitest passes; the `t07-dev` dry run and apply show correct counts.
6. **Export, account deletion and screen text** (Implementer + UI). Check: A's export has none of B's ids; deleting A leaves B's counts unchanged.

## 9. Risks and unverified

Cached session after sign-out (chunk 3 settles it); a forgotten owner on a join or subquery (compile-time parameter, matrix and registry tests); foreign ids in bodies; the schema change on real data must follow the section 5 order; no HTTP 403/404 from Server Actions (hence chunk 4); production Google sign-in needs the owner's own OAuth app (human); CSRF (Origin check); do not use `neon deploy` or `neon checkout` (branch auto-expiry policy in `neon.ts`).

Unverified: `neon_auth.user` and `neon_auth.session` column names and id type; the installed `@neon/auth` version and whether it can bypass the session cache; whether sign-out deletes the session row; password hashing and session lifetime (not in the docs read); cookie names under the app proxy.

## Choices for the human

1. Use a JSON API (`/api/todos`, `/api/characters`) as the graded evidence surface (needed for real 401/404 responses).
2. Session strength: try option A (`sessionDataTtl: 0`) first, option B as fallback.
3. Rehearse the claim on a disposable `t07-prodcopy` branch with Neon Auth enabled.
