"use client";

import { useState, type FormEvent } from "react";
import { authErrorMessage, passwordResetMessage, verificationErrorMessage } from "../../lib/ui/auth-errors";
import { CREDIT_TEXT } from "../../lib/ui/credit-text";
import { authClient } from "./client";
import "./auth.css";

const MIN_PASSWORD_LENGTH = 8;

export function LoginScreen() {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [verification, setVerification] = useState<{ email: string; password: string } | null>(null);
  const [notice, setNotice] = useState("");
  // null is the login/sign-up screen, "" is the first step, and an email is the second.
  const [resetEmail, setResetEmail] = useState<string | null>(null);
  const signup = mode === "signup";

  function showReset(email: string | null) {
    setResetEmail(email);
    setError("");
    setNotice("");
  }

  async function requestResetCode(email: string, isResend = false) {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await authClient.emailOtp.requestPasswordReset({ email });
    } catch {
      // Keep the reset request response independent of delivery and account status.
    } finally {
      setResetEmail(email);
      setNotice(passwordResetMessage(isResend ? "resent" : "sent"));
      setBusy(false);
    }
  }

  async function submitReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    if (!resetEmail) {
      await requestResetCode(String(fields.get("email")).trim());
      return;
    }
    const otp = String(fields.get("otp")).trim();
    const password = String(fields.get("password"));
    setError("");
    setNotice("");
    if (!/^[0-9]{6}$/.test(otp)) {
      setError("6자리 숫자를 입력해 주세요.");
      return;
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(passwordResetMessage("error", "PASSWORD_TOO_SHORT"));
      return;
    }
    setBusy(true);
    try {
      const { data, error } = await authClient.emailOtp.resetPassword({ email: resetEmail, otp, password });
      if (error || !data?.success) {
        setError(passwordResetMessage("error", error?.code, error?.status));
        return;
      }
      showReset(null);
      setNotice(passwordResetMessage("success"));
    } catch {
      setError(passwordResetMessage("error"));
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const email = String(fields.get("email")).trim();
    const password = String(fields.get("password"));
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const { data, error } = signup
        ? await authClient.signUp.email({ email, password, name: email })
        : await authClient.signIn.email({ email, password });
      if (!signup && error?.code === "EMAIL_NOT_VERIFIED") setVerification({ email, password });
      else if (error) setError(authErrorMessage(mode, error.code));
      else if (data?.token) window.location.replace("/");
      else if (signup && data?.user) setVerification({ email, password });
      else setError(authErrorMessage(mode));
    } catch {
      setError(authErrorMessage(mode));
    } finally {
      setBusy(false);
    }
  }

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!verification) return;
    const otp = String(new FormData(event.currentTarget).get("otp")).trim();
    setError("");
    setNotice("");
    if (!/^[0-9]{6}$/.test(otp)) {
      setError("6자리 숫자를 입력해 주세요.");
      return;
    }
    setBusy(true);
    const { email, password } = verification;
    try {
      const { data, error } = await authClient.emailOtp.verifyEmail({ email, otp });
      if (error || !data?.status) {
        setError(verificationErrorMessage("verify", error?.code, error?.status));
        return;
      }
      const signedIn = data.token || await authClient.signIn.email({ email, password })
        .then(({ data }) => data?.token, () => null);
      setVerification(null);
      setMode("login");
      if (signedIn) window.location.replace("/");
      else setNotice("이메일 인증을 완료했습니다. 로그인해 주세요.");
    } catch {
      setError(verificationErrorMessage("verify"));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    if (!verification) return;
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const { error } = await authClient.emailOtp.sendVerificationOtp({
        email: verification.email, type: "email-verification",
      });
      if (error) setError(verificationErrorMessage("resend", error.code, error.status));
      else setNotice("인증 코드를 다시 보냈습니다.");
    } catch {
      setError(verificationErrorMessage("resend"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="pd pd-auth" lang="ko">
      <section className="pd-card pd-auth-card" aria-labelledby="auth-title" aria-busy={busy}>
        <h1 id="auth-title">{resetEmail !== null ? "비밀번호 재설정" : verification ? "이메일 인증" : signup ? "가입" : "로그인"}</h1>
        {resetEmail !== null ? <>
          <form key={resetEmail ? "reset-code" : "reset-email"} className="pd-auth-form" method="post" onSubmit={submitReset}>
            {resetEmail ? <>
              <label>
                이메일로 받은 인증 코드
                <input name="otp" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required disabled={busy} />
              </label>
              <label>
                새 비밀번호
                <input name="password" type="password" autoComplete="new-password" minLength={MIN_PASSWORD_LENGTH} required disabled={busy} />
              </label>
            </> : <label>이메일<input name="email" type="email" autoComplete="username" required disabled={busy} /></label>}
            <button type="submit" className="pd-auth-primary" disabled={busy}>
              {busy ? "처리 중…" : resetEmail ? "비밀번호 변경" : "코드 보내기"}
            </button>
          </form>
          {resetEmail && <button type="button" disabled={busy} onClick={() => requestResetCode(resetEmail, true)}>코드 다시 보내기</button>}
          <button type="button" disabled={busy} onClick={() => showReset(null)}>로그인으로 돌아가기</button>
        </> : verification ? <>
          <form className="pd-auth-form" method="post" onSubmit={verify}>
            <label>
              이메일로 받은 인증 코드
              <input name="otp" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required disabled={busy} />
            </label>
            <button type="submit" className="pd-auth-primary" disabled={busy}>{busy ? "처리 중…" : "인증"}</button>
          </form>
          <button type="button" disabled={busy} onClick={resend}>코드 다시 보내기</button>
          <button type="button" disabled={busy} onClick={() => { setVerification(null); setMode("login"); setError(""); setNotice(""); }}>
            로그인으로 돌아가기
          </button>
        </> : <>
          <form className="pd-auth-form" method="post" onSubmit={submit}>
            <label>이메일<input name="email" type="email" autoComplete="username" required disabled={busy} /></label>
            <label>
              비밀번호
              <input key={mode} name="password" type="password" autoComplete={signup ? "new-password" : "current-password"} minLength={signup ? MIN_PASSWORD_LENGTH : undefined} required disabled={busy} />
            </label>
            <button type="submit" className="pd-auth-primary" disabled={busy}>{busy ? "처리 중…" : signup ? "가입" : "로그인"}</button>
          </form>
          <button type="button" disabled={busy} onClick={() => { setMode(signup ? "login" : "signup"); setError(""); setNotice(""); }}>
            {signup ? "로그인" : "가입"}
          </button>
          {!signup && <button type="button" className="pd-auth-link" disabled={busy} onClick={() => showReset("")}>비밀번호를 잊으셨나요?</button>}
        </>}
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
        <p className="pd-credit">{CREDIT_TEXT}</p>
      </section>
    </main>
  );
}
