// Pure rules for the account deletion panel (the server contract is in app/api/account/route.ts).
export const DELETE_WORD = "삭제";
export const DELETE_REQUEST_BODY = { confirm: "delete my account" } as const;
export const DELETE_FAILED_MESSAGE = "계정을 삭제하지 못했습니다. 다시 시도하세요.";

export function canConfirmDelete(typed: string): boolean {
  return typed.trim() === DELETE_WORD;
}

// Returns null when the account is gone (go to "/"), otherwise the message to show in the panel.
export function deleteResultMessage(result: { ok: boolean; message?: string }): string | null {
  if (result.ok) return null;
  return result.message || DELETE_FAILED_MESSAGE;
}
