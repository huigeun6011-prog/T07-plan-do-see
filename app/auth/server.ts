import { asOwner, type OwnerId } from "../../db/owner";

export class AuthError extends Error {
  constructor() {
    super("Authentication required.");
    this.name = "AuthError";
  }
}

export async function requireOwner(): Promise<OwnerId> {
  const baseUrl = process.env.NEON_AUTH_BASE_URL;
  const secret = process.env.NEON_AUTH_COOKIE_SECRET;
  if (!baseUrl || !secret) throw new AuthError();

  const { createNeonAuth } = await import("@neon/auth/next/server");
  const auth = createNeonAuth({ baseUrl, cookies: { secret } });
  const { data: session } = await auth.getSession();
  if (!session?.user?.id) throw new AuthError();
  return asOwner(session.user.id);
}
