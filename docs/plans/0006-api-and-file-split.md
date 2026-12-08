# Plan 0006 — JSON API for all server calls, then split large files

- **Status:** DONE. API chunks A, B, C merged to `main` (`149bc7e`) and deployed 2026-12-08; the file split of `lib/day-planner.ts` and `DayPanel.tsx` merged as `63d2b54` (`EditView.tsx`, 498 lines, was left as it is). Decision: ADR 0017. Details: `docs/history/api-account-planner-2026-12.md`.
- **Order:** API first (behavior change, full tests), file split after (structure only).

## Route map (one chunk each, same branch)

Existing actions to replace; the db functions behind them stay as they are.

| Chunk | Actions today | Routes (method path) |
|---|---|---|
| A | `app/register/actions.ts`: add/rename/reorder characters, add/save/remove/reorder entries, preview/commit entry lines | `POST /api/characters`, `PATCH /api/characters/[id]` (rename), `PUT /api/characters/order`, `POST /api/entries`, `PATCH /api/entries/[id]`, `DELETE /api/entries/[id]`, `PUT /api/entries/order`, `POST /api/entry-lines/preview`, `POST /api/entry-lines/commit`; plus reads `GET /api/characters`, `GET /api/entries/[id]` |
| B | `app/week/actions.ts`: load week, apply changes, character color, done, count, minutes | `GET /api/week`, `POST /api/changes`, `PATCH /api/characters/[id]` (color, same route as rename), `PUT /api/todos/[id]/done`, `PUT /api/todos/[id]/count`, `PUT /api/todos/[id]/minutes`; plus `GET /api/todos`, `GET /api/todos/[id]`, `PATCH`/`DELETE /api/todos/[id]` from plan 0004 section 3 (evidence surface) |
| C | `app/week/day-actions.ts`, `app/week/retro-actions.ts`: load day, confirm, revise, reorder, history, retro pending/bell/overlay | `GET /api/day`, `POST /api/day-plan` (confirm), `PUT /api/day-plan` (revise), `PUT /api/day-plan/order`, `GET /api/day-plan/history`, `GET /api/retro/pending`, `GET /api/retro/bell`, `GET /api/retro/[planId]` (overlay; no id = latest) |

Names are a recommendation. The Implementer may adjust a path if a route needs it, and lists the final map in its report.

## Rules for every route

- Call `requireOwner()` first. Unauthenticated: 401 `{"error":"unauthenticated"}`; signed in but not allowed: 403 `{"error":"forbidden"}` (reuse `forbiddenResponse`); both with `Cache-Control: no-store`.
- A foreign or missing id: 404 with an identical body for both cases. Validation error: 400 with `{field, message}`. Version conflict: 409. Anything unexpected: 500 with a generic body (no SQL, no stack).
- Mutating methods require `Content-Type: application/json` (else 415) and an `Origin` equal to the request origin (else 403). Reads (`GET`) need neither.
- Owner hints (`owner`, `owner_id`, `ownerId`) in URL, headers or body are ignored; the owner comes only from the session.
- One shared helper (suggested `app/api/_lib/handler.ts`) does the auth, Origin, Content-Type, error mapping and `revalidatePath` where the action used it. Routes stay thin: parse, call the existing `db/*` function, map the result.
- The browser side: one small wrapper (suggested `lib/ui/api-client.ts`) with the result shape the screens already use (`{ok:true,...} | {ok:false, code?, field?, message}`; a 401 or 403 becomes `code: "unauthenticated"`), so screens change only their import and call. A network failure is a failed result, never a throw.
- `app/page.tsx` keeps its direct server render of the first screen (`loadRegistration`, `loadWeek` after `requireOwner()`).
- Delete each `actions.ts` file only when nothing imports it.

## Tests

- Route tests per chunk with `vi.mock` of `requireOwner` (owner A, owner B, throw `AuthError`, throw `ForbiddenError`): 401, 403, 404 (same body for foreign and missing), 400, 409, 200; no foreign id in list JSON; owner hints ignored; Origin and Content-Type checks.
- Replace `tests/server-action-ownership.test.ts` with a route registry test: every `app/api/**/route.ts` exported handler calls `requireOwner()` before any other await or db call (the existing test shows the AST approach), and no `"use server"` file remains in `app/`.
- Port `tests/register-actions.test.ts` and `tests/week-actions.test.ts` to the route handlers. Keep what they proved (owner scoping, validation, conflicts).
- Full `npm test` and `npm run build` after each chunk (`t07-test` is shared: never two full runs at once).

## File split (after the API is merged)

- `lib/day-planner.ts` (880 lines): split by responsibility (types and shared metrics; simulation and drink schedule; block and free packing; recommendation; must-do pins and ranges). Keep the public exports and import paths working (barrel file at the old path) so callers and tests need no change; pure moves only.
- `app/week/DayPanel.tsx` (695 lines): extract the history view, the candidate picker and the state hooks into sibling files; no visual change.
- `app/week/EditView.tsx` (498 lines): later, only if still wanted.
- Check: all existing tests pass unchanged, `npm run build`, the screen opens (Orchestrator checks in the browser).
