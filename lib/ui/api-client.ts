import type { RegistrationActionFailure, RegistrationActionResult } from "../../app/register/types";

const failed: RegistrationActionFailure = { ok: false, message: "요청을 처리하지 못했습니다. 다시 시도하세요." };

export async function apiRequest<T extends object>(
  path: `/api/${string}`,
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE" = "GET",
  body?: object,
  networkFailureMessage = failed.message,
): Promise<RegistrationActionResult<T> & { status?: number }> {
  try {
    const response = await fetch(path, method === "GET" ? undefined : {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
    if (response.status === 401) {
      return { ok: false, code: "unauthenticated", message: "로그인이 필요합니다." };
    }
    if (response.status === 415) return failed;
    if (response.status === 403) {
      const result = await response.json().catch(() => null);
      return result?.error === "forbidden"
        ? { ok: false, code: "unauthenticated", message: "로그인이 필요합니다." }
        : failed;
    }
    const result = await response.json();
    // A day-plan conflict returns the current stored plan for the screen to show.
    if ((response.ok || response.status === 409) && result?.ok === true) return result;
    if (!response.ok && typeof result?.message === "string") {
      const { field, message, errors, conflictingLines } = result;
      return { ok: false, status: response.status, field, message, errors, conflictingLines };
    }
    return failed;
  } catch {
    return { ok: false, message: networkFailureMessage };
  }
}
