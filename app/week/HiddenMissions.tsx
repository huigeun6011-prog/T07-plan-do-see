"use client";
import { apiRequest } from "../../lib/ui/api-client";

// Hide or restore a mission right away (not through the draft): the server turns it into a state that no read sees (ADR 0019).
// Returns an error message, or null when it worked.
export async function setMissionHidden(rootId: string, hidden: boolean): Promise<string | null> {
  const result = await apiRequest<object>(`/api/entries/${encodeURIComponent(rootId)}/hidden`, "PUT", { hidden });
  return result.ok ? null : result.message;
}
