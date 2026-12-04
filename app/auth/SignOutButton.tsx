"use client";

import { useState } from "react";
import { authErrorMessage } from "../../lib/ui/auth-errors";
import { authClient } from "./client";
import "./auth.css";

export function SignOutButton() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function signOut() {
    setError("");
    setBusy(true);
    try {
      const { error } = await authClient.signOut();
      if (error) setError(authErrorMessage("logout", error.code));
      else window.location.replace("/");
    } catch {
      setError(authErrorMessage("logout"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="pd-signout">
      <button type="button" className="pd-ib" aria-label="로그아웃" title="로그아웃" disabled={busy} onClick={signOut}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8 3.5H5.5a1.5 1.5 0 0 0-1.5 1.5v10a1.5 1.5 0 0 0 1.5 1.5H8" /><path d="M8.5 10h8m-3-3l3 3-3 3" /></svg>
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
