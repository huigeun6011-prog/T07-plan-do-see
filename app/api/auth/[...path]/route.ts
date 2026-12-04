import { assertAllowedEmail, AuthError, ForbiddenError, forbiddenResponse, getAuth } from "../../../auth/server";

type Handlers = ReturnType<Awaited<ReturnType<typeof getAuth>>["handler"]>;
let handlers: Handlers | undefined;

const emailGatedPaths = new Set([
  "sign-up/email", "sign-in/email-otp", "email-otp/send-verification-otp", "email-otp/verify-email",
]);

function handle(method: keyof Handlers): Handlers["GET"] {
  return async (request, context) => {
    try {
      const { path } = await context.params;
      if (path.some((segment) => !/^[\w-]+$/.test(segment))) {
        return Response.json({ error: "invalid_request" }, {
          status: 400, headers: { "Cache-Control": "no-store" },
        });
      }
      const endpoint = path.join("/");
      const readsSession = endpoint === "get-session";
      if (method === "POST" && emailGatedPaths.has(endpoint)) {
        const body = await request.clone().json().catch(() => null);
        if (typeof body?.email !== "string") {
          return Response.json({ error: "invalid_request" }, {
            status: 400, headers: { "Cache-Control": "no-store" },
          });
        }
        assertAllowedEmail(body.email);
      }
      const auth = await getAuth();
      handlers ??= auth.handler();
      if (readsSession) {
        const url = new URL(request.url);
        url.searchParams.set("disableCookieCache", "true");
        request = new Request(url, request);
      }
      const response = await handlers[method](request, context);
      if (readsSession && response.ok) {
        const session = await response.clone().json();
        if (session?.user?.id) {
          try {
            assertAllowedEmail(session.user.email);
          } catch (error) {
            if (!(error instanceof ForbiddenError)) throw error;
            // OAuth may establish the session on this response. Keep sign-out available.
            const headers = new Headers();
            for (const cookie of response.headers.getSetCookie()) headers.append("Set-Cookie", cookie);
            return forbiddenResponse(headers);
          }
        }
      }
      return response;
    } catch (error) {
      if (error instanceof ForbiddenError) return forbiddenResponse();
      if (!(error instanceof AuthError)) throw error;
      return Response.json({ error: "auth_unavailable" }, {
        status: 503, headers: { "Cache-Control": "no-store" },
      });
    }
  };
}

export const GET = handle("GET");
export const POST = handle("POST");
export const PUT = handle("PUT");
export const PATCH = handle("PATCH");
export const DELETE = handle("DELETE");
