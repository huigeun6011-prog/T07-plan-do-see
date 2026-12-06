"use client";

import { useEffect, useId, useRef, useState } from "react";
import styles from "./capture-overlay.module.css";

export type CaptureOverlayOption = { id: string; title: string; character: string };
export type CaptureOverlayProps = {
  character?: string;
  bossTitle?: string;
  pendingText?: string;
  state: "idle" | "combat" | "reward" | "transition" | "review" | "unknown" | "off";
  manual: boolean;
  canStop: boolean;
  options: readonly CaptureOverlayOption[];
  selectedId?: string;
  onSelect: (id: string) => void;
  onAuto: () => void;
  onStop: () => void;
  onExpandedChange: (expanded: boolean) => void;
};

const stateText: Record<CaptureOverlayProps["state"], string> = {
  idle: "대기 중", combat: "전투 중", reward: "보상방", transition: "전환 중",
  review: "확인 필요", unknown: "미인식", off: "인식 꺼짐",
};

export function CaptureOverlay({ character, bossTitle, pendingText, state, manual, canStop, options, selectedId, onSelect, onAuto, onStop, onExpandedChange }: CaptureOverlayProps) {
  const [expanded, setExpanded] = useState(false);
  const [menuPosition, setMenuPosition] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchId = useId();
  const selected = options.find((option) => option.id === selectedId);
  const displayBoss = bossTitle || selected?.title || (state === "idle" || state === "off" ? "보스 대기" : "보스 선택");
  const filtered = options.filter((option) => `${option.title} ${option.character}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

  const setOpen = (next: boolean) => {
    if (next === expanded) return;
    const doc = rootRef.current?.ownerDocument;
    const view = doc?.defaultView;
    if (next && triggerRef.current && view) {
      const rect = triggerRef.current.getBoundingClientRect();
      const menuWidth = Math.min(204, Math.max(0, view.innerWidth - 16));
      setMenuPosition({ left: Math.max(8, Math.min(rect.left, view.innerWidth - menuWidth - 8)), top: rect.bottom + 6 });
    }
    setExpanded(next);
    setQuery("");
    onExpandedChange(next);
    if (!next) {
      const ownerView = rootRef.current?.ownerDocument.defaultView;
      const restoreFocus = () => triggerRef.current?.focus();
      if (ownerView?.requestAnimationFrame) ownerView.requestAnimationFrame(restoreFocus);
      else ownerView?.setTimeout(restoreFocus, 0);
    }
  };

  useEffect(() => {
    if (!expanded) return;
    const doc = rootRef.current?.ownerDocument;
    if (!doc) return;
    searchRef.current?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); setOpen(false); }
    };
    doc.addEventListener("pointerdown", onPointerDown);
    doc.addEventListener("keydown", onKeyDown);
    return () => {
      doc.removeEventListener("pointerdown", onPointerDown);
      doc.removeEventListener("keydown", onKeyDown);
    };
  }, [expanded]);

  const select = (id: string) => { onSelect(id); setOpen(false); };

  return <div className={styles.root} ref={rootRef}>
    <div className={styles.bar}>
      <span className={styles.character} title={character}>{character || "캐릭터"}</span>
      <button ref={triggerRef} className={`${styles.boss} ${state === "review" || state === "unknown" || state === "transition" ? styles.needsReview : ""}`} type="button" aria-expanded={expanded} aria-haspopup="listbox" onClick={() => setOpen(!expanded)}>
        <span className={styles.bossName}>{displayBoss}</span><span className={styles.chevron} aria-hidden="true">⌄</span>
        {manual && <span className={styles.lock} role="img" aria-label="직접 지정"><svg viewBox="0 0 12 14" aria-hidden="true"><rect x="2" y="6" width="8" height="7" rx="1.4"/><path d="M4 6V4a2 2 0 0 1 4 0v2"/></svg></span>}
      </button>
      <span className={`${styles.status} ${styles[`status_${state}`]}`}><i aria-hidden="true" />{stateText[state]}</span>
      {canStop && <button className={styles.stop} type="button" aria-label="화면 공유 중지" title="화면 공유 중지" onClick={onStop}><span aria-hidden="true" /></button>}
    </div>
    {expanded && <div className={styles.menu} style={{ left: menuPosition.left, top: menuPosition.top, maxHeight: Math.max(40, (rootRef.current?.ownerDocument.defaultView?.innerHeight ?? 300) - menuPosition.top - 8) }}>
      <label className={styles.menuLabel} htmlFor={searchId}>보스 직접 지정</label>
      <input ref={searchRef} id={searchId} className={styles.search} type="search" placeholder="보스 검색..." value={query} onChange={(event) => setQuery(event.target.value)} />
      {pendingText && <div className={styles.pendingText}>{pendingText}</div>}
      <div className={styles.list} role="listbox" aria-label="보스 선택">
        {filtered.map((option) => <button key={option.id} type="button" role="option" aria-selected={option.id === selectedId} className={`${styles.option} ${option.id === selectedId ? styles.selected : ""}`} onClick={() => select(option.id)}>
          <span>{option.title}<small className={styles.optionCharacter} aria-label={`캐릭터 ${option.character}`}>{option.character}</small></span>
          {option.id === selectedId && !manual && <span className={styles.selectedMark}>✓ 자동 인식</span>}
          {option.id === selectedId && manual && <span className={styles.selectedMark} role="img" aria-label="직접 지정"><svg viewBox="0 0 12 14" aria-hidden="true"><rect x="2" y="6" width="8" height="7" rx="1.4"/><path d="M4 6V4a2 2 0 0 1 4 0v2"/></svg></span>}
        </button>)}
        {!filtered.length && <div className={styles.empty}>검색 결과가 없어요</div>}
      </div>
      <button className={styles.auto} type="button" onClick={() => { onAuto(); setOpen(false); }}><span aria-hidden="true">↶</span> 자동 인식으로 전환</button>
    </div>}
  </div>;
}
