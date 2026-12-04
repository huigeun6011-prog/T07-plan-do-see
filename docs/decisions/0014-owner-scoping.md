# 0014 — Owner scoping: `owner_id` on every record and an owner parameter on every database function

- **Status:** accepted
- **Date:** 2026-12-04

## Context

The task 6 diary had no owner concept: one user, a public link. Task 7 (`docs/TASK-7.md`, cards 3 and 4) needs every record to belong to one account, reads, updates and deletes of another account's rows to be rejected in both directions, list responses never to contain foreign rows, and the rejection to be traceable to a source location. The plan is `docs/plans/0004-task7-owner-scoping.md` (Planner, reviewed by Reviewer-Claude on 2026-12-04).

## Decision

- A nullable `owner_id text` column with an index on the six tables `game_character`, `entry`, `plan`, `plan_pick`, `todo`, `run_record`; the view `todo_state` exposes it. The value is `neon_auth.user.id` (a uuid, held as text). No foreign key to `neon_auth` (the schema must apply on branches without Neon Auth, and account deletion removes the rows explicitly). Children copy the owner from the owner-filtered parent inside the same INSERT, never from the client.
- Every exported database function takes `(sql, owner: OwnerId, ...)` (`db/owner.ts`, a branded string), so a forgotten owner is a compile error. Every statement that touches an owned table carries an owner condition, including subqueries, CTEs and shared SQL fragments. A write is one statement with the owner in the WHERE; zero rows means "not found". Foreign ids in arguments (character, plan, todo, entry ids, reorder lists, a patched `character_id`) resolve through an owner-filtered parent. `owner_id` is never a patchable field.
- Global unique rules become per owner: active character name, one plan per period (`owner_id, period_kind, starts_at`), one entry per title; the `ON CONFLICT` targets follow. Rules that use globally unique ids stay as they are. The legacy block that moved ownerless registrations to a `계정` character was removed.
- `requireOwner()` (`app/auth/server.ts`) reads the server session on every call (`disableCookieCache`), then checks the allowlist `ALLOWED_EMAILS` (ADR 0013), before any database call. Every server action, route handler and page calls it first. Failures: 401 without a session, 403 for a signed-in stranger, 404 with one shared body for a foreign or missing id (planned JSON API); server actions return a failure result (they cannot set HTTP codes).
- Lazy plan and todo generation runs per owner. Existing task 6 rows keep `owner_id` NULL until the claim script (`db/claim.ts`, `scripts/claim-data.mjs`) moves them to one account in one transaction (it deletes the claimant's own empty auto-generated plans and todos first, refuses if the claimant already owns content, is idempotent, and asserts that no NULL owners and no parent and child owner mismatches remain). `NOT NULL` is set only by a guarded block when no NULL rows remain.
- Tests: a two-owner cross-access matrix on every exported function (read, update, delete both ways, list isolation, before and after counts), a registry test that fails when a database export has no matrix entry or does not take `(sql, owner, ...)`, tests that legacy NULL-owner rows are invisible to every account, a scan that every `use server` export goes through `requireOwner`, the claim tests.

## Alternatives considered

- **Postgres row level security with `set_config('app.owner')`** — the HTTP driver runs one query per request, so every call would need wrapping, and the owner role probably bypasses RLS. Rejected.
- **Owner only on the root tables and inheritance through joins** — fewer columns, but list queries, export and account deletion would each need joins and one forgotten join is a leak. Rejected for greppable, direct columns.
- **Two-phase schema (keep the old unique indexes until the claim)** — needed only if the old code keeps serving real traffic; the task 7 site was an unused protected copy, so one phase was used.

## Consequences

- Every new database function must take the owner and get a matrix entry, or the registry test fails.
- Known limit: `LOCK TABLE entry IN SHARE ROW EXCLUSIVE MODE` in the bulk registration is table-wide, so one account's bulk import blocks other accounts' entry writes (availability only; parked).
- `contracts/pds-schema-v2.json` declares `owner_id` NOT NULL as the final state while the schema leaves it nullable until the claim is done (documented in the contract).
- Server actions cannot show 403 or 404; the graded evidence needs the JSON API of plan 0004 section 3 (not built yet).
