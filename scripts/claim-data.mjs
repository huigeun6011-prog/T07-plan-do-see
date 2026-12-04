// Usage (Node 24): npm run db:claim -- --email <address> [--apply]
// Use --user-id <id> instead of --email to skip the Neon Auth lookup.
// Supply NEON_BRANCH (dev or test) and DATABASE_URL_UNPOOLED in the environment.
// In a dev shell without inherited DB settings, use:
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --env-file=.env.local scripts/claim-data.mjs --email <address>
// Dry run first. The table shows total rows before, unowned rows to move,
// and total rows after. In a dry run the after count is the unchanged total.
// An apply can remove empty recurring plans and their generated todos from the
// receiving account, so those tables may have lower totals afterwards.
// For production, both NEON_BRANCH=production and
// --i-know-this-is-the-real-data are required, including for a dry run.
import { parseArgs } from "node:util";
import { neon } from "@neondatabase/serverless";
import { claim, ClaimError } from "../db/claim.ts";

class ScriptError extends Error {}

function options() {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        email: { type: "string" },
        "user-id": { type: "string" },
        apply: { type: "boolean" },
        "i-know-this-is-the-real-data": { type: "boolean" },
      },
    }));
  } catch {
    throw new ScriptError("Usage: specify --email <address> or --user-id <id>, with optional --apply.");
  }
  if (values.email === undefined && values["user-id"]?.trim()) return values;
  if (values["user-id"] === undefined && values.email?.trim()) return values;
  throw new ScriptError("Specify exactly one of --email <address> or --user-id <id>.");
}

function connectClaimDatabase(realData) {
  const { NEON_BRANCH, DATABASE_URL_UNPOOLED } = process.env;
  if (NEON_BRANCH !== "dev" && NEON_BRANCH !== "test"
    && !(NEON_BRANCH === "production" && realData)) {
    throw new ScriptError("Claim blocked: set NEON_BRANCH to dev or test. Production needs the explicit real-data flag.");
  }
  const url = DATABASE_URL_UNPOOLED && URL.parse(DATABASE_URL_UNPOOLED);
  const host = url && url.hostname.split(".")[0];
  if (!host || !["postgres:", "postgresql:"].includes(url.protocol) || host.endsWith("-pooler")) {
    throw new ScriptError("DATABASE_URL_UNPOOLED must be a direct Postgres URL.");
  }
  return neon(DATABASE_URL_UNPOOLED);
}

async function findOwner(sql, email) {
  const [columns] = await sql.transaction([
    sql`
      SELECT column_name, data_type
      FROM information_schema.columns
      WHERE table_schema = 'neon_auth' AND table_name = 'user' AND column_name IN ('id', 'email')
    `,
  ], { readOnly: true });
  if (!columns.some((column) => column.column_name === "id" && column.data_type === "uuid")
    || !columns.some((column) => column.column_name === "email" && column.data_type === "text")) {
    throw new ScriptError("Could not verify the expected Neon Auth user table and columns.");
  }

  const [users] = await sql.transaction([
    sql`SELECT id::text AS id FROM neon_auth."user" WHERE lower(email) = lower(${email}) LIMIT 2`,
  ], { readOnly: true });
  if (users.length !== 1 || !users[0].id) {
    throw new ScriptError("Neon Auth email lookup must match exactly one user.");
  }
  return users[0].id;
}

try {
  const args = options();
  const sql = connectClaimDatabase(args["i-know-this-is-the-real-data"]);
  const owner = args["user-id"]?.trim() ?? await findOwner(sql, args.email.trim());
  const apply = args.apply === true;
  const counts = await claim(sql, owner, { apply });
  console.log(apply ? "Claim applied." : "Dry run. No rows changed.");
  console.table(counts);
} catch (error) {
  if (error instanceof ClaimError || error instanceof ScriptError) {
    console.error(error.message);
  } else {
    const code = typeof error?.code === "string" && /^[0-9A-Z]{5}$/.test(error.code) ? error.code : null;
    console.error(code ? `Claim failed (SQLSTATE ${code}).` : "Claim failed while connecting to or querying PostgreSQL.");
  }
  process.exitCode = 1;
}
