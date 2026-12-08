import { asOwner, type OwnerId } from "../../db/owner";

type NeonAuth = ReturnType<typeof import("@neon/auth/next/server").createNeonAuth>;
let auth: Promise<NeonAuth> | undefined;

export class AuthError extends Error {
  constructor() {
    super("Authentication required.");
    this.name = "AuthError";
  }
}

export class ForbiddenError extends Error {
  constructor() {
    super("Access denied.");
    this.name = "ForbiddenError";
  }
}

export function assertAllowedEmail(email: unknown): void {
  const normalized = typeof email === "string" ? email.trim().toLowerCase() : "";
  const allowed = process.env.ALLOWED_EMAILS?.split(",");
  if (!normalized || !allowed?.some((entry) => entry.trim().toLowerCase() === normalized)) {
    throw new ForbiddenError();
  }
}

export function forbiddenResponse(headers = new Headers()): Response {
  headers.set("Cache-Control", "no-store");
  return Response.json({ error: "forbidden" }, { status: 403, headers });
}

export async function getAuth() {
  if (auth) return auth;
  const baseUrl = process.env.NEON_AUTH_BASE_URL;
  const secret = process.env.NEON_AUTH_COOKIE_SECRET;
  if (!baseUrl || !secret) throw new AuthError();
  auth = import("@neon/auth/next/server").then(({ createNeonAuth }) =>
    createNeonAuth({ baseUrl, cookies: { secret }, logLevel: "silent" }),
  );
  return auth;
}

export async function requireOwner({ refreshSession = true } = {}): Promise<OwnerId> {
  const auth = await getAuth();
  // The SDK checks the string "true" before forwarding the query to Neon Auth.
  const query = { disableCookieCache: "true", disableRefresh: refreshSession ? undefined : "true" };
  const { data: session } = await auth.getSession({ query }).catch((error: unknown) => {
    // Neon Auth can still try to clear a stale cookie even with refresh disabled.
    if (error instanceof Error && error.message.startsWith(
      "Cookies can only be modified in a Server Action or Route Handler.",
    )) {
      throw new AuthError();
    }
    throw error;
  });
  if (!session?.user?.id) throw new AuthError();
  assertAllowedEmail(session.user.email);
  return asOwner(session.user.id);
}
