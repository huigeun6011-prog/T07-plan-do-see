# 0018 — Account deletion removes the Neon Auth rows directly in the database

- **Status:** accepted
- **Date:** 2026-12-08

## Context

Task 7 (T07-C134) asks that deleting the account also deletes the owner's data, or that the screen says so. The data part is ours. The sign-in account lives in the managed Neon Auth schema (`neon_auth`, ADR 0013). The self-service `delete-user` endpoint of the SDK answers 404 on the managed service: it is not enabled and there is no setting to enable it (checked with `neon neon-auth config` and `plugins list`). The only supported delete is the admin API (`neon neon-auth user delete`), which needs a Neon API key that can manage the whole project; that key must not live in the app.

Sign-up is closed on production, so deleting the real owner's account means the owner cannot sign in again unless sign-up is reopened.

## Decision

`DELETE /api/account` (human decision 2026-12-08) deletes, in ONE transaction, the owner's rows in the six diary tables (children first, every statement `WHERE owner_id`) and then the owner's rows in `neon_auth.session`, `account`, `member`, `invitation` and finally `neon_auth."user"`. If the `neon_auth` schema does not exist on a branch (the test branch), only the diary part runs. The route requires a signed-in owner, the Origin and Content-Type checks, and the exact body `{"confirm":"delete my account"}`; the screen asks the owner to type `삭제` and offers `/export` first. The response expires the session cookies; the old cookie fails because its session row is gone (the app does not use the cookie cache).

## Alternatives considered

- Service API `deleteUser` — returns 404 on the managed service, cannot be enabled.
- Neon API key in the app for the admin delete — a key that can delete branches or the project in a serverless runtime is a worse risk than the direct delete.
- Delete the diary data only and keep the sign-in account — leaves the account behind and does not meet "delete the account".

## Consequences

Account deletion works and is atomic. It writes to a managed schema without the service's API: if Neon Auth adds tables that reference the user or changes column names, the function must be updated (the foreign keys found on 2026-12-08: `session`, `account`, `member`, `invitation`). This must be written in the submission section 6 ("not blocked yet"). Real data is destroyed by one request: the screen warns, asks for a typed word and links to `/export`; tell the human to download `/export` before ever using it on production, and that signing in again needs sign-up reopened on the service.
