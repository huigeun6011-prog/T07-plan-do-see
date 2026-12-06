# Plan-Do-See Diary (ALEPH tasks 6 and 7)

Task texts (verbatim): `docs/TASK.md` (task 6, T06-Cxx, submitted and frozen in the repository `T06-plan-do-see`) and `docs/TASK-7.md` (task 7, T07-Cxx: accounts, sessions and access control on top of the same diary). They are the source of truth for the pass criteria. This repository is the task 7 line; the sections below describe the diary itself, and the task 7 additions are in "Task 7 scope".

## Purpose

A Plan-Do-See diary whose plan, todo, run record and retro data are linked in a server database, with no login, filled with the owner's real plans. The core is domain-neutral. The first real data is the owner's weekly MapleStory (KR) boss routine across several characters.

Why it exists beyond the checklist the owner already uses (maplechecklist.com, which resets each week and keeps no memory): it keeps the plan-versus-actual history and helps decide what to do when time is short.

## Users and use cases

- One user (the owner). Task 6: the link was public, anyone with it could read and write. Task 7: sign-in is required and only the owner's account is allowed (allowlist, sign-up closed), so the data is private.
- Weekly: see what is left per character, tick bosses off, record how long they took; events (with their own period and missions) are tracked as separate plans.
- Daily: say how many minutes are available, get a suggested set of bosses (advisory only).
- Monthly: check whether the doping coins last until month end.

## Scope

In scope (confirmed, see STATUS decision log):
- Plans (weekly, monthly, event), todos, run records, retro per `docs/TASK.md` cards 1-5. Recurring tasks are registered with a repeat setting; non-repeating ones belong to an event.
- Characters as data (4 now, a 5th in winter). Per (character, boss) entry: clear minutes, reward (meso), party size, doping names, memo. Difficulty is part of the boss name, not a field.
- Weekly entries (reset Thursday 00:00 KST) and monthly entries (reset 1st 00:00 KST), including one account-level monthly entry with no character.
- Overview of what is left per character, with remaining minutes.
- "Today" suggestion: input minutes and party availability, get the set with the highest net meso that fits. Advisory, never enforced.
- Monthly doping-coin forecast (recorded, not built: only the Champion's Blessing costs coins, about 1,200 per 30-minute block).
- Daily plan (`오늘 N분`): a recommendation over all characters, confirmed once per day, with a daily retro (ADR 0009, ADR 0010, plan 0003).
- Retro improvement by an AI recap (button, server-side key, built last).

Planned later (not started): automatic clear-time measurement from a browser screen share, analysed in the browser (see STATUS decision log). Manual entry stays as the fallback.

Non-goals (explicitly out of scope):
- Letting the AI compute retro numbers or change registrations directly.
- Choosing doping prices or market values, damage-efficiency calculation, doping swap advice, live buff timers. (Changed 2026-12-02: the plan MAY list which doping to drink in a timeline for the human's own doping levels; the human assigns the level of each boss, see ADR 0010.)
- Boss price or market tracking.
- Predicting whether the week can be completed.
- Reading game memory, hooking the process or intercepting game traffic.
- Scraping maple-boss.com (its terms forbid automated collection).
- Social sign-in, multi-factor sign-in and passkeys (Google sign-in was discarded on 2026-12-04; they are listed as open limits in the task 7 submission).

## Task 7 scope (accounts and access control)

- Sign-up, sign-in, sign-out, email verification code at sign-up, password reset by email code; Neon Auth, ADR 0013. Password hashes are made and kept by the service, never read by the app.
- Every record belongs to one account; every read, update and delete is owner-scoped; rejected requests show 401, 403 or a 404 that hides existence; ADR 0014, plan 0004.
- The task 6 data is moved into the owner's account; export of the owner's data; account deletion with the owner's data (to build).
- Owner-only operation (the human's wish): allowlist `ALLOWED_EMAILS`, sign-up closed at the service, no CAPTCHA (T07-C01 forbids it on the submitted URLs); rate limits and DDoS: the platform's, plus a firewall rate limit if the plan allows.
- A five-day real-use run with one rule change ([plan 0005](plans/0005-five-day-run.md)) and the authentication write-up (`docs/SUBMISSION-T07.md`).

## Constraints

- Task 6 constraint (history): the link was public and login-free, so only content fine to be public could be entered. Task 7: the link opens only a login screen; the diary is private to the owner's account. Still no character nicknames or other people's data; job names are fine.
- Data lives in a server database, not browser storage.
- Dates use Seoul time; resets are Thursday 00:00 (weekly) and 1st 00:00 (monthly).
- No secrets in the browser, deploy files, network responses, console or Git history.
- Deadline: the human treats the 8-10 h estimate as soft; the auto-measure feature is planned for about a week.
- Stack: settled, see below.

## Stack

Next.js (React, TypeScript) on Vercel Hobby with GitHub auto-deploy, Neon Free Postgres, plain SQL (ADR 0003), Neon Auth for accounts (ADR 0013). AI recap through the Anthropic API (ADR 0005, not built).

## Glossary

| Term | Meaning |
|---|---|
| 보스 / boss | Weekly or monthly boss fight; the name includes the difficulty, e.g. "노말 진힐라" |
| 클리어타임 / clear time | Minutes a boss takes for a given character; differs per character |
| 도핑 / doping | Temporary buffs with their own timers; each kind runs independently, same name does not stack |
| 시퀀스 | In-game system where the doping set is named; an unnamed doping means the default one |
| 유챔도핑 | 30-minute doping bought with Dragon Island coins |
| 드래곤 아일랜드 | Monthly account-level content that earns the doping coins |
| 보스 결정석 | Boss reward item; its sale value is the boss's reward in meso |
| 메소 / meso | In-game currency |
