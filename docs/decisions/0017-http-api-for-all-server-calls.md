# 0017 — All client-to-server calls go through a JSON HTTP API

- **Status:** accepted
- **Date:** 2026-12-07

## Context

Every database read and write from the screens is a Next.js Server Action (`app/**/actions.ts`, `"use server"`). A Server Action always answers HTTP 200 with a framework payload, so the grading evidence of task 7 (real 401, 403 and 404 responses for another account's data, T07-C117 to C125) cannot come from it. Two call styles would also mean two places where the owner check could be forgotten. The human asked on 2026-12-07 that reads and writes use an API.

## Decision

Every call from the browser to the server that reads or changes diary data is an HTTP route under `app/api/` that returns JSON with a meaningful status (200, 400, 401, 403, 404, 409). Server Actions are removed. The first page render on the server may still call the same `db/*` functions directly, but only after `requireOwner()`, with the same `OwnerId` parameter on every query. The owner always comes from the session; owner hints in the URL, headers or body are ignored. State-changing routes require `Content-Type: application/json` and a matching `Origin`.

## Alternatives considered

- Keep Server Actions and add a parallel evidence API only — two paths to the same data, twice the places to forget an owner check; the reads and writes the grader sees would not be the ones the app uses.
- Writes through the API, reads through Server Actions — no technical reason for the split; the read evidence (C117, C124, C125) needs real status codes too.

## Consequences

Status codes and bodies are testable at HTTP level (route tests and curl evidence). The client needs a small `fetch` wrapper with the same result shape the screens use today. Server rendering of the first screen is unchanged. A route registry test replaces `tests/server-action-ownership.test.ts`: every `route.ts` handler must call `requireOwner()` before its work. Plan: `docs/plans/0006-api-and-file-split.md`. Extends plan 0004 section 3.
