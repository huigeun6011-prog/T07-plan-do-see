import { deleteOwnerData } from "../../../db/account";
import { connectDatabase } from "../../../db/client";
import { ValidationError } from "../../../lib/validate";
import { getAuth } from "../../auth/server";
import { json, jsonBody, withOwner } from "../_lib/handler";

export function DELETE(request: Request): Promise<Response> {
  return withOwner(request, async (owner) => {
    const body = await jsonBody<{ confirm?: unknown }>(request, "confirm");
    if (body.confirm !== "delete my account" || Object.keys(body).length !== 1) {
      throw new ValidationError("confirm", 'Enter "delete my account" to confirm.');
    }

    const deleted = await deleteOwnerData(connectDatabase(), owner);
    try {
      // The SDK forwards upstream session cookie expiration to this response.
      const auth = await getAuth();
      const { data, error } = await auth.deleteUser();
      if (error || data?.success !== true || data.message !== "User deleted") {
        throw new Error("Neon Auth did not confirm account deletion.");
      }
    } catch (error) {
      console.error(error instanceof Error ? error.name : "UnknownError");
      return json({
        error: "account_delete_incomplete",
        message: "Your diary data is gone. Retry to delete your sign-in account.",
      }, { status: 500 });
    }
    return json({ ok: true, deleted });
  });
}
