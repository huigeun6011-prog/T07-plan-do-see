"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { authErrorMessage } from "../../lib/ui/auth-errors";
import { authClient } from "./client";
import "./auth.css";

export function LoginScreen({ googleCallback, googleError }: { googleCallback: boolean; googleError: boolean }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [busy, setBusy] = useState(googleCallback);
  const [error, setError] = useState(googleError ? authErrorMessage("google") : "");
  const callbackStarted = useRef(false);
  const signup = mode === "signup";

  useEffect(() => {
    if (!googleCallback || callbackStarted.current) return;
    callbackStarted.current = true;
    // The SDK exchanges the one-time OAuth verifier for a session cookie.
    void authClient.getSession().then(({ data, error }) => {
      if (data?.user || error?.status === 403) window.location.replace("/");
      else window.location.replace("/?error=google");
    }).catch(() => window.location.replace("/?error=google"));
  }, [googleCallback]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const email = String(fields.get("email")).trim();
    const password = String(fields.get("password"));
    setError("");
    setBusy(true);
    try {
      const { data, error } = signup
        ? await authClient.signUp.email({ email, password, name: email })
        : await authClient.signIn.email({ email, password });
      if (error) setError(authErrorMessage(mode, error.code));
      else if (data?.token) window.location.replace("/");
      else setError("이메일을 확인해 주세요.");
    } catch {
      setError(authErrorMessage(mode));
    } finally {
      setBusy(false);
    }
  }

  async function google() {
    setError("");
    setBusy(true);
    try {
      const { error } = await authClient.signIn.social({
        provider: "google",
        callbackURL: window.location.origin,
        errorCallbackURL: new URL("/?error=google", window.location.origin).href,
      });
      if (error) setError(authErrorMessage("google", error.code));
    } catch {
      setError(authErrorMessage("google"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="pd pd-auth" lang="ko">
      <section className="pd-card pd-auth-card" aria-labelledby="auth-title" aria-busy={busy}>
        <h1 id="auth-title">{signup ? "가입" : "로그인"}</h1>
        <form className="pd-auth-form" method="post" onSubmit={submit}>
          <label>이메일<input name="email" type="email" autoComplete="username" required disabled={busy} /></label>
          <label>
            비밀번호
            <input key={mode} name="password" type="password" autoComplete={signup ? "new-password" : "current-password"} minLength={signup ? 8 : undefined} required disabled={busy} />
          </label>
          <button type="submit" className="pd-auth-primary" disabled={busy}>{busy ? "처리 중…" : signup ? "가입" : "로그인"}</button>
        </form>
        <button type="button" disabled={busy} onClick={google}>Google로 로그인</button>
        <button type="button" disabled={busy} onClick={() => { setMode(signup ? "login" : "signup"); setError(""); }}>
          {signup ? "로그인" : "가입"}
        </button>
        {error && <p role="alert">{error}</p>}
      </section>
    </main>
  );
}
