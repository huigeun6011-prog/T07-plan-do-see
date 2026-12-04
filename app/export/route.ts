import { connectDatabase } from "../../db/client";
import { buildResponse, exportErrorResponse } from "../../db/export";
import { AuthError, ForbiddenError, forbiddenResponse, requireOwner } from "../auth/server";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  try {
    const owner = await requireOwner();
    return await buildResponse(connectDatabase(), owner, new Date());
  } catch (error) {
    if (error instanceof ForbiddenError) return forbiddenResponse();
    if (error instanceof AuthError) {
      return Response.json({ error: "unauthenticated" }, {
        status: 401, headers: { "Cache-Control": "no-store" },
      });
    }
    return exportErrorResponse();
  }
}
