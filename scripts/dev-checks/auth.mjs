import { randomBytes, randomUUID } from "node:crypto";
import { neon } from "@neondatabase/serverless";

// Run with node --env-file=.env.local scripts/dev-checks/auth.mjs
// Start the dev server on port 3021 before running this check.
const origin = "http://localhost:3021";
const { NEON_BRANCH, DATABASE_URL_UNPOOLED, DATABASE_URL, NEON_AUTH_BASE_URL } = process.env;
const diaryTables = ["plan_pick", "run_record", "todo", "plan", "entry", "game_character"];
const suffix = randomUUID();
const emailA = `t07-test-a-${suffix}@example.com`;
const emailB = `t07-test-b-${suffix}@example.com`;
const emails = [emailA, emailB];
const passwordA = randomBytes(24).toString("base64url");
const passwordB = randomBytes(24).toString("base64url");
const knownCodes = new Set([
  "INVALID_EMAIL_OR_PASSWORD", "INVALID_PASSWORD", "USER_NOT_FOUND",
  "USER_ALREADY_EXISTS", "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL",
  "EMAIL_NOT_VERIFIED", "INVALID_EMAIL", "PROVIDER_NOT_FOUND",
]);

class CheckError extends Error {}

function check(condition, message) {
  if (!condition) throw new CheckError(message);
}

function devDatabase() {
  const endpoint = (value) => new URL(value).hostname.split(".")[0].replace(/-pooler$/, "");
  check(NEON_BRANCH === "dev" && DATABASE_URL_UNPOOLED && DATABASE_URL && NEON_AUTH_BASE_URL,
    "The dev marker and all three dev URLs are required.");
  check(new Set([DATABASE_URL_UNPOOLED, DATABASE_URL, NEON_AUTH_BASE_URL].map(endpoint)).size === 1,
    "The database and auth endpoints must belong to the same dev compute.");
  return neon(DATABASE_URL_UNPOOLED);
}

async function request(label, path, { body, jar = new Map() } = {}) {
  const method = body ? "POST" : "GET";
  const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
  const headers = { Origin: origin };
  if (body) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = cookie;
  const response = await fetch(origin + path, {
    method, headers, body: body && JSON.stringify(body), redirect: "manual",
    signal: AbortSignal.timeout(30_000),
  });
  for (const header of response.headers.getSetCookie()) {
    const pair = header.split(";", 1)[0];
    const equals = pair.indexOf("=");
    const name = pair.slice(0, equals);
    const value = pair.slice(equals + 1);
    if (!value || /;\s*max-age=0(?:;|$)/i.test(header)) jar.delete(name);
    else jar.set(name, value);
  }
  const payload = response.headers.get("content-type")?.includes("application/json")
    ? await response.json()
    : await response.text();
  const code = knownCodes.has(payload?.code) ? ` code=${payload.code}` : "";
  const sent = [body?.password && "password=[masked]", cookie && "Cookie=[masked]"].filter(Boolean).join(" ");
  const received = [
    response.headers.has("set-cookie") && "Set-Cookie=[masked]",
    payload?.token && "token=[masked]",
    payload?.url && "url=[masked]",
  ].filter(Boolean).join(" ");
  console.log(`${label} | ${method} ${path} ${sent} -> ${response.status}${code} ${received}`.trimEnd());
  return { status: response.status, payload };
}

async function cleanup(sql) {
  const users = await sql`SELECT id FROM neon_auth."user" WHERE email = ANY(${emails}::text[])`;
  const owners = users.map(({ id }) => id);
  if (owners.length) {
    await sql.transaction([
      ...diaryTables.map((table) => sql.query(`DELETE FROM ${table} WHERE owner_id = ANY($1::text[])`, [owners])),
      sql`DELETE FROM neon_auth.verification WHERE identifier = ANY(${emails}::text[])`,
      sql`DELETE FROM neon_auth."user" WHERE email = ANY(${emails}::text[])`,
    ]);
  }
  const counts = await sql.transaction([
    ...diaryTables.map((table) => sql.query(`SELECT count(*)::int AS count FROM ${table} WHERE owner_id = ANY($1::text[])`, [owners])),
    sql`SELECT count(*)::int AS count FROM neon_auth."user" WHERE email = ANY(${emails}::text[])`,
    sql`SELECT count(*)::int AS count FROM neon_auth.account WHERE "userId"::text = ANY(${owners}::text[])`,
    sql`SELECT count(*)::int AS count FROM neon_auth.session WHERE "userId"::text = ANY(${owners}::text[])`,
    sql`SELECT count(*)::int AS count FROM neon_auth.verification WHERE identifier = ANY(${emails}::text[])`,
  ]);
  check(counts.every(([row]) => row.count === 0), "Dev cleanup verification found remaining test rows.");
  console.log("Dev cleanup verified: users, credential accounts, sessions, verification and diary rows = 0");
}

function report(error) {
  if (error instanceof CheckError) console.error(error.message);
  else if (/^[A-Z0-9]{5}$/.test(error?.code ?? "")) console.error(`Check failed (SQLSTATE ${error.code}).`);
  else console.error("Check failed during the preceding step.");
  process.exitCode = 1;
}

async function run() {
  const sql = devDatabase();
  const [preflight] = await sql`
    SELECT has_table_privilege('neon_auth."user"', 'DELETE') AS can_clean,
      (SELECT count(*)::int FROM information_schema.columns
        WHERE table_schema = 'public' AND column_name = 'owner_id'
        AND table_name = ANY(${diaryTables}::text[])) AS owned_tables
  `;
  check(preflight.can_clean && preflight.owned_tables === diaryTables.length,
    "Apply the owner-scoped schema to t07-dev and verify cleanup access before creating accounts.");

  console.log(`Dev fixture reference: ${suffix}`);
  try {
    const home = await request("Signed-out home", "/");
    check(home.status === 200 && home.payload.includes('type="password"'), "The signed-out home did not show login.");
    check((await request("Signed-out export", "/export")).status === 401, "Signed-out export did not reject.");
    for (const [label, email, password] of [["A", emailA, passwordA], ["B", emailB, passwordB]]) {
      const result = await request(`Sign up ${label}`, "/api/auth/sign-up/email", { body: { name: label, email, password } });
      check(result.status === 200, `Sign-up failed for ${label}.`);
    }
    const duplicate = await request("Duplicate A", "/api/auth/sign-up/email", {
      body: { name: "A", email: emailA, password: passwordA },
    });
    check(duplicate.status >= 400 && ["USER_ALREADY_EXISTS", "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL"].includes(duplicate.payload.code),
      "Duplicate signup was not rejected with the expected code.");
    for (const [label, email] of [["Wrong password", emailA], ["Unknown email", `t07-test-missing-${suffix}@example.com`]]) {
      const result = await request(label, "/api/auth/sign-in/email", { body: { email, password: randomBytes(24).toString("base64url") } });
      check(result.status === 401 && result.payload.code === "INVALID_EMAIL_OR_PASSWORD",
        "Expected the same credential error for a wrong password and an unknown email.");
    }

    const jar = new Map();
    check((await request("Sign in A", "/api/auth/sign-in/email", {
      body: { email: emailA, password: passwordA }, jar,
    })).status === 200 && jar.size > 0, "Sign-in did not establish a session.");
    const session = await request("Session expiry", "/api/auth/get-session", { jar });
    const lifetime = Math.round((Date.parse(session.payload?.session?.expiresAt) - Date.now()) / 1_000);
    check(session.status === 200 && lifetime > 0, "Session did not report a future expiry.");
    console.log(`Session expires in about ${lifetime} seconds.`);

    const previous = new Map(jar);
    const signedIn = await request("Session A before logout", "/export", { jar: new Map(previous) });
    check(signedIn.status === 200, "Protected export failed before logout.");
    check(signedIn.payload.tables && Object.values(signedIn.payload.tables).every((rows) => rows.length === 0),
      "The new account's export was not empty.");
    const diary = await request("Signed-in home A", "/", { jar });
    check(diary.status === 200 && diary.payload.includes("로그아웃"), "The signed-in diary did not show logout.");
    check((await request("Sign out A", "/api/auth/sign-out", { body: {}, jar })).status === 200, "Sign-out failed.");
    const revoked = await request("Same session A after logout", "/export", { jar: new Map(previous) });
    check(revoked.status === 401 && revoked.payload.error === "unauthenticated", "The revoked session was not rejected.");
    const signedOut = await request("Home after logout", "/", { jar });
    check(signedOut.status === 200 && signedOut.payload.includes('type="password"'), "Logout did not return to login.");

    const google = await request("Google OAuth initiation", "/api/auth/sign-in/social", {
      body: { provider: "google", callbackURL: origin, disableRedirect: true },
    });
    let target = URL.parse(google.payload?.url);
    check(google.status === 200 && target?.protocol === "https:", "Google OAuth did not return an HTTPS URL.");
    if ([".neon.tech", ".neon.com", ".myneon.app"].some((suffix) => target.hostname.endsWith(suffix))) {
      const broker = await fetch(target, { redirect: "manual", signal: AbortSignal.timeout(30_000) });
      console.log(`Neon OAuth broker | GET [masked] -> ${broker.status} Location=[masked]`);
      target = URL.parse(broker.headers.get("location"), target);
    }
    check(target?.protocol === "https:" && target.hostname === "accounts.google.com",
      "Google OAuth did not reach the Google sign-in redirect.");
  } finally {
    await cleanup(sql);
  }
}

await run().catch(report);
