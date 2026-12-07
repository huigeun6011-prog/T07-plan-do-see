import { NeonDbError } from "@neondatabase/serverless";
import { revalidatePath } from "next/cache";
import type { OwnerId } from "../../../db/owner";
import { ValidationError } from "../../../lib/validate";
import { AuthError, ForbiddenError, forbiddenResponse, requireOwner } from "../../auth/server";

export async function withOwner(
  request: Request, work: (owner: OwnerId) => Response | Promise<Response>,
): Promise<Response> {
  try {
    const owner = await requireOwner();
    if (request.method !== "GET" && request.method !== "HEAD") {
      if (request.headers.get("origin") !== new URL(request.url).origin) {
        return json({ error: "bad_origin" }, { status: 403 });
      }
      const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
      if (contentType !== "application/json") return json({ error: "unsupported_media_type" }, { status: 415 });
    }
    return await work(owner);
  } catch (error) {
    if (error instanceof AuthError) return json({ error: "unauthenticated" }, { status: 401 });
    if (error instanceof ForbiddenError) return forbiddenResponse();
    if (error instanceof ValidationError) {
      return json({ field: error.field, message: error.message }, { status: 400 });
    }
    const name = error instanceof Error ? error.name : "UnknownError";
    if (error instanceof NeonDbError && error.code && /^[A-Z0-9]{5}$/.test(error.code)) {
      console.error(name, error.code);
    } else {
      console.error(name);
    }
    return json({ error: "internal_error" }, { status: 500 });
  }
}

export async function jsonBody<T extends object>(request: Request, field = "body"): Promise<T> {
  const invalid = () => new ValidationError(field, "Send a JSON object.");
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw invalid();
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) throw invalid();
  return body as T;
}

export function json(body: object, { status = 200, revalidate }: { status?: number; revalidate?: string } = {}) {
  if (revalidate) revalidatePath(revalidate);
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export function notFound(field: string, message: string): Response {
  return json({ error: "not_found", field, message }, { status: 404 });
}
