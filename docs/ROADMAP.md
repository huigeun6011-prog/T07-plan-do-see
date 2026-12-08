# Roadmap

Priorities, not tasks. Detailed work lives in `docs/plans/`. Current state and the suggested order: `docs/STATUS.md`. Task 6 (the no-login diary) is submitted and frozen in the repository `T06-plan-do-see`; this repository carries it forward as task 7.

## Now (task 7, `docs/TASK-7.md`)

Login, sessions, owner scoping, the claim of the task 6 data, owner-only access, email verification, password reset, the credit line, the go-live, the JSON API for every browser call (ADR 0017), account deletion (ADR 0018) and the stale session cookie fix are done. What is left is the five-day screen of T07-C132, the five-day run, the evidence and the submission.

## Next (in this order, the human may reorder)

1. Decide and build T07-C132: a screen whose sum and mean match the hand total of the five-day record (recommended: manually entered doping-group records inside the weekly retro sheet; needs a table addition, an ADR and a full test run).
2. Continue the five-day observation (Days 4 and 5) and compare days 1-2 with days 3-5 with the same formula ([plan 0005](plans/0005-five-day-run.md)).
3. At submission time: evidence on the `t07-dev` branch with two throwaway accounts, every secret masked (sign-up, duplicate, same message, stored hash, two accounts with the same password, logout replay, password reset then replay, session expiry, cookie attributes, cross-account read/update/delete both ways through the API, list isolation, unauthenticated).
4. `docs/SUBMISSION-T07.md`: six sections, four-line check, three AI lines, annotated images; state the pinned task 6 commit and the credit-line difference (T07-C77, C78); section 6 lists the known gaps.
5. Final sweep: private-window check of T07-C01 and T07-C03, secrets and XSS (T07-C46), final Reviewer run with no open high or medium finding, submission by the human.

## Later

- [ ] Floating capture overlay. Preserve the parked prototype branch for reference and local preview. Production integration is deferred.
- [ ] Vercel firewall rate limit on `/api/auth/*` if the Hobby plan allows it (the human's OK first); custom SMTP for mail if the shared sender proves unreliable
- [ ] Table-wide `LOCK TABLE entry` in the bulk registration becomes an owner-keyed advisory lock (availability only)
- [ ] A browser-only trial mode on a separate address such as `/demo` (idea of the human, not for the task 7 submission: `/` must stay a login screen)
- [ ] Task 6 leftovers: month calendar of completions, event plans (W5), doping catalog and coin forecast, phone layout pass, AI recap (ADR 0005); remove `db/ping.*` and drop the old `ping` table
- [ ] Request body size cap on the API routes; clear a stale session cookie from a route handler; let the recommendation fill the budget to the maximum in the 13-boss case
- [ ] Delete the old Neon branch `t07-base-2026-12-04` together with `t07-dev` and `t07-test` when they are no longer needed

## Done

- [x] 2026-12-07/08: JSON API for all server calls and the file split (ADR 0017, plan 0006), recommendation reserve of one minute per group of three or more bosses with pinned bosses counted, stale session cookie fix, account deletion (ADR 0018). See [the work record](history/api-account-planner-2026-12.md).

- [x] Daily planner and automatic boss timing, including exact seconds, capture-assisted completion, Hard Lucid and Hard Will. See the [release history](history/capture-and-planning-2026-12.md).
- [x] Task 6: the no-login diary (weekly screen, edit mode, daily plan, weekly retro, export), submitted with the pinned commit `db636f1` (`docs/SUBMISSION.md`)
- [x] Task 7 foundation (2026-12-04): Neon Auth login, owner scoping of the whole db layer (ADR 0014), claim of the task 6 data, owner-only access with the allowlist, sign-up closed at the service, email code at sign-up, password reset by email code, sign-out icon, credit line, go-live of `plan-do-see-t07`
- [x] Project bootstrapped from template; loop mode (ADR 0002); stack settled (ADR 0003); data model (ADR 0004)
