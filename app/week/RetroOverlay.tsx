"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { bossImageUrl } from "../../lib/boss-icons";
import { difficultyKey } from "../../lib/ui/boss-cell";
import { applyChanges } from "../../lib/ui/apply-client";
import { apiRequest } from "../../lib/ui/api-client";
import { nextFocusIndex } from "../../lib/ui/leave";
import { koMessage } from "../../lib/ui/messages";
import {
  DRILL_VALUES, chipText, countUnfinished, faceLetters, filterGroups, groupCandidates, minutesTone, overlayChanges, overlayChoices, appliedCount, canRestore, exactText, pillTone, rowLine, isFaded, clampMinutes, timeChipDetails,
  type DrillValue, type OverlayChoice, type Tone, type RetroBell, type RetroOverlay,
} from "../../lib/ui/retro";
import { RETRO_OVERLAY_TEXT as T } from "../../lib/ui/retro-text";
import { Pizza } from "../components/BossCell";
import { CharacterFace } from "../components/CharacterFace";
import { Spinner } from "../components/Spinner";
import { Stepper } from "./EditView";
import { EDITOR_GAP, EDITOR_MARGIN, TAIL_INSET } from "../../lib/ui/editor-place";

const FOCUSABLE = "button:not(:disabled), input:not(:disabled)";

// The mission/boss tile of the home cell: difficulty-colored frame, boss icon or the first two letters. The name lives in title/aria-label only.
function Tile({ title, isBoss, icons, period, counter }: { title: string; isBoss: boolean; icons: ReadonlyMap<string, string>; period?: "w" | "m"; counter?: { done: number; target: number } }) {
  const url = isBoss ? bossImageUrl(icons, title) : null;
  const letters = faceLetters(title);
  const label = counter ? `${title} ${counter.done}/${counter.target}` : title;
  return (
    <span className="pd-ico" role="img" aria-label={label} title={label} data-n={letters.length > 1 ? 2 : 1} data-d={isBoss ? difficultyKey(title) ?? undefined : undefined} data-p={period}>
      {counter ? <Pizza letter={letters} target={counter.target} floor={Math.min(counter.done, counter.target)} units={0} /> : url ? <img src={url} alt="" width={50} height={50} /> : <span aria-hidden="true">{letters}</span>}
    </span>
  );
}

// The timer icon of the home cell with minutes beside it (blank when there is no number, so tiles keep their height).
function Clock({ minutes, tone }: { minutes: number | null; tone?: Tone }) {
  return (
    <span className="pd-tm" data-tone={tone || undefined} aria-hidden="true">
      {minutes === null ? null : <><svg viewBox="0 0 12 12"><circle cx="6" cy="7" r="4" /><path d="M6 7V4.8M4.5 1.2h3" /></svg>{minutes}{T.minutes}</>}
    </span>
  );
}

type CardProps = { name: string | null; color: string | null; jobKey: string | null; right: string; children: React.ReactNode };
// One card per character: a band tinted with its color (small face, name, a count at the right), the boss units below.
function Card({ name, color, jobKey, right, children }: CardProps) {
  return (
    <section className="pd-rgrp" style={color ? ({ "--cc": color } as CSSProperties) : undefined} aria-label={name ?? undefined}>
      <header className="pd-rband"><CharacterFace name={name ?? ""} jobKey={jobKey} /><b title={name ?? undefined}>{name}</b><span>{right}</span></header>
      {children}
    </section>
  );
}

type Place2 = { left: number; top?: number; bottom?: number; tailX: number; flip: boolean };
function Unit({ row, choice, icons, editing, onToggle, onEdit, onChange }: {
  row: RetroOverlay["decisionRows"][number]; choice: OverlayChoice; icons: ReadonlyMap<string, string>; editing: boolean;
  onToggle: () => void; onEdit: (open: boolean) => void; onChange: (minutes: number) => void;
}) {
  const edit = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const exact = row.exactMs;
  const tone = minutesTone(clampMinutes(choice.minutes) - choice.base);
  useEffect(() => { // the editor: focus the number, close on a click outside, give the focus back to the button
    if (!editing) return;
    box.current?.querySelector("input")?.focus();
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node) && !edit.current?.contains(e.target as Node)) onEdit(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); close(); } }; // wherever the focus is; the sheet's own Esc steps aside while an editor is open
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps
  // Placed like the edit tab's editor: centered under the changed tile (above it when there is no room), kept inside the sheet, tail on the tile.
  const [place, setPlace] = useState<Place2 | null>(null);
  const measure = () => {
    const el = box.current;
    const card = el?.offsetParent as HTMLElement | null;
    const tile = card?.querySelector<HTMLElement>(".pd-ucol[data-open='1'] .pd-ico");
    const sheet = el?.closest(".pd-rsheet");
    if (!el || !card || !tile || !sheet) return;
    const t = tile.getBoundingClientRect(), c = card.getBoundingClientRect(), s = sheet.getBoundingClientRect();
    const width = el.offsetWidth, h = el.offsetHeight;
    const cx = t.left + t.width / 2;
    const left = Math.max(s.left + EDITOR_MARGIN, Math.min(cx - width / 2, s.right - EDITOR_MARGIN - width));
    const flip = !(t.bottom + EDITOR_GAP + h <= window.innerHeight - EDITOR_MARGIN) && t.top - EDITOR_GAP - h >= EDITOR_MARGIN;
    const next: Place2 = { left: left - c.left, tailX: Math.max(TAIL_INSET, Math.min(cx - left, width - TAIL_INSET)), flip, ...(flip ? { bottom: c.bottom - t.top + EDITOR_GAP } : { top: t.bottom + EDITOR_GAP - c.top }) };
    setPlace((cur) => (cur && cur.left === next.left && cur.tailX === next.tailX && cur.flip === next.flip && cur.top === next.top && cur.bottom === next.bottom ? cur : next));
  };
  useLayoutEffect(() => { if (editing) measure(); else setPlace(null); }); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!editing) return;
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, { passive: true, capture: true });
    return () => { window.removeEventListener("resize", measure); window.removeEventListener("scroll", measure, true); };
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps
  const close = () => { onEdit(false); edit.current?.focus(); };
  return (
    <div className="pd-ucard" data-off={choice.on ? undefined : "1"}>
      <button type="button" className="pd-unitbtn" aria-pressed={choice.on} aria-label={`${row.title}, ${T.ariaBefore} ${choice.base}${T.minutes}, ${T.ariaAfter} ${choice.minutes}${T.minutes}`} onClick={onToggle} />
      {choice.on && <span className="pd-chk" aria-hidden="true">✓</span>}
      <span className="pd-ucol"><Clock minutes={choice.base} /><Tile title={row.title} isBoss icons={icons} /></span>
      <span className="pd-umid" aria-hidden="true"><svg className="pd-rarrow" viewBox="0 0 20 20"><path d="M3 10h13M11 5l5 5-5 5" /></svg></span>
      <span className="pd-ucol" data-open={editing ? "1" : undefined}>
        <button type="button" ref={edit} className="pd-unitedit pd-tm" data-tone={tone || undefined} aria-expanded={editing} aria-label={`${row.title} ${T.edit}`} onClick={() => onEdit(!editing)}>
          <svg viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="7" r="4" /><path d="M6 7V4.8M4.5 1.2h3" /></svg>{choice.minutes}{T.minutes}
        </button>
        <Tile title={row.title} isBoss icons={icons} />
        <span className="pd-pill2" data-tone={exact === null ? undefined : pillTone(exact, row.registeredMinutes)} aria-hidden={exact === null || undefined}>{exact === null ? "" : exactText(exact)}</span>
      </span>
      {editing && (
        <div className="pd-editor pd-upop" ref={box} role="group" aria-label={`${row.title} ${T.edit}`} data-flip={place?.flip ? "1" : undefined} style={place ? ({ left: place.left, top: place.top, bottom: place.bottom, "--tail": `${place.tailX}px` } as CSSProperties) : { visibility: "hidden" }} onKeyDown={(e) => {
          if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") { e.preventDefault(); close(); }
        }}>
          <span className="pd-tstep">
            <Stepper label="분" value={choice.minutes} min={1} max={10000} onChange={(n) => onChange(clampMinutes(n))} />
          </span>
          <button type="button" className="pd-restore" aria-label={T.restore} title={T.restore} disabled={!canRestore(choice)} onClick={() => { onChange(choice.recommended); box.current?.querySelector("input")?.focus(); }}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 5v4h4M4.4 8.7a6 6 0 1 1-.1 3.1" /></svg>
          </button>
        </div>
      )}
    </div>
  );
}

function Decision({ retro, icons, colors, locked, onBusy, onDecided }: { retro: RetroOverlay; icons: ReadonlyMap<string, string>; colors: ReadonlyMap<string, string>; locked: boolean; onBusy: (busy: boolean) => void; onDecided: (planId: string) => void }) {
  const jobs = useMemo(() => new Map(retro.groups.map((g) => [g.characterId, g.jobKey])), [retro]);
  const [choices, setChoices] = useState<Record<string, OverlayChoice>>(() => overlayChoices(retro.decisionRows));
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null); // the unit whose minutes are being edited
  const set = (id: string, patch: Partial<OverlayChoice>) => setChoices((c) => ({ ...c, [id]: { ...c[id], ...patch } }));

  // Double-click guard: the ref blocks a second call before the busy state has rendered.
  async function send(skip: boolean) {
    if (locked || sending.current) return;
    sending.current = true;
    setBusy(true);
    onBusy(true);
    setError(null);
    try {
      const planId = retro.plan.root_id;
      const r = await applyChanges([{ op: "retro.decide", planId, changes: skip ? [] : overlayChanges(choices, retro.decisionRows) }]);
      const first = r.ok ? r.data.results[0] : undefined;
      if (r.ok && first?.ok) { onDecided(planId); return; }
      setError(r.ok ? koMessage(undefined, first && !first.ok ? first.message : "") : koMessage(undefined, r.message));
    } finally {
      sending.current = false;
      setBusy(false);
      onBusy(false);
    }
  }

  return (
    <div className="pd-rdec" aria-busy={busy || undefined}>
      {retro.decisionRows.length > 0 && <h2 className="pd-rh">{T.decide}</h2>}
      {groupCandidates(retro.decisionRows).map((g) => (
        <Card key={g.characterId} name={g.characterName} color={colors.get(g.characterId) ?? g.characterColor} jobKey={jobs.get(g.characterId) ?? null}
          right={`${appliedCount(choices, g.rows.map((r) => r.entryId))}${T.changedCount}`}>
          <div className="pd-rbody pd-ugrid">
            {g.rows.map((r) => (
              <Unit key={r.entryId} row={r} choice={choices[r.entryId]} icons={icons} editing={editing === r.entryId}
                onToggle={() => set(r.entryId, { on: !choices[r.entryId].on })} onEdit={(open) => setEditing(open ? r.entryId : null)} onChange={(n) => set(r.entryId, { minutes: n })} />
            ))}
          </div>
        </Card>
      ))}
      {error && <p className="pd-err" role="alert">{error}</p>}
      <div className="pd-ract">
        <button type="button" className="pd-rbtn" disabled={busy} onClick={() => send(true)}>{T.skip}</button>
        {retro.decisionRows.length > 0 && (
          <button type="button" className="pd-primary pd-rbtn" disabled={busy} aria-label={busy ? T.applying : undefined} onClick={() => send(false)}>{busy ? <Spinner /> : T.apply}</button>
        )}
      </div>
    </div>
  );
}

// The weekly retro as a sheet over the home. One payload per week: the chips only filter it on the client.
export function RetroOverlayView({ icons, colors, locked, onClose, onLatest, onDecided }: { icons: Record<string, string>; colors: ReadonlyMap<string, string>; locked: boolean; onClose: () => void; onLatest: (bell: RetroBell | null) => void; onDecided: (planId: string) => void }) {
  const iconMap = useMemo(() => new Map(Object.entries(icons)), [icons]);
  const [retro, setRetro] = useState<RetroOverlay | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [drill, setDrill] = useState<DrillValue>("all");
  const cache = useRef(new Map<string, RetroOverlay>());
  const token = useRef(0);
  const sheet = useRef<HTMLDivElement>(null);

  async function show(id?: string) {
    const mine = ++token.current;
    const hit = id ? cache.current.get(id) : undefined;
    if (hit) { setRetro(hit); setState("ready"); setDrill("all"); return true; }
    setState("loading");
    try {
      const path = id === undefined ? "/api/retro/overlay" : `/api/retro/overlay?planId=${encodeURIComponent(id)}` as const;
      const r = await apiRequest<{ retro: RetroOverlay | null }>(path);
      if (mine !== token.current) return false;
      if (r.ok && id === undefined) {
        onLatest(r.retro ? { planId: r.retro.plan.root_id, undecided: !r.retro.decision } : null);
      }
      if (!r.ok || !r.retro) {
        const empty = r.ok || r.status === 404;
        setState(empty ? "ready" : "error");
        if (empty) setRetro(null);
        return false;
      }
      cache.current.set(r.retro.plan.root_id, r.retro);
      setRetro(r.retro);
      setState("ready");
      setDrill("all");
      return true;
    } catch {
      if (mine === token.current) setState("error");
      return false;
    }
  }
  useEffect(() => { void show(); return () => { token.current++; }; }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const prevId = retro?.neighbors.prev;
  const nextId = retro?.neighbors.next;
  const goTo = (id: string | null | undefined) => { if (id) void show(id); };

  const [deciding, setDeciding] = useState(false); // a decision is in flight: nothing in the sheet can be used or closed
  const frozen = locked || deciding;
  const close = () => { if (!frozen) onClose(); };
  // Esc closes, Tab stays inside the sheet.
  useEffect(() => {
    sheet.current?.focus();
    const key = (ev: KeyboardEvent) => {
      // an open minutes editor takes the Esc first
      if (ev.key === "Escape") { if (document.querySelector(".pd-upop")) return; ev.preventDefault(); ev.stopPropagation(); close(); }
      else if (ev.key === "Tab") {
        const els = [...(sheet.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
        ev.preventDefault();
        els[nextFocusIndex(els.indexOf(document.activeElement as HTMLElement), els.length, ev.shiftKey)]?.focus();
      }
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  });

  const groups = useMemo(() => (retro ? filterGroups(retro.groups, drill) : []), [retro, drill]);
  const unfinished = retro ? countUnfinished(retro.groups) : 0;
  const timingDetails = useMemo(() => retro ? timeChipDetails(retro.groups) : "", [retro]);

  return (
    <div className="pd-rov" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="pd-rsheet" ref={sheet} tabIndex={-1} role="dialog" aria-modal="true" aria-label={T.dialog} inert={frozen}>
        <header className="pd-rhd">
          <button type="button" className="pd-ib" aria-label={T.prevWeek} title={T.prevWeek} disabled={!prevId} onClick={() => goTo(prevId)}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12 5l-5 5 5 5" /></svg></button>
          <h1 className="pd-rtt">{retro?.plan.title ?? ""}</h1>
          <button type="button" className="pd-ib" aria-label={T.nextWeek} title={T.nextWeek} disabled={!nextId} onClick={() => goTo(nextId)}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8 5l5 5-5 5" /></svg></button>
          <button type="button" className="pd-ib" aria-label={T.close} title={T.close} onClick={close}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" /></svg></button>
        </header>
        {state === "loading" && <p className="pd-rmid" role="status"><Spinner /></p>}
        {state === "error" && <p className="pd-err pd-rmid" role="alert">{T.loadFailed}</p>}
        {state === "ready" && !retro && <p className="pd-dim pd-rmid">{T.empty}</p>}
        {state === "ready" && retro && (
          <div key={retro.plan.root_id}>
            {retro.canDecide && <Decision retro={retro} icons={iconMap} colors={colors} locked={locked} onBusy={setDeciding} onDecided={onDecided} />}
            <ul className="pd-rchips">
              {DRILL_VALUES.map((k) => {
                const value = chipText(retro.chips, k, unfinished);
                const details = k === "time" ? timingDetails : undefined;
                return (
                  <li key={k}>
                    <button type="button" className="pd-rchip" title={details} aria-label={details ? `${value} ${T.chips[k]}, ${details}` : undefined} aria-pressed={drill === k} onClick={() => setDrill(k)}>
                      <b>{value}</b>
                      <span>{T.chips[k]}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {groups.length === 0 ? <p className="pd-dim pd-rmid">{T.empty}</p> : groups.map((g) => (
              <Card key={g.characterId ?? "-"} name={g.characterName} color={(g.characterId && colors.get(g.characterId)) || g.characterColor} jobKey={g.jobKey} right={`${g.rows.length}${T.bossCount}`}>
                <div className="pd-rflow pd-rbody">
                  {g.rows.map((r) => {
                    const line = rowLine(r, drill);
                    const monthly = r.periodKind === "monthly";
                    return (
                      <div key={r.todoId} className="pd-rt2" data-faded={isFaded(r) ? "1" : undefined}>
                        <Clock minutes={r.actualMinutes} />
                        <Tile title={r.title} isBoss={r.isBoss} icons={iconMap} period={r.isBoss ? undefined : monthly ? "m" : "w"} counter={r.unitsTarget > 1 ? { done: r.unitsDone, target: r.unitsTarget } : undefined} />
                        <span className="pd-rtx" data-tone={line.tone || undefined}>{line.text}</span>
                      </div>
                    );
                  })}
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
