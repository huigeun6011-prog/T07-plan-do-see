"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { CREDIT_TEXT } from "../../lib/ui/credit-text";
import { RETRO_OVERLAY_TEXT } from "../../lib/ui/retro-text";
import { isPlainClick, type Mode } from "../../lib/ui/mode";
import { THEME_KEY, THEME_SCRIPT, otherTheme, resolveTheme, type Theme } from "../../lib/ui/theme";

export function Shell({ children, wide, notice, mode = "view", onMode, retro, accountControl }: { children: ReactNode; wide?: boolean; notice?: string; mode?: Mode; onMode?: (m: Mode) => void; retro?: { dot: boolean; onOpen: () => void }; accountControl?: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [theme, setTheme] = useState<Theme | null>(null);

  // The inline script sets data-theme before paint, but not after a client-side navigation: resolve it here then.
  useEffect(() => {
    const el = root.current!;
    let t = el.dataset.theme as Theme;
    if (t !== "light" && t !== "dark") {
      let stored: string | null = null;
      let dark: boolean | null = null;
      try {
        stored = localStorage.getItem(THEME_KEY);
      } catch {}
      try {
        dark = matchMedia("(prefers-color-scheme: dark)").matches;
      } catch {}
      t = resolveTheme(stored, dark);
      el.dataset.theme = t;
    }
    setTheme(t);
  }, []);

  function toggleTheme() {
    const next = otherTheme(theme ?? "dark");
    root.current!.dataset.theme = next;
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {}
    setTheme(next);
  }

  // With `onMode` the switch changes the mode on the client; without it (other pages) it is a plain link.
  const pick = (m: Mode) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (!onMode || !isPlainClick(e)) return;
    e.preventDefault();
    onMode(m);
  };

  return (
    <div ref={root} className="pd" lang="ko" data-wide={wide ? "true" : undefined} suppressHydrationWarning>
      <script>{THEME_SCRIPT}</script>
      {notice && <p className="pd-notice">{notice}</p>}
      <header className="pd-bar">
        {retro && (
          <button type="button" className="pd-ib pd-retrobtn" aria-haspopup="dialog" aria-label={retro.dot ? RETRO_OVERLAY_TEXT.buttonUndecided : RETRO_OVERLAY_TEXT.button} title={RETRO_OVERLAY_TEXT.button} onClick={retro.onOpen}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4" y="3" width="12" height="14" rx="2" /><path d="M7 13v-2m3 2V7m3 6V9" /></svg>
            {retro.dot && <span className="pd-retrodot" aria-hidden="true" />}
          </button>
        )}
        <div className="pd-modesw" role="group" aria-label="모드">
          <Link href="/" onClick={pick("view")} className="pd-mi" aria-current={mode === "view" ? "true" : undefined} aria-label="보기" title="보기">
            <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3.5" y="3.5" width="13" height="13" rx="3" /><path d="M7 10l2.2 2.2L13.5 8" /></svg>
          </Link>
          <Link href="/?edit=1" onClick={pick("edit")} className="pd-mi" aria-current={mode === "edit" ? "true" : undefined} aria-label="수정" title="수정">
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M13.5 3.5l3 3L7 16H4v-3z" /><path d="M12 5l3 3" /></svg>
          </Link>
        </div>

        <button type="button" className="pd-pill" aria-pressed={theme === "dark"} aria-label="다크 모드" onClick={toggleTheme}>
          <span className="pd-moon" aria-hidden="true">☾</span>
          <span className="pd-sun" aria-hidden="true">☀</span>
        </button>
        {accountControl}
      </header>
      <div className="pd-stack">{children}</div>
      <p className="pd-credit">{CREDIT_TEXT}</p>
    </div>
  );
}

export function Section({ no, title, children }: { no: string; title: string; children: ReactNode }) {
  return (
    <section className="pd-card" aria-label={title}>
      <h2 className="pd-h">
        <span className="pd-no">{no}</span> {title}
      </h2>
      {children}
    </section>
  );
}
