# Running the app on another computer

Never put real addresses, passwords, emails or screenshots in git or in chat messages. The files below are private on purpose. Current state and the next step: `docs/STATUS.md`.

## What you need

1. **Node.js 24** (the working computer uses 24.22.1; the project pins no version) and **git**.
2. **Access:** the GitHub repository `huigeun6011-prog/T07-plan-do-see` (public), the Neon project `long-math-90290988` (organization `org-polished-glitter-91829602`) and, only for operations, the Vercel project `plan-do-see-t07` (team `4pplemint`).
3. **CLIs for operations (optional for coding):** `neon` (log in with `neon auth`, OAuth in the browser), `vercel` (`vercel login`), `gh` (`gh auth login`). They are used to read connection strings, Neon Auth settings and Vercel variables.
4. **The code:** `git clone https://github.com/huigeun6011-prog/T07-plan-do-see.git`, `cd T07-plan-do-see`, `npm ci`. Fonts (`app/fonts/`) and the boss, item, doping, meso and badge images (`public/maple/`) are in the repository.

## The `.env.local` file (git-ignored, create it by hand)

Keep ONE development folder whose file points at the `t07-dev` and `t07-test` branches (a git worktree, see below) and never put the `t07-production` address there.

```
DATABASE_URL=                 # Neon pooled address of the branch t07-dev
DATABASE_URL_UNPOOLED=        # Neon direct address of the branch t07-dev
NEON_BRANCH=dev               # must be exactly dev
TEST_DATABASE_URL_UNPOOLED=   # direct address of the branch t07-test (a different host than t07-dev)
TEST_NEON_BRANCH=test         # must be exactly test
NEON_AUTH_BASE_URL=           # Neon Auth address of the branch t07-dev
NEON_AUTH_COOKIE_SECRET=      # any random string of at least 32 characters, for example 32 random bytes as hex
ALLOWED_EMAILS=               # only when you run the local server with real sign-in: the emails allowed to use the app (comma separated); empty means nobody
```

Where the values come from, without opening the console and without printing them to a shared place:

```bash
neon connection-string t07-dev  --project-id long-math-90290988 --pooled   # DATABASE_URL
neon connection-string t07-dev  --project-id long-math-90290988            # DATABASE_URL_UNPOOLED
neon connection-string t07-test --project-id long-math-90290988            # TEST_DATABASE_URL_UNPOOLED
neon neon-auth status --project-id long-math-90290988 --branch t07-dev     # Base URL = NEON_AUTH_BASE_URL
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # NEON_AUTH_COOKIE_SECRET
```

If `neon` asks for an organization, pass `--org-id org-polished-glitter-91829602`. On Windows Git Bash prefix `MSYS_NO_PATHCONV=1` when an argument starts with `/`. Or copy the whole `.env.local` from the working computer through a private channel (a USB stick, not a public chat or mail).

## Run and test

- **Start:** `npm run dev -- -p 3010`, then open http://localhost:3010 . `npm run dev` refuses to start unless `NEON_BRANCH=dev`. To see the signed-in screens, sign up on the `t07-dev` branch (sign-up is open and email verification is off there) with an address that is in `ALLOWED_EMAILS`; remove the test account afterwards (see STATUS: delete the user and its rows on the dev branch only).
- **Tests:** `npm test` (needs the dev and test addresses; the suite empties and refills the `t07-test` branch and refuses to run in a folder whose `.env.local` points at production). Never run two full runs at the same time: they share the `t07-test` branch. For a small UI change run only the touched test files (`npx vitest run <file>`) and `npm run build`.
- **Build:** `npm run build` (the type check runs inside it).
- **Dev schema behind the code:** if the signed-in home page shows "불러오지 못했습니다" (the page swallows the database error) after pulling new code, the `t07-dev` schema may be older than the code (for example a missing column such as `actual_seconds`). Run `npm run db:apply` in the dev worktree (additive and idempotent, refuses anything but the dev branch).
- **Signing in locally:** pass the allowed address only as an environment variable of the dev server process (`ALLOWED_EMAILS=<throwaway address>@example.com npm run dev -- -p 3010`), never in a file. Use a throwaway account and delete it afterwards (the account deletion button in the app does it, or delete the user and its rows on the dev branch only). A browser cookie of a deleted account shows the login screen, not an error.
- **Node:** Node 22 (22.23.5) also ran the build and the whole suite on 2026-12-08; Node 24 is what the first PC used.

## Folders (recommended layout)

- Main folder (`main`): holds no development addresses. Production steps (schema apply, claim script) were done from here with temporary `NEON_BRANCH=production` lines that were removed again; the DB scripts and DB tests refuse to run in the main folder otherwise.
- Development worktree: `git worktree add ../T07-dev --detach main`, then create its `.env.local` as above. Do the work and the tests there. Worker agents get their own worktrees with a COPY of this file.
- Keep a copy of `.env.local` somewhere safe before deleting a worktree or a folder (once, a deleted worktree took the only copy of the dev addresses with it; the addresses can be rebuilt from the Neon CLI as shown above).

## Vercel

- `vercel link --yes --project plan-do-see-t07` links a folder; it writes a `.env.local` with a Vercel token and appends `.vercel` and `.env*` lines to `.gitignore`: do not commit that `.gitignore` change.
- Production variables (all hidden): `DATABASE_URL` (branch `t07-production`, pooled), `NEON_AUTH_BASE_URL`, `NEON_AUTH_COOKIE_SECRET`, `ALLOWED_EMAILS`. Change a value with `vercel env update <name> --environment production --value ... --yes --sensitive` (`vercel env rm` needs the human's approval). A push to `main` deploys production.
- The deployed address is https://plan-do-see-t07-blue.vercel.app . The shorter `plan-do-see-t07.vercel.app` belongs to someone else.

## Production data steps (human's OK each time)

The schema is applied with `npm run db:apply:production` from the main folder with `DATABASE_URL_UNPOOLED` (direct address of `t07-production`) and `NEON_BRANCH=production` in `.env.local`; remove those two lines again afterwards. The claim script is `npm run db:claim -- --user-id <id>` (dry run first, then `--apply`; production also needs the flag `--i-know-this-is-the-real-data`). Details: `docs/plans/0004-task7-owner-scoping.md` section 5 and ADR 0014. Download `/export` while signed in before any such change.

## Safety rules

- Never put the `t07-production` or the task 6 `production` address into a development `.env.local`: the dev server writes to whatever database the file points at.
- A push to `main` deploys the real site. Do not push from a computer used only for looking.
- Do not use `neon deploy` or `neon checkout` in this project: `neon.ts` carries a branch policy that expires new branches after 7 days.
- The task 6 site and database (`T06-plan-do-see`, Neon branch `production`) are frozen: do not change them.
