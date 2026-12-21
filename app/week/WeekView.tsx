"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { PIN_LABEL, pinAria } from "../../lib/ui/day-narrow";
import { isPlainClick } from "../../lib/ui/mode";
import { dopingTag } from "../../lib/doping";
import { badgeFor } from "../../lib/ui/day";
import { formatBossDuration } from "../../lib/ui/auto-boss-measurement";
import { setTodoProgress, type Baseline, type Draft, type TodoDraft } from "../../lib/ui/draft";
import { formatMinutes, hasAnyTodos, orderBySaved } from "../../lib/ui/week-ui";
import { isLockedDone, todoClickProgress } from "../../lib/ui/week-draft";
import { characterTime, type CharacterTime } from "../../lib/ui/summary-chart";
import { BossCell } from "../components/BossCell";
import { CharacterFace } from "../components/CharacterFace";
import { Section } from "../components/Shell";
import { SummaryPanel } from "../components/SummaryPanel";
import type { WeekData, WeekGroup, WeekTodo } from "./types";

// Day mode: a tap picks the cell for the daily plan instead of marking it done.
export type PickMode = {
  active: boolean; // true: a tap picks the cell; false: only the number badges show (taps still mark done)
  picks: Record<string, number>; // todo id -> planned units
  order: ReadonlyMap<string, number>; // todo id -> number badge (1-based, plan order)
  pickable: ReadonlySet<string>; // todos that can be picked (undone, with minutes)
  toggle: (todo: WeekTodo) => void; // a tap on a cell inside the plan: removes an optional item
  tapList?: (todo: WeekTodo) => void; // a tap on a cell in the home list: bosses toggle the required pin
  completed?: ReadonlySet<string>;
  pins?: Record<string, "first" | "any" | "last">; // must-do pins; the pin button shows on pinnable cells while picking
  pinnable?: ReadonlySet<string>;
  setPin?: (todo: WeekTodo, place: "first" | "any" | "last") => void;
  unpin?: (todo: WeekTodo) => void;
  only?: string | null; // narrowed to one character: other cards and its finished cells are hidden
};
export type Edits = { base: Baseline; setDraft: (f: (d: Draft) => Draft) => void; failed: Record<string, string>; finishTiming?: (id: string) => TodoDraft | undefined; undoTiming?: (id: string) => void };
type Item = { t: WeekTodo; monthly: boolean };
export type WeekTileContext = Edits & { cut: ReadonlySet<string>; pick?: PickMode };
type Ctx = WeekTileContext & { rank: ReadonlyMap<string, number> };

// What a tile and a mission bar share: counts, lock, label and the tap action.
function tileModel(todo: WeekTodo, owner: string, ctx: WeekTileContext, showPlannedUnits?: boolean, inPlan?: boolean) {
  const target = todo.target_count;
  const counter = target >= 2;
  const floor = todo.other_days_units;
  const count = Math.min(target, floor + todo.today_units);
  const done = todo.is_done;
  const pk = ctx.pick;
  const picking = !!pk?.active;
  const planned = pk?.picks[todo.id] ?? 0;
  const locked = picking ? !pk!.pickable.has(todo.id) : !counter && isLockedDone(todo);
  const state = counter ? `${count}/${target}` : done ? "완료" : "";
  const unit = counter && todo.expected_minutes ? Math.round(todo.expected_minutes / target) : todo.expected_minutes; // the cell shows the time of ONE unit
  const party = todo.party_size && todo.party_size > 1 ? todo.party_size : 0;
  const planDone = pk?.completed?.has(todo.id);
  const times = showPlannedUnits && !picking && counter ? planned : undefined;
  const label = [owner, todo.title, unit ? `${unit}분` : "", party ? `${party}인` : "", dopingTag(todo.kind === "boss" ? todo.doping : null), state, times ? `계획 ${times}회` : "", planDone && !done ? "계획 완료" : "", locked && !picking ? "이전 날 기록" : ""].filter(Boolean).join(", ");
  const click = () => {
    if (picking) { (inPlan || !pk!.tapList ? pk!.toggle : pk!.tapList)(todo); return; }
    const progress = todoClickProgress(todo);
    const added = progress.done === true || (progress.units ?? 0) > todo.today_units;
    const timing = added ? ctx.finishTiming?.(todo.id) : undefined;
    if (!added) ctx.undoTiming?.(todo.id);
    ctx.setDraft((d) => setTodoProgress(d, ctx.base, todo.id, progress, timing));
  };
  return { target, counter, floor, count, done, pk, picking, planned, locked, unit, party, planDone, times, label, click, err: ctx.failed[todo.id] };
}

export function WeekTile({ todo, monthly, owner, ctx, showPlannedUnits, inPlan }: {
  todo: WeekTodo; monthly: boolean; owner: string; ctx: WeekTileContext; showPlannedUnits?: boolean; inPlan?: boolean;
}) {
  const { target, counter, floor, count, done, pk, picking, planned, locked, unit, party, planDone, times, label, click, err } = tileModel(todo, owner, ctx, showPlannedUnits, inPlan);
  const clear = !inPlan && todo.kind === "boss" && done && ctx.base.todos[todo.id]?.is_done ? todo.last_clear : null;
  const clearTime = clear?.seconds != null ? formatBossDuration(clear.seconds).padStart(5, "0")
    : clear?.minutes != null ? `${clear.minutes}분` : undefined;

  return (
    <div className="pd-wtile">
      <BossCell
        title={todo.title} label={err ? `${label}. ${err}` : label} kind={todo.kind === "boss" ? "boss" : todo.kind === "mission" ? "mission" : "other"} monthly={monthly}
        minutes={unit} clearTime={clearTime} done={done} count={counter ? `${count}/${target}${picking && planned ? ` +${planned}` : ""}` : undefined} times={times}
        reward={todo.kind === "boss" ? { meso: todo.meso, ...todo.cubes } : null} imageUrl={todo.bossImageUrl} cut={!!todo.entry_id && ctx.cut.has(todo.entry_id)}
        pizza={counter ? { target, floor, units: todo.today_units } : undefined} memo={todo.memo} party={party} doping={todo.doping} locked={locked} earlier={counter && done && todo.today_units === 0}
        pressed={picking ? (pk!.unpin ? planned > 0 : pk!.setPin && pk!.pinnable?.has(todo.id) ? !!pk!.pins?.[todo.id] : undefined) : counter ? undefined : done} mark={err ? "del" : undefined} picked={picking && planned > 0} pickNo={pk ? badgeFor(todo.id, pk) : undefined} planDone={planDone} onClick={click}
      />
      {picking && pk!.setPin && pk!.pinnable?.has(todo.id) && <PinControl todo={todo} place={pk!.pins?.[todo.id]} setPin={pk!.setPin} unpin={pk!.unpin} />}
    </div>
  );
}

// The pin button: unpinned -> required; pinned -> a small menu with first / last (press the active one again to go back to plain required).
function PinControl({ todo, place, setPin, unpin }: {
  todo: WeekTodo; place?: "first" | "any" | "last"; setPin: (todo: WeekTodo, place: "first" | "any" | "last") => void; unpin?: (todo: WeekTodo) => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  useEffect(() => { if (!place) setOpen(false); }, [place]);
  const label = pinAria(todo.title, place);
  return (
    <span className="pd-pinbox" ref={box}>
      <button type="button" className="pd-pin" data-pin={place} aria-label={label} title={label} aria-expanded={place ? open : undefined} onClick={() => { if (place) setOpen(!open); else setPin(todo, "any"); }}>
        <PinIcon place={place} />
      </button>
      {open && place && (
        <span className="pd-pinmenu" role="group" aria-label={`${todo.title} 순서`}>
          {(["first", "last"] as const).map((p) => (
            <button type="button" key={p} aria-pressed={place === p} aria-label={`${todo.title}, ${PIN_LABEL[p]}`} onClick={() => { setPin(todo, place === p ? "any" : p); setOpen(false); }}>
              <PinIcon place={p} />{p === "first" ? "먼저" : "마지막"}
            </button>
          ))}
          {unpin && <button type="button" onClick={() => { unpin(todo); setOpen(false); }}>고정 해제</button>}
        </span>
      )}
    </span>
  );
}

// any: the pin; first: arrow to the left end; last: arrow to the right end.
export function PinIcon({ place }: { place?: "first" | "any" | "last" }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      {place === "first" ? <path d="M16 10H6.5M10 5.5L5.5 10l4.5 4.5M3.5 4.5v11" />
        : place === "last" ? <path d="M4 10h9.5M10 5.5l4.5 4.5-4.5 4.5M16.5 4.5v11" />
        : <path d="M10 17v-5M6.5 4h7l-1 5.5 2 2.5h-9l2-2.5z" />}
    </svg>
  );
}

function TileRow({ items: all, owner, ctx }: { items: Item[]; owner: string; ctx: Ctx }) {
  const items = ctx.pick?.active && ctx.pick.only ? all.filter(({ t }) => ctx.pick!.pickable.has(t.id)) : all;
  if (!items.length) return null;
  return (
    <div className="pd-wrowbox">
      <div className="pd-wrow">
        {items.map(({ t, monthly }) => <WeekTile key={t.id} todo={t} monthly={monthly} owner={owner} ctx={ctx} />)}
      </div>
    </div>
  );
}

// A mission as a slim fixed-width bar at the card foot: the background is the progress gauge (dark = earlier days, light = today).
function MissionBar({ todo, monthly, owner, ctx }: { todo: WeekTodo; monthly: boolean; owner: string; ctx: Ctx }) {
  const { target, counter, floor, count, done, pk, picking, planned, locked, unit, planDone, label, click, err } = tileModel(todo, owner, ctx);
  const pickNo = pk ? badgeFor(todo.id, pk) : undefined;
  const memo = todo.memo?.trim();
  const state = counter ? `${count}/${target}` : done ? "✓" : "";
  return (
    <button type="button" className="pd-mbar" data-m={monthly ? "m" : "w"} data-done={done ? "1" : undefined} data-picked={picking && planned > 0 ? "1" : undefined}
      data-failed={err ? "1" : undefined} aria-label={err ? `${label}. ${err}` : label} title={memo ? `${label}
${memo}` : label} aria-disabled={locked || undefined}
      aria-pressed={picking ? planned > 0 : counter ? undefined : done} onClick={locked ? undefined : click}>
      <span className="pd-mfill pd-mfill-today" style={{ width: `${(count / target) * 100}%` }} />
      <span className="pd-mfill pd-mfill-locked" style={{ width: `${(Math.min(floor, target) / target) * 100}%` }} />
      {counter && <span className="pd-mticks" aria-hidden="true">{Array.from({ length: target }, (_, i) => <i key={i} />)}</span>}
      <span className="pd-mleft">
        {pickNo !== undefined ? <span className="pd-pickno pd-mno" data-done={planDone || undefined} aria-hidden="true">{pickNo}</span> : <i className="pd-mdot" />}
        <span className="pd-mname">{todo.title}</span>
        {memo && !done && <span className="pd-mmemo" aria-hidden="true">!</span>}
      </span>
      <span className="pd-mright" aria-hidden="true">
        {state && <b>{state}</b>}{state && unit ? " · " : ""}{unit ? `${unit}분` : ""}
      </span>
    </button>
  );
}

function CardTimeBadges({ t }: { t: CharacterTime }) {
  const left = t.weekly + t.monthly;
  if (left === 0) return <span className="pd-cdone">✓ 0분</span>;
  return (
    <span className="pd-cmeta">
      <span className="pd-cpct">{t.percent}%</span>
      <span className="pd-ctime" aria-label={`남은 ${formatMinutes(left)}, 주간 ${formatMinutes(t.weekly)}${t.hasMonthly ? `, 월간 ${formatMinutes(t.monthly)}` : ""}`}>
        <svg viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="7" r="4" /><path d="M6 7V4.8M4.5 1.2h3" /></svg>
        {formatMinutes(left)}
        <span className="pd-csub" aria-hidden="true">
          <em><i data-k="w" />주 {t.weekly > 0 ? formatMinutes(t.weekly) : "✓"}</em>
          {t.hasMonthly && <em><i data-k="m" />월 {t.monthly > 0 ? formatMinutes(t.monthly) : "✓"}</em>}
        </span>
      </span>
    </span>
  );
}

// One card per character: its weekly and monthly groups together.
type Card = { key: string; name: string; weekly?: WeekGroup; monthly?: WeekGroup };

function mergeCards(data: WeekData): Card[] {
  const cards = new Map<string, Card>();
  for (const [field, period] of [["weekly", data.weekly], ["monthly", data.monthly]] as const) {
    for (const g of period.groups) {
      const key = g.character.id;
      const card = cards.get(key) ?? { key, name: g.character.name };
      card[field] = g;
      cards.set(key, card);
    }
  }
  return [...cards.values()];
}

// Weekly and monthly entries in the order the character saved them (the monthly boss where it was put).
const pair = (c: Card, pick: (g: WeekGroup) => WeekTodo[], rank: ReadonlyMap<string, number>): Item[] => orderBySaved([
  ...(c.weekly ? pick(c.weekly).map((t) => ({ t, monthly: false })) : []),
  ...(c.monthly ? pick(c.monthly).map((t) => ({ t, monthly: true })) : []),
], (i) => i.t.entry_id, rank);

function CharacterCardView({ card, color, time, ctx }: { card: Card; color?: string; time: CharacterTime; ctx: Ctx }) {
  const groups = [card.weekly, card.monthly].filter((g): g is WeekGroup => !!g);
  const done = groups.reduce((n, g) => n + g.totals.done_todos, 0);
  const total = groups.reduce((n, g) => n + g.totals.total_todos, 0);
  const remaining = groups.reduce((n, g) => n + g.totals.remaining_minutes, 0);
  const rows = [pair(card, (g) => g.bosses, ctx.rank), pair(card, (g) => g.others, ctx.rank)];
  const all = pair(card, (g) => g.missions, ctx.rank);
  const missions = ctx.pick?.active && ctx.pick.only ? all.filter(({ t }) => ctx.pick!.pickable.has(t.id)) : all;
  return (
    <article className="pd-char pd-charcard" aria-label={card.name} style={color ? ({ "--cc": color } as CSSProperties) : undefined}>
      <header className="pd-charband" data-zero={time.weekly + time.monthly === 0 ? "1" : undefined}>
        <CharacterFace name={card.name} />
        <b title={card.name}>{card.name}</b>
        <CardTimeBadges t={time} />
        <div className="pd-rail" aria-hidden="true"><div className="pd-rail-fill" style={{ width: `${time.percent}%` }} /></div>
      </header>
      <p className="pd-sr">{`완료 ${done}/${total}, 남은 ${formatMinutes(remaining)}`}</p>
      {rows.some((r) => r.length) && <div className="pd-right">{rows.map((items, i) => <TileRow key={i} items={items} owner={card.name} ctx={ctx} />)}</div>}
      {missions.length > 0 && (
        <footer className="pd-dock">
          <span className="pd-dock-lbl">미션</span>
          {missions.map(({ t, monthly }) => <MissionBar key={t.id} todo={t} monthly={monthly} owner={card.name} ctx={ctx} />)}
        </footer>
      )}
    </article>
  );
}

// `data` already has the draft applied (checks, counters, minutes, recomputed summary).
export function WeekView({ data, edits, colors, rank, onEdit, pick, panel }: { data: WeekData; edits: Edits; colors: Map<string, string>; rank: ReadonlyMap<string, number>; onEdit: () => void; pick?: PickMode; panel?: (ctx: WeekTileContext) => ReactNode }) {
  const ctx: Ctx = { ...edits, rank, pick, cut: new Set([...data.summary.weekly.cutEntryIds, ...data.summary.monthly.cutEntryIds]) };
  if (!hasAnyTodos([data.weekly, data.monthly])) {
    return (
      <>
        {panel?.(ctx)}
        <Section no="01" title="주간">
          <p>
            <Link href="/?edit=1" onClick={(e) => { if (isPlainClick(e)) { e.preventDefault(); onEdit(); } }}>수정</Link>
            <span className="pd-dim"> 항목이 없습니다</span>
          </p>
        </Section>
      </>
    );
  }
  return (
    <>
      <SummaryPanel summary={data.summary} colors={colors} />
      {panel?.(ctx)}
      {mergeCards(data).filter((c) => !(pick?.active && pick.only) || c.key === pick.only).map((c) => <CharacterCardView key={c.key} card={c} color={colors.get(c.key)} time={characterTime(data.summary, c.key)} ctx={ctx} />)}
    </>
  );
}
