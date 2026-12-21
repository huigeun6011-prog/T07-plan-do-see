"use client";
import { useState } from "react";
import { apiRequest } from "../../lib/ui/api-client";
import type { RegistrationData } from "../register/types";

// Hide or restore a mission right away (not through the draft): the server turns it into a state that no read sees (ADR 0019).
// Returns an error message, or null when it worked.
export async function setMissionHidden(rootId: string, hidden: boolean): Promise<string | null> {
  const result = await apiRequest<object>(`/api/entries/${encodeURIComponent(rootId)}/hidden`, "PUT", { hidden });
  return result.ok ? null : result.message;
}

// A small collapsed list of hidden missions with a restore button. Renders nothing when none are hidden.
export function HiddenMissions({ reg, onChanged }: { reg: RegistrationData; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const names = new Map(reg.characters.map((g) => [g.character.id, g.character.name]));
  if (!reg.hidden.length) return null;
  const restore = async (rootId: string) => {
    setBusy(rootId);
    setError(await setMissionHidden(rootId, false));
    setBusy(null);
    onChanged();
  };
  return (
    <details className="pd-hidden">
      <summary>숨긴 미션 {reg.hidden.length}</summary>
      <ul>
        {reg.hidden.map((e) => (
          <li key={e.root_id}>
            <span>{names.get(e.character_id ?? "") ?? ""} · {e.title}</span>
            <button type="button" className="pd-link2" disabled={busy !== null} onClick={() => void restore(e.root_id)}>복원</button>
          </li>
        ))}
      </ul>
      {error && <p className="pd-err" role="status">{error}</p>}
    </details>
  );
}
