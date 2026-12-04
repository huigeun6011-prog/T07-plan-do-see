import { AuthError, getAuth } from "../../../auth/server";

type Handlers = ReturnType<Awaited<ReturnType<typeof getAuth>>["handler"]>;
let handlers: Handlers | undefined;

function handle(method: keyof Handlers): Handlers["GET"] {
  return async (request, context) => {
    try {
      const auth = await getAuth();
      handlers ??= auth.handler();
      const { path } = await context.params;
      if (method === "GET" && path.length === 1 && path[0] === "get-session") {
        const url = new URL(request.url);
        url.searchParams.set("disableCookieCache", "true");
        request = new Request(url, request);
      }
      return handlers[method](request, context);
    } catch (error) {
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
