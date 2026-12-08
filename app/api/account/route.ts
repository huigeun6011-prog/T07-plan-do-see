import { deleteOwnerData } from "../../../db/account";
import { connectDatabase } from "../../../db/client";
import { ValidationError } from "../../../lib/validate";
import { json, jsonBody, withOwner } from "../_lib/handler";

export function DELETE(request: Request): Promise<Response> {
  return withOwner(request, async (owner) => {
    const body = await jsonBody<{ confirm?: unknown }>(request, "confirm");
    if (body.confirm !== "delete my account" || Object.keys(body).length !== 1) {
      throw new ValidationError("confirm", 'Enter "delete my account" to confirm.');
    }

    const deleted = await deleteOwnerData(connectDatabase(), owner);
    const response = json({ ok: true, deleted });
    for (const cookie of ["__Secure-neon-auth.session_token", "__Secure-neon-auth.local.session_data"]) {
      response.headers.append("Set-Cookie", `${cookie}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax`);
    }
    return response;
  });
}
