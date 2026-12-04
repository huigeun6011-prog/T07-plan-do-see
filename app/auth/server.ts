import { asOwner, type OwnerId } from "../../db/owner";

type NeonAuth = ReturnType<typeof import("@neon/auth/next/server").createNeonAuth>;
let auth: Promise<NeonAuth> | undefined;

export class AuthError extends Error {
  constructor() {
    super("Authentication required.");
    this.name = "AuthError";
  }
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

export async function requireOwner(): Promise<OwnerId> {
  // The SDK checks the string "true" before forwarding the query to Neon Auth.
  const { data: session } = await (await getAuth()).getSession({ query: { disableCookieCache: "true" } });
  if (!session?.user?.id) throw new AuthError();
  return asOwner(session.user.id);
}
