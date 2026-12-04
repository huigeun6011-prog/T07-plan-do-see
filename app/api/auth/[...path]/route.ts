import { assertAllowedEmail, AuthError, ForbiddenError, forbiddenResponse, getAuth } from "../../../auth/server";

type Handlers = ReturnType<Awaited<ReturnType<typeof getAuth>>["handler"]>;
let handlers: Handlers | undefined;

const resetCodeRequestPaths = new Set(["email-otp/request-password-reset", "forget-password/email-otp"]);
const resetLinkRequestPath = "request-password-reset";
const resetPasswordPath = "email-otp/reset-password";
const emailGatedPaths = new Set([
  "sign-up/email", "sign-in/email-otp", "email-otp/send-verification-otp", "email-otp/verify-email",
  ...resetCodeRequestPaths, resetLinkRequestPath, resetPasswordPath,
]);

function handle(method: keyof Handlers): Handlers["GET"] {
  return async (request, context) => {
    let resetRequestResponse: Response | undefined;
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
        if (resetCodeRequestPaths.has(endpoint)
          || (endpoint === "email-otp/send-verification-otp" && body.type === "forget-password")) {
          resetRequestResponse = neutralResetResponse({ success: true });
        } else if (endpoint === resetLinkRequestPath) {
          resetRequestResponse = neutralResetResponse({
            status: true, message: "If this email exists in our system, check your email for the reset link",
          });
        }
        try {
          assertAllowedEmail(body.email);
        } catch (error) {
          if (endpoint !== resetPasswordPath || !(error instanceof ForbiddenError)) throw error;
          return Response.json({ code: "INVALID_OTP", message: "Invalid OTP" }, {
            status: 400, headers: { "Cache-Control": "no-store" },
          });
        }
      }
      const auth = await getAuth();
      handlers ??= auth.handler();
      if (readsSession) {
        const url = new URL(request.url);
        url.searchParams.set("disableCookieCache", "true");
        request = new Request(url, request);
      }
      const response = await handlers[method](request, context);
      if (resetRequestResponse) return resetRequestResponse;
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
      if (resetRequestResponse) return resetRequestResponse;
      if (error instanceof ForbiddenError) return forbiddenResponse();
      if (!(error instanceof AuthError)) throw error;
      return Response.json({ error: "auth_unavailable" }, {
        status: 503, headers: { "Cache-Control": "no-store" },
      });
    }
  };
}

function neutralResetResponse(body: { success: true } | { status: true; message: string }) {
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}

export const GET = handle("GET");
export const POST = handle("POST");
export const PUT = handle("PUT");
export const PATCH = handle("PATCH");
export const DELETE = handle("DELETE");
