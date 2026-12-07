import { apiRequest } from "./api-client";
import type { ApplyResult, Change } from "../changes";

type Outcome = { ok: true; data: ApplyResult } | { ok: false; message: string };

// A lost response is a failure for the whole call. The caller keeps the draft and refreshes.
export async function applyChanges(changes: Change[]): Promise<Outcome> {
  return apiRequest<{ data: ApplyResult }>(
    "/api/changes", "POST", { changes }, "서버에 연결하지 못했습니다. 새로고침한 뒤 다시 반영하세요.",
  );
}
