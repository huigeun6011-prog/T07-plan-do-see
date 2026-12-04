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
      <button type="button" className="pd-pill" disabled={busy} onClick={signOut}>{busy ? "처리 중…" : "로그아웃"}</button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
