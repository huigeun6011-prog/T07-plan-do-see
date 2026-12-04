# 0013 — Authentication: Neon Auth (managed Better Auth)

- **Status:** accepted
- **Date:** 2026-12-04

## Context

Task 7 (`docs/TASK-7.md`) adds sign-up, login, logout, session handling and per-account access control to the task 6 diary. The submission must state which method was chosen (direct implementation, library or authentication service), why, and which alternatives were considered and rejected (T07-C91 to C93, C101 to C107). The app already runs on Next.js on Vercel with Neon Postgres, and users must own their rows: an owner column on every record and an owner check on every read, update and delete (cards 3 and 4).

## Decision

Use **Neon Auth** (managed Better Auth, provider `better_auth`) for accounts, password hashing and sessions. Email and password sign-in is required by the task (password hash evidence, duplicate email, same message for a wrong password and an unknown account), so it is on; **Google sign-in is added on top** so that the owner does not have to maintain a password for daily use. Users and sessions live in the `neon_auth` schema of the same database branch as the app data, so app tables can reference the user id. Access control (owner column, owner check in every query, 403 or 404 on foreign rows) is written in the app and is the part the task grades hardest.

The sign-in and sign-up screens are written in the project's own design (not a prebuilt kit) and call the Neon Auth client methods.

## Alternatives considered

- **Direct implementation** (own password hashing and session store) — more code to get wrong, nothing to gain for this task, and security code should not be home-made.
- **Self-managed Better Auth or Auth.js in the app** — also valid; gives more plugins (MFA, passkeys) and full control of the session table, but needs its own secrets, schema migration and hosting of the auth routes. Neon Auth already runs the same library next to the database. Revisit if a required feature (for example MFA) is missing.
- **Google sign-in only** — rejected: T07-C98, C99 and C101 to C107 need an email and password path (hash algorithm, stored hash, duplicate email, equal error text).
- **Post-quantum algorithms inside the app** (ML-KEM, ML-DSA) — rejected for the login path: password hashing (scrypt) and random server-side sessions use no public-key cryptography, so Shor's algorithm does not apply; the TLS key exchange is controlled by the browser and the host. The design avoids signed tokens (RS256 and ES256) on purpose. An optional signed export can be revisited after the five-day run.

## Consequences

- Password hashing is done by the library (scrypt by default in Better Auth; verify the stored value format in `neon_auth` before writing it into the submission).
- Hashes are secrets: never in `/export`, logs, screens or the repository. Only a throwaway test account's hash goes into the submission text.
- JWTs from Neon Auth last 15 minutes and are not revoked at sign-out; the app therefore checks the server session on every request instead of trusting a JWT alone (T07-C109, C114).
- Auth state branches with the database: each branch (`t07-dev`, `t07-test`, `t07-production`) has its own users and its own base URL. Enabling it is per branch.
- Google needs the owner's own OAuth app for production; the shared development credentials are enough for testing.
- `neon.ts` still carries a branch policy that auto-expires new branches after 7 days when `neon deploy` or `neon checkout` creates them: do not use those commands for this project, and remove the policy before relying on them.
