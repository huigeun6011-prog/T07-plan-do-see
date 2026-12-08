"use client";

import { useEffect, useRef, useState } from "react";
import { DELETE_REQUEST_BODY, DELETE_WORD, canConfirmDelete, deleteResultMessage } from "../../lib/ui/account-delete";
import { apiRequest } from "../../lib/ui/api-client";
import { Spinner } from "../components/Spinner";
import "./auth.css";

export function DeleteAccountButton() {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  function close() {
    if (busy) return;
    setOpen(false);
    setTyped("");
    setError("");
    openerRef.current?.focus();
  }

  async function remove() {
    if (busy || !canConfirmDelete(typed)) return;
    setError("");
    setBusy(true);
    const message = deleteResultMessage(await apiRequest("/api/account", "DELETE", DELETE_REQUEST_BODY));
    if (message === null) {
      window.location.replace("/");
      return;
    }
    setError(message);
    setBusy(false);
  }

  return (
    <>
      <button ref={openerRef} type="button" className="pd-ib" aria-label="계정 삭제" title="계정 삭제" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 6h11M8 6V4.5h4V6m-6 0l.6 9.5h6.8L14 6M8.5 9v4m3-4v4" /></svg>
      </button>
      {open && (
        <div className="pd-modalbg" onClick={close}>
          <form
            className="pd-modal pd-delete"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pd-delete-title"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => { if (e.key === "Escape") close(); }}
            onSubmit={(e) => { e.preventDefault(); void remove(); }}
          >
            <p id="pd-delete-title">계정 삭제</p>
            <p className="pd-delete-note">계정과 모든 기록(캐릭터, 등록, 계획, 할 일, 실행 기록)이 삭제되며 되돌릴 수 없습니다.</p>
            <a className="pd-delete-link" href="/export">먼저 내 기록 내려받기</a>
            <label className="pd-delete-field">
              <span>확인하려면 “{DELETE_WORD}”를 입력하세요</span>
              <input ref={inputRef} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" disabled={busy} />
            </label>
            {error && <p className="pd-delete-error" role="alert">{error}</p>}
            <button type="button" onClick={close} disabled={busy}>취소</button>
            <button type="submit" className="pd-delete-confirm" disabled={busy || !canConfirmDelete(typed)}>
              {busy ? <Spinner /> : "삭제"}
            </button>
          </form>
        </div>
      )}
    </>
  );
}
