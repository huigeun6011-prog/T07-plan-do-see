"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { DEFAULT_BOSS_MINUTES } from "../../lib/limits";
import { catalogTitle, findCatalogRow, groupCatalog, rewardFor, type CatalogRow } from "../../lib/catalog";
import type { EntryFields } from "../../lib/changes";
import { CHARACTER_COLORS } from "../../lib/character-colors";
import { bossImageUrl } from "../../lib/boss-icons";
import { cellLetters, difficultyKey } from "../../lib/ui/boss-cell";
import { CHARACTER_COLOR_NAMES } from "../../lib/ui/character-color-names";
import { deleteEntry, editEntry, moveInList, type Baseline, type Draft } from "../../lib/ui/draft";
import { fillGroupSlots, moveWithinGroup, newCharProblem, entriesOf, entryOrder, liveFields, ownerProblem, ownersOf, type EEntry, type EOwner } from "../../lib/ui/edit-model";
import { canPickBoss, entryFields, hasPickableBoss, sameBossRows, swapFields, weeklyBossCount, type PickCtx } from "../../lib/ui/week-draft";
import { allCharacterColors } from "../../lib/ui/summary-chart";
import { formatMesoOk } from "../../lib/ui/meso";
import { EDITOR_GAP, EDITOR_WIDTH, placeEditor, type Place } from "../../lib/ui/editor-place";
import { DOPING_LEVELS, dopingLevel, dopingStored, dopingTag } from "../../lib/doping";
import { noticeText, planSchedulerImport, type ImportNotice } from "../../lib/ui/scheduler-import";
import { recognizeScheduler } from "../../lib/recognition/scheduler";
import type { RegistrationData } from "../register/types";
import { BossCell } from "../components/BossCell";
import { CharacterFace, useJobs } from "../components/CharacterFace";
import { jobInputValue, jobLabel, suggestJobs } from "../../lib/ui/jobs";
import { Spinner } from "../components/Spinner";
import { SortableRow, SortableTile } from "./SortableRow";
import { setMissionHidden } from "./HiddenMissions";


const IMPORT_NOTICE_MS = 5000;

type SetDraft = (f: (d: Draft) => Draft) => void;
const tempId = () => `tmp-${Math.random().toString(36).slice(2, 9)}`;

const PATHS = {
  up: "M5 12l5-5 5 5", down: "M5 8l5 5 5-5", left: "M12 5l-5 5 5 5", right: "M8 5l5 5-5 5", plus: "M10 4v12M4 10h12",
  trash: "M4 6h12M8 6V4h4v2M6 6l1 10h6l1-10", swap: "M4 7h11l-3-3M16 13H5l3 3", undo: "M7 5L4 8l3 3M4 8h8a4 4 0 010 8H9", close: "M5 5l10 10M15 5L5 15",
  image: "M3.5 4.5h13v11h-13zM3.5 13l4-4 3 3 2-2 4 4M13 7.2h.01",
  eyeopen: "M2.5 10s3-5 7.5-5 7.5 5 7.5 5-3 5-7.5 5-7.5-5-7.5-5zM7.7 10a2.3 2.3 0 1 0 4.6 0 2.3 2.3 0 1 0-4.6 0",
  eyeslash: "M2.5 10s3-5 7.5-5 7.5 5 7.5 5-3 5-7.5 5-7.5-5-7.5-5zM4 4l12 12M7.7 10a2.3 2.3 0 1 0 4.6 0 2.3 2.3 0 1 0-4.6 0",
} as const;
function Ib({ icon, label, onClick, disabled, danger }: { icon: keyof typeof PATHS; label: string; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <button type="button" className="pd-ib" data-danger={danger ? "1" : undefined} aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d={PATHS[icon]} /></svg>
    </button>
  );
}

export function Stepper({ label, value, min, max, onChange, disabled }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void; disabled?: boolean }) {
  return (
    <span className="pd-stepper" role="group" aria-label={label}>
      <button type="button" aria-label={`${label} 줄이기`} disabled={disabled || value <= min} onClick={() => onChange(value - 1)}>−</button>
      <input aria-label={label} inputMode="numeric" disabled={disabled} value={value} onChange={(e) => { const n = Number(e.target.value.replace(/\D/g, "")); onChange(Math.min(max, Math.max(min, n || min))); }} />
      <button type="button" aria-label={`${label} 늘리기`} disabled={disabled || value >= max} onClick={() => onChange(value + 1)}>+</button>
    </span>
  );
}

type Placed = Place & { top?: number; bottom?: number };
type EditorProps = Omit<Parameters<typeof Editor>[0], "place" | "panelRef">;

// The editor floats below the selected cell's row (above it when there is no room), overlaying the page: the card never grows.
function FloatingEditor(p: EditorProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Placed | null>(null);
  const measure = () => {
    const el = panelRef.current;
    const root = el?.offsetParent as HTMLElement | null;
    const cellEl = root?.querySelector<HTMLElement>('.pd-wtile[data-open="1"]');
    if (!el || !root || !cellEl) return;
    const c = cellEl.getBoundingClientRect(), r = c, o = root.getBoundingClientRect();
    const q = placeEditor({ cell: c, panelH: el.offsetHeight, vw: document.documentElement.clientWidth, vh: window.innerHeight });
    const next: Placed = { ...q, left: q.left - o.left, ...(q.flip ? { bottom: o.bottom - r.top + EDITOR_GAP } : { top: r.bottom + EDITOR_GAP - o.top }) };
    setPlace((cur) => (cur && cur.left === next.left && cur.width === next.width && cur.flip === next.flip && cur.tailX === next.tailX && cur.top === next.top && cur.bottom === next.bottom ? cur : next));
  };
  useLayoutEffect(measure);
  useEffect(() => {
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, { passive: true });
    return () => { window.removeEventListener("resize", measure); window.removeEventListener("scroll", measure); };
  }, []);
  return <Editor {...p} place={place} panelRef={panelRef} />;
}

function Editor({ e, hid, max, price, imageUrl, move, onChange, onToggleDelete, onHide, onSwap, onClose, place, panelRef, levels, onLevel }: {
  e: EEntry; hid: boolean; max: number | null; price: number | null; imageUrl: string | null; move: [() => void, () => void, boolean, boolean];
  onChange: (p: Partial<EntryFields>) => void; onToggleDelete: () => void; onHide: () => void; onSwap: () => void; onClose: () => void;
  levels: CatalogRow[]; onLevel: (r: CatalogRow) => void; // other difficulties of the same boss (boss entries only)
  place: Placed | null; panelRef: React.RefObject<HTMLDivElement | null>;
}) {
  const f = e.fields;
  const isBoss = f.kind === "boss";
  const timer = f.minutes !== null;
  const lastMin = useRef(10); // restored when the clock is switched back on
  if (f.minutes !== null) lastMin.current = f.minutes;
  const letter = cellLetters(f.title);
  // A hidden mission's editor is inert except the eye (restore); closing by scrim or Esc still works.
  useLayoutEffect(() => {
    panelRef.current?.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, button").forEach((c) => {
      if (hid && !c.closest("[data-keep]") && !c.disabled) { c.disabled = true; c.dataset.inert = "1"; }
      else if (!hid && c.dataset.inert) { c.disabled = false; delete c.dataset.inert; } // only what this effect disabled
    });
  });
  const style = place ? ({ width: place.width, left: place.left, top: place.top, bottom: place.bottom, "--tail": `${place.tailX}px` } as CSSProperties) : ({ width: EDITOR_WIDTH, visibility: "hidden" } as CSSProperties);
  return (
    <div className="pd-editor" data-hid={hid ? "1" : undefined} ref={panelRef} role="group" aria-label={`${f.title} 수정`} data-flip={place?.flip ? "1" : undefined} style={style}>
      <div className="pd-ehead">
        {isBoss ? (
          <button type="button" className="pd-swapimg" aria-label="다른 보스나 난이도로 바꾸기" title="다른 보스나 난이도로 바꾸기" onClick={onSwap}>
            <span className="pd-ico" data-n={letter.length > 1 ? 2 : 1} data-d={difficultyKey(f.title) ?? undefined}>{imageUrl ? <img src={imageUrl} alt="" width={50} height={50} /> : <span aria-hidden="true">{letter}</span>}</span>
            <span className="pd-swapbadge" aria-hidden="true"><svg viewBox="0 0 20 20"><path d={PATHS.swap} /></svg></span>
          </button>
        ) : (
          <span className="pd-swapimg"><span className="pd-ico" data-n={letter.length > 1 ? 2 : 1} data-p={f.cycle === "monthly" ? "m" : "w"} aria-hidden="true">{letter}</span></span>
        )}
        {isBoss ? <span className="pd-bossname" title={f.title}>{f.title}</span> : <input aria-label="이름" placeholder="이름" value={f.title} maxLength={100} onChange={(ev) => onChange({ title: ev.target.value })} aria-invalid={!f.title.trim()} />}
      </div>
      {isBoss && levels.length > 1 && (
        <><span className="pd-lbl">난이도</span>
        <span className="pd-seg3 pd-neutral pd-levels" role="group" aria-label="난이도">
          {levels.map((r) => <button type="button" key={r.difficulty} aria-pressed={catalogTitle(r) === f.title} onClick={() => onLevel(r)}>{r.difficulty}</button>)}
        </span></>
      )}
      {isBoss && <><span className="pd-lbl">파티</span><Stepper label="파티" value={f.partySize} min={1} max={max ?? 99} onChange={(n) => onChange({ partySize: n, ...(price !== null ? { rewardMeso: rewardFor(price, n) } : {}) })} /></>}
      <span className="pd-lbl">시간</span>
      <span className="pd-timerow">
        <span className="pd-tstep" data-off={timer ? undefined : "1"}>
          <Stepper label="분" value={f.minutes ?? lastMin.current} min={1} max={10000} disabled={!timer} onChange={(n) => onChange({ minutes: n })} />
          <span className="pd-unit">분</span>
        </span>
        <button type="button" className="pd-clock" aria-pressed={timer} aria-label="시간 재기" title="시간 재기" onClick={() => onChange({ minutes: timer ? null : lastMin.current })}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="11" r="6.5" /><path d="M10 11V7.5M7.5 2.5h5" /></svg>
        </button>
      </span>
      <span className="pd-lbl">도핑</span>
      <span className="pd-seg3 pd-neutral" role="group" aria-label="도핑">
        {DOPING_LEVELS.map((l) => <button type="button" key={l} aria-pressed={dopingLevel(f.doping) === l} onClick={() => onChange({ doping: dopingStored(l) })}>{l}</button>)}
      </span>
      {!isBoss && (
        <>
          <span className="pd-lbl">주기</span>
          <span className="pd-seg3" role="group" aria-label="주기">
            {(["weekly", "monthly"] as const).map((c) => <button type="button" key={c} data-c={c} aria-pressed={f.cycle === c} onClick={() => onChange({ cycle: c })}>{c === "weekly" ? "주간" : "월간"}</button>)}
          </span>
          <span className="pd-lbl">횟수</span><Stepper label="횟수" value={f.targetCount} min={1} max={1000} onChange={(n) => onChange({ targetCount: n })} />
        </>
      )}
      <label className="pd-lbl" htmlFor="pd-e-memo">메모</label><input id="pd-e-memo" value={f.memo} maxLength={500} onChange={(ev) => onChange({ memo: ev.target.value })} />
      <span className="pd-editacts">
        <Ib icon="left" label="왼쪽으로" onClick={move[0]} disabled={move[2]} />
        <Ib icon="right" label="오른쪽으로" onClick={move[1]} disabled={move[3]} />
        <Ib icon={e.deleted ? "undo" : "trash"} label={e.deleted ? "삭제 취소" : "삭제"} danger={!e.deleted} onClick={onToggleDelete} />
        {!isBoss && !e.isNew && !e.deleted && <span data-keep="1" className="pd-keep"><Ib icon={hid ? "eyeslash" : "eyeopen"} label={hid ? "숨김 해제" : "숨기기"} onClick={onHide} /></span>}
        <span data-keep="1" className="pd-keep"><button type="button" className="pd-okbtn" onClick={onClose}>확인</button></span>
      </span>
    </div>
  );
}

// Boss picker: the boss images, then each difficulty as the framed image with its crystal price.
function Picker({ catalog, icons, ctx, onPick }: { catalog: CatalogRow[]; icons: Map<string, string>; ctx: PickCtx; onPick: (r: CatalogRow) => void }) {
  const groups = useMemo(() => groupCatalog(catalog), [catalog]);
  const [boss, setBoss] = useState<string | null>(null);
  const picked = groups.find((g) => g.boss === boss);
  const ok = (r: CatalogRow) => canPickBoss(r, ctx);
  return (
    <div className="pd-picker" role="group" aria-label="보스 고르기">
      <div className="pd-wrow" data-sel={boss ? "1" : undefined}>
        {groups.map((g) => {
          const url = bossImageUrl(icons, g.boss);
          const off = !g.rows.some(ok);
          return (
            <div className="pd-wtile" key={g.boss}>
              <button type="button" className="pd-pickboss" aria-pressed={boss === g.boss} aria-label={g.boss} title={g.boss} disabled={off} aria-disabled={off} onClick={() => setBoss(boss === g.boss ? null : g.boss)}>
                {url ? <img src={url} alt="" width={50} height={50} /> : <span aria-hidden="true">{g.boss[0]}</span>}
              </button>
            </div>
          );
        })}
      </div>
      {picked && (
        <div className="pd-wrow">
          {picked.rows.map((r) => {
            const title = catalogTitle(r);
            const url = bossImageUrl(icons, r.boss);
            const off = !ok(r);
            return (
              <div className="pd-wtile" key={title}>
              <button type="button" className="pd-cell" aria-label={title} title={title} disabled={off} aria-disabled={off} onClick={() => onPick(r)}>
                <span className="pd-ico" data-d={difficultyKey(title) ?? undefined}>{url ? <img src={url} alt="" width={50} height={50} /> : <span aria-hidden="true">{r.boss[0]}</span>}</span>
                <span className="pd-info" aria-hidden="true"><span className="pd-pr"><img src={`/maple/item-icons/crystal_4001928_weekly.png`} alt="" />{formatMesoOk(r.price)}</span></span>
              </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function NamePop({ o, onName, onColor, onClose }: { o: EOwner; onName: (n: string) => void; onColor: (c: string) => void; onClose: () => void }) {
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) onClose(); }; // the name field closes its own suggestions first
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [onClose]);
  // keep the popover inside the viewport (12 px margin): shift it sideways after layout
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.left = "0px";
    const r = el.getBoundingClientRect();
    const m = 12;
    const shift = r.right > window.innerWidth - m ? window.innerWidth - m - r.right : 0;
    el.style.left = `${Math.max(shift, m - r.left)}px`;
  }, []);
  return (
    <span className="pd-npop" ref={box} role="group" aria-label="이름과 대표 색">
      <NameCombo value={o.name} onChange={onName} />
      <span className="pd-swatches">
        {CHARACTER_COLORS.map((c, i) => (
          <button type="button" key={c} style={{ background: c }} aria-pressed={c === o.color} aria-label={CHARACTER_COLOR_NAMES[i]} title={CHARACTER_COLOR_NAMES[i]} onClick={() => onColor(c)} />
        ))}
      </span>
    </span>
  );
}

// Name input with job suggestions (combobox). Typing and IME composition stay the browser's; a suggestion only fills the field with its alias.
function NameCombo({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const jobs = useJobs();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const list = open ? suggestJobs(jobs, value) : [];
  const choose = (i: number) => { const job = list[i]; if (!job) return; onChange(jobInputValue(job)); setOpen(false); };
  const shown = list.length > 0;
  return (
    <span className="pd-combo">
      <input
        role="combobox" aria-label="이름" aria-expanded={shown} aria-controls="pd-jobs" aria-autocomplete="list" aria-activedescendant={shown ? `pd-job-${active}` : undefined}
        value={value} maxLength={30} autoFocus aria-invalid={!value.trim()} autoComplete="off"
        onChange={(e) => { onChange(e.target.value); setOpen(true); setActive(0); }}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (!shown || e.nativeEvent.isComposing) return; // while composing, Enter/arrows belong to the IME
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => (a + 1) % list.length); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a + list.length - 1) % list.length); }
          else if (e.key === "Enter") { e.preventDefault(); choose(active); }
          else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); }
        }}
      />
      {shown && (
        <ul id="pd-jobs" role="listbox" aria-label="직업" className="pd-jobs">
          {list.map((j, i) => (
            <li key={j.jobKey} id={`pd-job-${i}`} role="option" aria-selected={i === active} onMouseDown={(e) => { e.preventDefault(); choose(i); }} onMouseEnter={() => setActive(i)}>
              <CharacterFace name={jobInputValue(j)} jobKey={j.jobKey} />
              <span>{jobLabel(j)}</span>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}

function removeChar(d: Draft, id: string): Draft {
  const { [id]: _o, ...order } = d.entries.order;
  void _o;
  return {
    ...d,
    chars: { ...d.chars, added: d.chars.added.filter((c) => c.tempId !== id), order: d.chars.order ? d.chars.order.filter((x) => x !== id) : null },
    entries: { ...d.entries, added: d.entries.added.filter((e) => e.ownerId !== id), order },
  };
}

export function EditView({ reg, draft, setDraft, catalog, icons, failed, reader, onChanged }: { onChanged: () => void; reader: { begin: () => number; isCurrent: (t: number) => boolean; end: () => void }; reg: RegistrationData; base: Baseline; draft: Draft; setDraft: SetDraft; catalog: CatalogRow[]; icons: Record<string, string>; failed: Record<string, string> }) {
  const iconMap = useMemo(() => new Map(Object.entries(icons)), [icons]);
  const owners = ownersOf(reg, draft);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const fileInputs = useRef<Record<string, HTMLInputElement | null>>({});
  const [busyOwner, setBusyOwner] = useState<string | null>(null); // a screenshot is being read
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [impNote, setImpNote] = useState<{ owner: string; text: string } | null>(null);
  useEffect(() => { // the notice goes away by itself
    if (!impNote) return;
    const t = setTimeout(() => setImpNote(null), IMPORT_NOTICE_MS);
    return () => clearTimeout(t);
  }, [impNote]);

  // A scheduler screenshot replaces the character's bosses in the DRAFT (nothing is saved before `반영`).
  async function importImage(owner: EOwner, file: File | undefined) {
    if (!file || busyOwner) return;
    const say = (n: ImportNotice) => setImpNote({ owner: owner.id, text: noticeText(n) });
    if (!file.type.startsWith("image/")) { say({ kind: "error", reason: "not-an-image" }); return; }
    const token = reader.begin(); // the whole screen is locked until this ends
    setBusyOwner(owner.id);
    let result: Awaited<ReturnType<typeof recognizeScheduler>>;
    try { result = await recognizeScheduler(file); } catch { result = { kind: "scheduler", status: "error", reason: "invalid-image" }; } finally { reader.end(); setBusyOwner(null); }
    if (!reader.isCurrent(token)) return; // the draft was reset or the screen was left meanwhile: drop the result
    const plan = planSchedulerImport(result, entriesOf(reg, draftRef.current, owner.id), catalog);
    say(plan.notice);
    if (!plan.order.length) return; // nothing recognized (an error notice): no change
    setDraft((d) => {
      let n = d;
      for (const id of plan.remove) n = deleteEntry(n, id, true);
      for (const id of plan.restore) n = deleteEntry(n, id, false); // a boss deleted earlier in the draft comes back
      const newIds: string[] = [];
      for (const fields of plan.add) {
        const id = tempId();
        newIds.push(id);
        n = { ...n, entries: { ...n.entries, added: [...n.entries.added, { tempId: id, ownerId: owner.id, fields }], order: { ...n.entries.order, [owner.id]: [...entryOrder(reg, n, owner.id), id] } } };
      }
      // The bosses take the screenshot's row order, inside the slots the boss group occupies (missions keep their places).
      const desired = plan.order.map((x) => (typeof x === "number" ? newIds[x] : x));
      const all = entryOrder(reg, n, owner.id);
      const next = fillGroupSlots(all, [...plan.keep, ...plan.restore, ...newIds], desired);
      return next === all ? n : { ...n, entries: { ...n.entries, order: { ...n.entries.order, [owner.id]: next } } };
    });
  }
  // Same table as the home: saved order decides the fallback pastel (a color picked in the draft wins), new ones come last.
  const byId = new Map(owners.map((o) => [o.id, o]));
  const colors = allCharacterColors([...reg.characters.flatMap((g) => byId.get(g.character.id) ?? []), ...owners.filter((o) => o.isNew)]);
  const [open, setOpen] = useState<string | null>(null);
  const [picker, setPicker] = useState<{ owner: string; swap: string | null } | null>(null);
  const [pop, setPop] = useState<string | null>(null);

  const editing = open !== null || picker !== null;
  const closeAll = () => { setPicker(null); setOpen(null); };
  // The dimming layer swallows the click; if a registered cell lies under it, switch to that cell in one click.
  const scrimClick = (ev: React.MouseEvent) => {
    const cell = document.elementsFromPoint(ev.clientX, ev.clientY).find((el) => el instanceof HTMLElement && el.dataset.eid) as HTMLElement | undefined;
    const id = cell?.dataset.eid;
    if (id && (id !== open || picker)) { setPicker(null); setOpen(id); } else closeAll();
  };
  useEffect(() => {
    if (!editing) return;
    const esc = (ev: KeyboardEvent) => { if (ev.key === "Escape") { if (picker) setPicker(null); else setOpen(null); } };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [editing, picker]);

  const setName = (id: string, name: string) => setDraft((d) => {
    const n = d.chars.added.find((c) => c.tempId === id);
    return n ? { ...d, chars: { ...d.chars, added: d.chars.added.map((c) => (c === n ? { ...c, name } : c)) } } : { ...d, chars: { ...d.chars, rename: { ...d.chars.rename, [id]: name } } };
  });
  const setColor = (id: string, color: string) => setDraft((d) => {
    const n = d.chars.added.find((c) => c.tempId === id);
    return n ? { ...d, chars: { ...d.chars, added: d.chars.added.map((c) => (c === n ? { ...c, color } : c)) } } : { ...d, chars: { ...d.chars, color: { ...d.chars.color, [id]: color } } };
  });
  const moveChar = (id: string, to: number) => setDraft((d) => {
    const ids = ownersOf(reg, d).map((o) => o.id);
    return { ...d, chars: { ...d.chars, order: moveInList(ids, ids.indexOf(id), to) } };
  });
  const hideChar = (o: EOwner, on: boolean) => setDraft((d) => (o.isNew ? removeChar(d, o.id) : { ...d, chars: { ...d.chars, hidden: on ? [...d.chars.hidden, o.id] : d.chars.hidden.filter((x) => x !== o.id) } }));
  const [newName, setNewName] = useState("");
  const [newErr, setNewErr] = useState<string | null>(null);
  const addChar = () => {
    const name = newName.trim();
    const p = newCharProblem(name, owners.filter((o) => !o.hidden).map((o) => o.name));
    if (p) { setNewErr(p); return; }
    setDraft((d) => ({ ...d, chars: { ...d.chars, added: [...d.chars.added, { tempId: tempId(), name, color: null }] } }));
    setNewName(""); setNewErr(null);
  };

  const addEntry = (ownerId: string, fields: EntryFields) => {
    const id = tempId();
    setDraft((d) => ({ ...d, entries: { ...d.entries, added: [...d.entries.added, { tempId: id, ownerId, fields }], order: { ...d.entries.order, [ownerId]: [...entryOrder(reg, d, ownerId), id] } } }));
    setOpen(id);
  };
  const bossFields = (r: CatalogRow): EntryFields => ({ kind: "boss", title: catalogTitle(r), minutes: DEFAULT_BOSS_MINUTES, partySize: 1, rewardMeso: rewardFor(r.price, 1), doping: "base", memo: "", targetCount: 1, cycle: r.cycle });
  const missionFields = (n: number): EntryFields => ({ kind: "mission", title: `미션 ${n}`, minutes: 5, partySize: 1, rewardMeso: 0, doping: "", memo: "", targetCount: 1, cycle: "weekly" });

  function pick(r: CatalogRow) {
    if (!picker) return;
    if (picker.swap) {
      const swapId = picker.swap;
      setDraft((d) => editEntry(d, swapId, swapFields(entriesOf(reg, d, picker.owner).find((e) => e.id === swapId)?.fields ?? { partySize: 1 }, r)));
    } else addEntry(picker.owner, bossFields(r));
    setPicker(null);
  }

  function moveEntry(ownerId: string, id: string, dir: -1 | 1) {
    setDraft((d) => {
      const ids = entryOrder(reg, d, ownerId);
      const i = ids.indexOf(id);
      return { ...d, entries: { ...d.entries, order: { ...d.entries.order, [ownerId]: moveInList(ids, i, i + dir) } } };
    });
  }

  function cellBody(e: EEntry, ownerName: string) {
    const f = e.fields;
    const row = f.kind === "boss" ? findCatalogRow(catalog, f.title) : undefined;
    const monthly = f.cycle === "monthly";
    const counter = f.targetCount >= 2;
    const mark = e.deleted ? "del" : e.isNew ? "new" : e.edited ? "edit" : undefined;
    const err = failed[e.id];
    return (
      <>
        <BossCell
          title={f.title} label={[ownerName, f.title, f.minutes ? `${f.minutes}분` : "", f.partySize > 1 ? `${f.partySize}인` : "", f.kind === "boss" ? dopingTag(f.doping) : "", e.deleted ? "삭제 예정" : "", err ?? ""].filter(Boolean).join(", ")}
          kind={f.kind} monthly={monthly} done={false} minutes={f.minutes} times={counter ? f.targetCount : undefined}
          reward={f.kind === "boss" ? { meso: f.rewardMeso, gold: row?.gold ?? 0, silver: row?.silver ?? 0, bronze: row?.bronze ?? 0 } : null}
          imageUrl={f.kind === "boss" ? bossImageUrl(iconMap, f.title) : null} pizza={counter ? { target: f.targetCount, floor: 0, units: 0 } : undefined} memo={f.memo} party={f.kind === "boss" ? f.partySize : undefined} doping={f.kind === "boss" ? f.doping : null}
          mark={err ? "del" : mark} expanded={open === e.id} onClick={() => { if (picker) { setPicker(null); setOpen(e.id); } else setOpen(open === e.id ? null : e.id); }}
        />
        {e.deleted && <span className="pd-del">삭제 예정</span>}
      </>
    );
  }
  const cellAttrs = (e: EEntry) => ({ "data-deleted": e.deleted ? "1" : undefined, "data-open": open === e.id ? "1" : undefined, "data-eid": e.id });

  // A row: live cells are draggable; deleted ones and the + cell stay at the end.
  const hiddenOf = (o: EOwner): EEntry[] => reg.hidden.filter((h) => String(h.character_id) === o.id).map((h) => ({ id: h.root_id, ownerId: o.id, isNew: false, deleted: false, edited: false, fields: entryFields({ ...h, version_id: h.id }) }));

  function row(o: EOwner, list: EEntry[], kind: "boss" | "mission", add: ReactNode) {
    const live = list.filter((e) => !e.deleted);
    const onMove = (active: string, over: string) => setDraft((d) => {
      const group = entriesOf(reg, d, o.id).filter((e) => e.fields.kind === kind && !e.deleted).map((e) => e.id);
      const all = entryOrder(reg, d, o.id);
      const next = moveWithinGroup(all, group, active, over);
      return next === all ? d : { ...d, entries: { ...d.entries, order: { ...d.entries.order, [o.id]: next } } };
    });
    // Hidden missions stay in place, dimmed; the eye button restores them (ADR 0019).
    const hiddenEntries: EEntry[] = kind === "mission" ? hiddenOf(o) : [];
    const hiddenTiles = hiddenEntries.map((e) => <div className="pd-wtile" key={e.id} data-hid="1" {...cellAttrs(e)}>{cellBody(e, o.name)}</div>);
    const tail = <>{list.filter((e) => e.deleted).map((e) => <div className="pd-wtile" key={e.id} {...cellAttrs(e)}>{cellBody(e, o.name)}</div>)}{hiddenTiles}{add}</>;
    return (
      <div className="pd-wrowbox">
        <SortableRow id={`${o.id}-${kind}`} live={live} onMove={onMove} tail={tail} body={(e) => cellBody(e, o.name)}
          tile={(e) => <SortableTile key={e.id} id={e.id} attrs={cellAttrs(e)}>{cellBody(e, o.name)}</SortableTile>} />
      </div>
    );
  }

  function card(o: EOwner, pos: number) {
    const entries = entriesOf(reg, draft, o.id);
    const bosses = entries.filter((e) => e.fields.kind === "boss");
    const missions = entries.filter((e) => e.fields.kind === "mission");
    const weeklyCount = weeklyBossCount(liveFields(entries));
    const bossOf = (e: EEntry) => (e.fields.kind === "boss" ? findCatalogRow(catalog, e.fields.title) : undefined);
    const pickCtx = (list: EEntry[], swapId: string | null): PickCtx => {
      const own = swapId ? list.find((e) => e.id === swapId) : undefined;
      const ownRow = own && bossOf(own);
      return {
        weeklyCount,
        taken: new Set(list.filter((e) => !e.deleted).flatMap((e) => bossOf(e)?.boss ?? [])),
        replacing: ownRow ? { boss: ownRow.boss, cycle: own.fields.cycle } : null,
      };
    };
    const problem = ownerProblem(entries, catalog);
    const hidList = hiddenOf(o);
    const openEntry = entries.find((e) => e.id === open) ?? hidList.find((e) => e.id === open);
    const openHid = !!openEntry && hidList.some((e) => e.id === openEntry.id);
    const openRow = openEntry && bossOf(openEntry);
    return (
      <article className="pd-char pd-charcard" data-hidden={o.hidden ? "1" : undefined} data-new={o.isNew ? "1" : undefined} data-failed={failed[o.id] ? "1" : undefined} data-over={dragOver === o.id ? "1" : undefined} aria-busy={busyOwner === o.id || undefined}
        onDragOver={o.hidden ? undefined : (ev) => { if (ev.dataTransfer.types.includes("Files")) { ev.preventDefault(); setDragOver(o.id); } }}
        onDragLeave={(ev) => { if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) setDragOver(null); }}
        onDrop={o.hidden ? undefined : (ev) => { ev.preventDefault(); setDragOver(null); void importImage(o, ev.dataTransfer.files[0]); }}
        key={o.id} aria-label={o.name} style={colors.get(o.id) ? ({ "--cc": colors.get(o.id) } as CSSProperties) : undefined}>
        <header className="pd-charband">
          <CharacterFace name={o.name} />
          <span className="pd-nameline">
            <button type="button" className="pd-job pd-jobbtn" title="이름과 색 바꾸기" aria-expanded={pop === o.id} onClick={() => setPop(pop === o.id ? null : o.id)}>{o.name || "이름 없음"}</button>
            {pop === o.id && <NamePop o={o} onName={(n) => setName(o.id, n)} onColor={(c) => setColor(o.id, c)} onClose={() => setPop(null)} />}
          </span>
          {o.hidden ? (
            <span className="pd-del">삭제 예정 <button type="button" className="pd-link2" onClick={() => hideChar(o, false)}>취소</button></span>
          ) : (
            <div className="pd-cact">
              <Ib icon="up" label="위로" disabled={pos <= 0} onClick={() => moveChar(o.id, pos - 1)} />
              <Ib icon="down" label="아래로" disabled={pos >= owners.length - 1} onClick={() => moveChar(o.id, pos + 1)} />
              <Ib icon="trash" label="캐릭터 삭제" danger onClick={() => hideChar(o, true)} />
            </div>
          )}
        </header>
        <div className="pd-right">
          {!o.hidden && (
            <>
              {row(o, bosses, "boss", <>{hasPickableBoss(catalog, pickCtx(entries, null)) && <button type="button" className="pd-addcell" aria-label="보스 추가" title="보스 추가" onClick={() => setPicker({ owner: o.id, swap: null })}><svg viewBox="0 0 20 20" aria-hidden="true"><path d={PATHS.plus} /></svg></button>}
                  <input ref={(el) => { fileInputs.current[o.id] = el; }} type="file" accept="image/png" hidden onChange={(ev) => { void importImage(o, ev.target.files?.[0]); ev.target.value = ""; }} />
                  <button type="button" className="pd-addcell" aria-label="스케줄러 이미지로 보스 채우기" title="스케줄러 이미지로 보스 채우기" disabled={busyOwner !== null} onClick={() => fileInputs.current[o.id]?.click()}>{busyOwner === o.id ? <Spinner /> : <svg viewBox="0 0 20 20" aria-hidden="true"><path d={PATHS.image} /></svg>}</button></>)}
              {impNote?.owner === o.id && <p className="pd-impnote" role="status" onClick={() => setImpNote(null)}>{impNote.text}</p>}
              {picker?.owner === o.id && <Picker catalog={catalog} icons={iconMap} ctx={pickCtx(entries, picker.swap)} onPick={pick} />}
              {row(o, missions, "mission", <button type="button" className="pd-addcell" aria-label="미션 추가" title="미션 추가" onClick={() => addEntry(o.id, missionFields(missions.length + 1))}><svg viewBox="0 0 20 20" aria-hidden="true"><path d={PATHS.plus} /></svg></button>)}
              {openEntry && !picker && (
                <FloatingEditor
                  e={openEntry} hid={openHid} imageUrl={openEntry.fields.kind === "boss" ? bossImageUrl(iconMap, openEntry.fields.title) : null} max={openEntry.fields.kind === "boss" ? findCatalogRow(catalog, openEntry.fields.title)?.maxParty ?? null : null}
                  price={openEntry.fields.kind === "boss" ? findCatalogRow(catalog, openEntry.fields.title)?.price ?? null : null}
                  move={[() => moveEntry(o.id, openEntry.id, -1), () => moveEntry(o.id, openEntry.id, 1), entries[0]?.id === openEntry.id, entries.at(-1)?.id === openEntry.id]}
                  onChange={(p) => setDraft((d) => editEntry(d, openEntry.id, p))}
                  onToggleDelete={() => { setDraft((d) => deleteEntry(d, openEntry.id, !openEntry.deleted)); if (openEntry.isNew) setOpen(null); }}
                  levels={openRow ? sameBossRows(catalog, openRow, pickCtx(entries, openEntry.id)) : []}
                  onLevel={(r) => setDraft((d) => editEntry(d, openEntry.id, swapFields(openEntry.fields, r)))}
                  onHide={() => { const id = openEntry.id; void setMissionHidden(id, !openHid).then((m) => { if (m) setImpNote({ owner: o.id, text: m }); onChanged(); }); }}
                  onSwap={() => setPicker({ owner: o.id, swap: openEntry.id })} onClose={() => setOpen(null)}
                />
              )}
              {problem && <p className="pd-err" role="status">{problem}</p>}
            </>
          )}
        </div>
      </article>
    );
  }

  return (
    <>
      {editing && <div className="pd-scrim" onClick={scrimClick} aria-hidden="true" />}
      {owners.map(card)}
      <form className="pd-newchar" onSubmit={(e) => { e.preventDefault(); addChar(); }}>
        <input aria-label="직업명" placeholder="직업명" maxLength={30} value={newName} aria-invalid={newErr ? true : undefined} onChange={(e) => { setNewName(e.target.value); setNewErr(null); }} />
        <button type="submit" className="pd-primary">캐릭터 추가</button>
        {newErr && <span className="pd-err" role="status">{newErr}</span>}
      </form>
    </>
  );
}

