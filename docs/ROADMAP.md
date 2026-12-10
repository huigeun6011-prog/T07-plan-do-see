# Roadmap

Priorities, not tasks. The project is in maintenance mode; current state: `docs/STATUS.md`.

## Later (only if the human asks)

- [ ] Floating capture overlay: the parked prototype lives on the branch `feat/boss-capture-overlay`; production integration is deferred.
- [ ] Vercel firewall rate limit on `/api/auth/*` if the Hobby plan allows it (the human's OK first); custom SMTP for mail if the shared sender proves unreliable
- [ ] Table-wide `LOCK TABLE entry` in the bulk registration becomes an owner-keyed advisory lock (availability only)
- [ ] A browser-only trial mode on a separate address such as `/demo` (`/` must stay a login screen)
- [ ] Leftovers: month calendar of completions, event plans, doping catalog and coin forecast, phone layout pass, AI recap (ADR 0005); drop the old `ping` table (its code was removed)
- [ ] Request body size cap on the API routes; clear a stale session cookie from a route handler; let the recommendation fill the budget to the maximum in the 13-boss case
- [ ] Delete the old Neon branch `t07-base-2026-12-04` together with `t07-dev` and `t07-test` when they are no longer needed

## Done

- [x] The diary: weekly screen, edit mode, daily plan with automatic boss timing, weekly retro, export
- [x] Accounts: Neon Auth login, owner scoping of the whole db layer (ADR 0014), owner-only access with the allowlist, email code at sign-up, password reset, account deletion (ADR 0018)
- [x] JSON API for every browser-to-server call (ADR 0017), recommendation reserve, hidden `/observation` page
