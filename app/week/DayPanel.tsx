"use client";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import type { DayPlanDetail, DayPlanPick } from "../../db/day-plan";
import { arrange, arrangeWithMustDos, recommend, recommendWithMustDos, segmentParts, type Plan, type Segment } from "../../lib/day-planner";
import type { DopingItem } from "../../lib/doping-items";
import { activePins, candidateCharacters, narrowByCharacter, runsForRecommendation, setPin as pinTo, tapListPin, type Pins } from "../../lib/ui/day-narrow";
import { bossImageUrl } from "../../lib/boss-icons";
import { CharacterFace } from "../components/CharacterFace";
import { PLAN_TEXT } from "../../lib/ui/plan-text";
import { keepRecommendation, planAvailability, segmentTotalMinutes, buildDayRuns, chipText, remainingMustDos, remainingRevisionPicks, keepRevisionOrder, pickDone, plannedMesoPerUnit, recommendRuns, confirmPayload, cyclePick, picksFromPlan, planOrder, runsFromPicks, segmentsFromPicks, historyDefaultId, storedPickState, tapMeaning, type Picks, type RunGroup, groupUnits, moveDaySegments, reorderedDayPicks, unitsDoneToday } from "../../lib/ui/day";
import { koMessage } from "../../lib/ui/messages";
import { formatMesoOk } from "../../lib/ui/meso";
import { BOSS_NAMES, formatBossDuration, parseBossDuration, type Boss, type BossTarget } from "../../lib/ui/auto-boss-measurement";
import type { ScreenRecognition } from "../../lib/ui/auto-boss-screen";
import { remainingUnits } from "../../lib/week-logic";
import { Spinner } from "../components/Spinner";
import { stopwatchView, type Stopwatch } from "../../lib/ui/exec";
import { BossCell } from "../components/BossCell";
import { confirmDayPlanAction, loadDayPlanHistoryAction, reorderDayPlanAction, reviseDayPlanAction } from "./day-actions";
import type { WeekData, WeekTodo } from "./types";
import { WeekTile, type PickMode, type WeekTileContext } from "./WeekView";
import { SortableRow, SortableTile } from "./SortableRow";

export type DayLoad = { items: DopingItem[] | null; itemsProblem: string | null; stored: DayPlanDetail | null; today: string };

const MINUTES_MIN = 1;
const MINUTES_MAX = 1440;
const MINUTES_DEFAULT = 60;
const PIN_CONFLICT = "고정 순서가 맞지 않습니다";
const QUICK_MINUTES = [30, 60, 90, 120];
const NO_DOPING_ITEMS: DopingItem[] = [];

type Timers = {
  get: (id: string) => Stopwatch | undefined;
  toggle: (id: string) => void;
  reset: (id: string) => void;
};

export type AutoBossPanel = {
  status: "off" | "connecting" | "watching" | "obscured" | "error";
  toggle: () => void;
  overlay?: { open: () => Promise<void>; active: boolean; opening: boolean; error: boolean };
  manualTitle?: string;
  message?: string;
  recognition?: ScreenRecognition;
  pending: readonly {
    id: string; boss?: Boss; seconds: number; title?: string; estimated?: boolean;
    options: readonly BossTarget[];
  }[];
  assign: (measurementId: string, todoId: string, duration: string) => void;
  interact: (measurementId: string) => void;
  dismiss: (measurementId: string) => void;
  outside: readonly { todoId: string; characterId: string }[];
};

function PlanCards({ segments, names, colors, renderTile, outside, renderOutside, onMove }: {
  segments: Segment[]; names: ReadonlyMap<string, string>; colors: ReadonlyMap<string, string>;
  renderTile: (g: RunGroup, owner: string) => ReactNode;
  outside?: ReadonlyMap<string, string[]>;
  renderOutside?: (id: string, owner: string) => ReactNode;
  onMove?: (active: string, over: string) => void;
}) {
  const sections: { characterId: string; segment?: Segment }[] = segments.map((segment) => ({ characterId: segment.characterId, segment }));
  const lastSection = new Map(sections.map(({ characterId }, i) => [characterId, i]));
  for (const characterId of outside?.keys() ?? []) {
    if (lastSection.has(characterId)) continue;
    lastSection.set(characterId, sections.length);
    sections.push({ characterId });
  }
  return (
    <div className="pd-hl" role="region" aria-label="계획" tabIndex={0}>
      {sections.map(({ characterId, segment }, i) => {
        const runs = segment ? segmentParts(segment).flatMap((part) => part.runs) : [];
        const byId = new Map<string, RunGroup & { id: string }>();
        for (const group of groupUnits(runs)) {
          const id = group.run.todoId;
          const previous = byId.get(id);
          if (previous) previous.count += group.count;
          else byId.set(id, { ...group, id });
        }
        const groups = [...byId.values()];
        const tile = (group: RunGroup) => renderTile(group, name ?? "");
        const color = colors.get(characterId);
        const name = names.get(characterId);
        const additions = lastSection.get(characterId) === i ? outside?.get(characterId) : undefined;
        return (
          <section key={`${characterId}:${i}`} className="pd-hseg" style={color ? ({ "--cc": color } as CSSProperties) : undefined}>
            <header className="pd-charband pd-hseghead">
              <CharacterFace name={name ?? ""} />
              {name && <b className="pd-segname" title={name}>{name}</b>}
              {segment && <span className="pd-segmin">{segmentTotalMinutes(segment)}{PLAN_TEXT.minutes}</span>}
            </header>
            {!!groups.length && <div className="pd-hrow">
              {onMove && groups.length > 1
                ? <SortableRow id={`pd-day-${i}`} live={groups} className="pd-hruns" body={tile} onMove={onMove}
                  tile={(g) => <SortableTile key={g.id} id={g.id} className="pd-hrun pd-daydrag">{tile(g)}</SortableTile>} />
                : <div className="pd-hruns">{groups.map((g) => <div key={g.id} className="pd-hrun">{tile(g)}</div>)}</div>}
            </div>}
            {!!additions?.length && renderOutside && (
              <div className="pd-hruns pd-bossextras" data-divided={segment ? "1" : undefined} role="group" aria-label={name ? `${name}, 계획 밖 보스` : "계획 밖 보스"}>
                <span className="pd-bossextramark" title="계획 밖 보스"><PlusIcon /></span>
                {additions.map((id) => <div key={id} className="pd-hrun">{renderOutside(id, name ?? "")}</div>)}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

// The planner state lives in the home screen: the picks survive closing the panel (until the page reloads).
export function useDayPlanner(view: WeekData, data: DayLoad | null, hasDraft: boolean, onStored: (d: DayPlanDetail) => void) {
  const { runs, monthly } = useMemo(() => buildDayRuns(view), [view]);
  const names = useMemo(() => new Map([...view.weekly.groups, ...view.monthly.groups].map((g) => [g.character.id, g.character.name])), [view]);
  const items = data?.items ?? NO_DOPING_ITEMS;
  const stored = data?.stored ?? null;
  const todoById = useMemo(() => {
    const m = new Map<string, WeekTodo>();
    for (const p of [view.weekly, view.monthly]) for (const g of p.groups) for (const t of [...g.bosses, ...g.missions, ...g.others]) m.set(t.id, t);
    return m;
  }, [view]);

  const [minutes, setMinutes] = useState(MINUTES_DEFAULT);
  const [picks, setPicks] = useState<Picks>({});
  const [pins, setPins] = useState<Pins>({});
  const [only, setOnly] = useState<string | null>(null); // character icon filter
  const [revising, setRevising] = useState(false);
  const [rec, setRec] = useState<{ plan: Plan; picks: Picks; pins: Pins; minutes: number } | null>(null);
  const [draftOrder, setDraftOrder] = useState<{ basis: Plan; plan: Plan }>();
  const [savedOrder, setSavedOrder] = useState<{ version: string; picks: DayPlanPick[] }>();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false); // a second click before the screen re-renders must not send a second request

  const pinnable = useMemo(() => new Set(runs.filter((r) => r.kind === "boss").map((r) => r.todoId)), [runs]);
  const active = useMemo(() => activePins(pins, pinnable), [pins, pinnable]);
  const pinned = Object.keys(active).length > 0;
  const characters = useMemo(() => candidateCharacters(runs), [runs]);
  // Narrowed candidates; pinned and picked ones stay reachable whatever the filter says.
  const pickable = useMemo(() => new Set([...narrowByCharacter(runs, only).map((r) => r.todoId), ...Object.keys(picks), ...Object.keys(active)]), [runs, only, picks, active]);

  // The recommendation is just a pre-selection: the first change falls back to arrange() and the source becomes `own`.
  // With pins the must-do planner runs; a budget that is too small leaves `need` and no plan.
  const { plan: basis, need, conflict } = useMemo<{ plan: Plan; need: number | null; conflict: boolean }>(() => {
    const kept = keepRecommendation(rec, picks, active);
    if (kept) return { plan: kept, need: kept.minutes > minutes ? Math.ceil(kept.minutes) : null, conflict: false }; // minutes are only the budget
    const chosen = runsFromPicks(runs, picks);
    if (!pinned) {
      const arranged = arrange(chosen, items);
      const p = revising && stored ? keepRevisionOrder(arranged, stored.picks) : arranged;
      return revising && p.minutes > minutes ? { plan: p, need: Math.ceil(p.minutes), conflict: false } : { plan: p, need: null, conflict: false }; // a revision never saves over its budget
    }
    const r = arrangeWithMustDos(runs, chosen, items, minutes, active);
    if (r.ok) return { plan: revising && stored ? keepRevisionOrder(r.plan, stored.picks) : r.plan, need: null, conflict: false };
    // pinConflict: first/last pins cannot share one visit per character; no plan, saving stays blocked until a pin changes
    return { plan: arrange([], items), need: "requiredMinutes" in r ? r.requiredMinutes : 0, conflict: "pinConflict" in r };
  }, [rec, picks, active, pinned, runs, items, minutes, revising, stored]);
  const plan = draftOrder?.basis === basis ? draftOrder.plan : basis;
  const pendingOrder = savedOrder && savedOrder.version === stored?.plan.id ? savedOrder.picks : null;
  const displayedPicks = pendingOrder ?? stored?.picks;
  const order = useMemo(() => new Map(planOrder(plan).map((id, i) => [id, i + 1] as const)), [plan]);
  const { show: showPlan, canConfirm: hasPicks } = planAvailability(picks, plan, need);
  const canSave = hasPicks || (revising && stored !== null && !conflict && need === null && Object.keys(picks).length === 0);
  const source = keepRecommendation(rec, picks, active) ? "recommended" : "own";

  const move = (activeId: string, overId: string) => {
    if (inFlight.current || confirming || hasDraft) return;
    if (stored && !revising && displayedPicks) {
      const original = segmentsFromPicks(displayedPicks, () => 0);
      const pins = Object.fromEntries(displayedPicks.flatMap((pick) => pick.must_do ? [[pick.todo_id, pick.must_do]] : []));
      const moved = moveDaySegments(original, activeId, overId, pins);
      if (moved === original) return;
      const currentPicks = stored.picks.map((pick) => {
        const todo = todoById.get(pick.todo_id);
        return todo ? { ...pick, units_today: unitsDoneToday(todo) } : pick;
      });
      const ordered = reorderedDayPicks(currentPicks, planOrder({ ...plan, segments: moved }));
      if (ordered) setSavedOrder(ordered.every((pick, i) => pick.todo_id === stored.picks[i].todo_id)
        ? undefined : { version: stored.plan.id, picks: ordered });
    } else {
      const segments = moveDaySegments(plan.segments, activeId, overId, active);
      if (segments !== plan.segments) setDraftOrder({ basis, plan: {
        ...plan, segments, transitionMinutes: segments.reduce((sum, segment) => sum + segment.transitionMinutes, 0),
      } });
    }
  };

  async function saveOrder() {
    if (inFlight.current || !stored || !data || !pendingOrder || hasDraft) return;
    inFlight.current = true;
    setConfirming(true);
    setError(null);
    try {
      const result = await reorderDayPlanAction({
        today: data.today, expectedVersionId: stored.plan.id, order: pendingOrder.map((pick) => pick.todo_id),
      });
      if (result.ok) {
        onStored(result.stored);
        setSavedOrder(undefined);
        if (result.conflict) setError("계획이 이미 바뀌었습니다");
      } else setError(koMessage(result.field, result.message));
    } catch {
      setError("서버에 연결하지 못했습니다");
    } finally {
      inFlight.current = false;
      setConfirming(false);
    }
  }

  const setN = (n: number) => setMinutes(Math.min(MINUTES_MAX, Math.max(MINUTES_MIN, Math.round(n) || MINUTES_MIN)));
  const recommendNow = () => {
    const r = recommendWithMustDos(runsForRecommendation(runs, only, active), items, minutes, active, monthly);
    if (!r.ok) {
      if ("pinConflict" in r) setError(PIN_CONFLICT);
      else if ("requiredMinutes" in r) setError(`최소 ${r.requiredMinutes}분`);
      else { setPins(activePins(active, new Set(runs.map((x) => x.todoId).filter((id) => !r.unavailableTodoIds.includes(id))))); setError("고를 수 없는 항목이 있습니다"); }
      return;
    }
    setPicks(picksFromPlan(r.plan));
    setRec({ plan: r.plan, picks: picksFromPlan(r.plan), pins: { ...active }, minutes });
    setError(null);
  };
  // Inside the plan: a pinned boss is un-pinned and removed; an optional one keeps the unit cycle / removal.
  const toggle = (t: WeekTodo) => {
    if (pins[t.id] && pinnable.has(t.id)) { const r = tapListPin(pins, picks, t.id, remainingUnits(t)); setPins(r.pins); setPicks(r.picks); }
    else setPicks((cur) => cyclePick(cur, t.id, remainingUnits(t)));
    setError(null);
  };
  // In the home list: a boss toggles the required pin (a recommended one becomes required); missions keep the unit cycle.
  const tapList = (t: WeekTodo) => {
    if (revising || !pinnable.has(t.id)) { toggle(t); return; }
    const r = tapListPin(pins, picks, t.id, remainingUnits(t));
    setPins(r.pins); setPicks(r.picks); setError(null);
  };
  const setPin = (t: WeekTodo, place: "first" | "any" | "last") => {
    const r = pinTo(pins, picks, t.id, place, remainingUnits(t));
    setPins(r.pins); setPicks(r.picks); setError(null);
  };
  const unpin = (t: WeekTodo) => {
    setPins((cur) => {
      const next = { ...cur };
      delete next[t.id];
      return next;
    });
    setError(null);
  };

  const reset = () => { setPicks({}); setPins({}); setOnly(null); setRec(null); setDraftOrder(undefined); setSavedOrder(undefined); setError(null); };
  const startRevise = () => {
    if (!stored || pendingOrder) return;
    const current = stored.picks.map((pick) => {
      const todo = todoById.get(pick.todo_id);
      return todo ? { ...pick, units_today: unitsDoneToday(todo) } : pick;
    });
    reset();
    setPins({ ...remainingMustDos(current, runs) });
    setPicks(remainingRevisionPicks(current, runs));
    setMinutes(stored.plan.budget_minutes);
    setRevising(true);
  };
  const cancelRevise = () => { reset(); setRevising(false); };
  // Back to the start state of an unconfirmed plan (browser state only).
  const clear = () => { reset(); setMinutes(MINUTES_DEFAULT); };
  const hasAnything = Object.keys(picks).length > 0 || Object.keys(pins).length > 0 || !!rec;

  async function confirm() {
    if (inFlight.current || confirming || hasDraft || !canSave) return;
    inFlight.current = true;
    setConfirming(true);
    setError(null);
    try {
      const payload = confirmPayload(plan, minutes, source, data?.today);
      const r = revising && stored
        ? await reviseDayPlanAction({ ...payload, today: data?.today, expectedVersionId: stored.plan.id })
        : await confirmDayPlanAction(payload);
      if (r.ok) {
        onStored(r.stored); // the screen shows the STORED plan (also after a conflict or an already confirmed plan)
        if (revising) { reset(); setRevising(false); }
        if ("conflict" in r && r.conflict) setError("계획이 이미 바뀌었습니다");
      } else setError(koMessage(r.field, r.message));
    } catch {
      setError("서버에 연결하지 못했습니다");
    } finally {
      inFlight.current = false;
      setConfirming(false);
    }
  }

  // What the home cells get: pick mode while the panel is open without a plan (or while replanning); the plan's badges once one exists; else nothing.
  function pickMode(panelOpen: boolean): PickMode | undefined {
    if (tapMeaning(panelOpen, !!stored && !revising) === "pick") return { active: true, picks, order, pickable, toggle, tapList, pins: active, pinnable, setPin, unpin: revising ? unpin : undefined, only };
    if (stored) return {
      active: false, ...storedPickState(displayedPicks ?? stored.picks), pickable, toggle: () => {},
      completed: new Set(stored.picks.filter((p) => pickDone(p, todoById.get(p.todo_id))).map((p) => p.todo_id)),
    };
    return undefined;
  }
  return { runs, monthly, todoById, names, items, stored, displayedPicks, pendingOrder, move, saveOrder, resetOrder: () => setSavedOrder(undefined), minutes, setN, rec, plan, need, conflict, showPlan, canSave, confirming, error, hasDraft, recommendNow, confirm, pickMode, characters, only, setOnly, pins: active, revising, startRevise, cancelRevise, clear, hasAnything };
}
export type DayPlanner = ReturnType<typeof useDayPlanner>;

// The collapsible `오늘 계획` panel between the summary and the character cards.
export function DayPanel({ planner: pl, data, loading, failed = false, onRetry = () => {}, open, onToggle, colors, ctx, timers, icons, autoBoss }: {
  icons: Record<string, string>; planner: DayPlanner; data: DayLoad | null; loading: boolean; failed?: boolean; onRetry?: () => void; open: boolean; onToggle: () => void; colors: Map<string, string>;
  ctx: WeekTileContext; timers: Timers; autoBoss?: AutoBossPanel;
}) {
  const { stored, displayedPicks, monthly, todoById, names, plan, rec, minutes } = pl;
  const showStored = !!stored && !pl.revising;
  const storedPicks = new Map(displayedPicks?.map((p) => [p.todo_id, p]));
  const mesoOf = (id: string) => plannedMesoPerUnit(todoById.get(id), ctx.cut);
  const segments = showStored ? segmentsFromPicks(displayedPicks ?? [], mesoOf) : plan.segments;
  const total = showStored ? segments.reduce((sum, segment) => sum + segment.meso, 0) : plan.meso;
  const iconMap = useMemo(() => new Map(Object.entries(icons)), [icons]);
  const [selected, setSelected] = useState<string | null>(null);
  const [history, setHistory] = useState<DayPlanDetail[] | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [pendingOpen, setPendingOpen] = useState(false);
  const storedId = stored?.plan.id;
  const loadingHistory = useRef(false);
  const currentId = useRef(storedId);
  currentId.current = storedId;
  useEffect(() => { setHistory(null); setSelected(null); setHistoryOpen(false); setHistoryError(false); loadingHistory.current = false; }, [storedId]); // a new version: reload on the next look
  const toggleHistory = async () => {
    if (historyOpen) { setHistoryOpen(false); return; }
    setHistoryOpen(true);
    if (history || !data || loadingHistory.current) return; // a second tap while loading must not send a second request
    loadingHistory.current = true;
    const asked = storedId; // a reply for an older version must not fill a newer one
    setHistoryError(false);
    try {
      const r = await loadDayPlanHistoryAction(data.today);
      if (currentId.current !== asked) return;
      if (r.ok) setHistory(r.history); else setHistoryError(true);
    } catch { if (currentId.current === asked) setHistoryError(true); } finally { if (currentId.current === asked) loadingHistory.current = false; }
  };
  const summary = showStored ? chipText(stored, todoById) : pl.showPlan ? `오늘 ${minutes}분` : "";
  const revenue = formatMesoOk(total);
  const barLabel = summary
    ? `오늘 계획, ${summary.slice("오늘 ".length)}${showStored ? " 완료" : ""}, ${revenue}${showStored ? ", 확정됨" : ""}`
    : "오늘 계획";
  const outside = new Map<string, string[]>();
  if (showStored) for (const { todoId, characterId } of autoBoss?.outside ?? []) {
    if (storedPicks.has(todoId) || todoById.get(todoId)?.kind !== "boss") continue;
    const ids = outside.get(characterId) ?? [];
    if (!ids.includes(todoId)) outside.set(characterId, [...ids, todoId]);
  }
  const outsideContext = { ...ctx, pick: undefined };
  const cards = (
    <PlanCards segments={segments} names={names} colors={colors} outside={outside} onMove={pl.hasDraft || pl.confirming ? undefined : pl.move} renderOutside={(id, owner) => {
      const todo = todoById.get(id);
      if (!todo) return null;
      return (
        <>
          <WeekTile todo={todo} monthly={monthly.has(id)} owner={owner} ctx={outsideContext} inPlan />
          <TimerPill title={todo.title} timer={timers.get(id)} plannedMinutes={todo.expected_minutes ?? 0}
            canStart={!todo.is_done} onToggle={() => timers.toggle(id)} onReset={() => timers.reset(id)} />
        </>
      );
    }} renderTile={(g, owner) => {
      const id = g.run.todoId;
      const todo = todoById.get(id);
      const pick = storedPicks.get(id);
      if (!todo) return pick ? <SnapshotTile pick={pick} kind={g.run.kind ?? "mission"} imageUrl={g.run.kind !== "mission" ? bossImageUrl(iconMap, pick.title) : null} orphan /> : null;
      return (
        <>
          <WeekTile todo={todo} monthly={monthly.has(id)} owner={owner} ctx={ctx} showPlannedUnits inPlan />
          {showStored && pick && (todo.kind === "boss" || pick.planned_minutes > 0) && <TimerPill title={todo.title} timer={timers.get(id)} plannedMinutes={pick.planned_minutes}
            canStart={!pickDone(pick, todo) && !todo.is_done}
            onToggle={() => timers.toggle(id)} onReset={() => timers.reset(id)} />}
        </>
      );
    }} />
  );
  const header = (
    <button type="button" className="pd-daybar" aria-expanded={open} aria-controls="pd-daypanel" aria-label={barLabel} onClick={onToggle}>
      <ClockIcon />
      <b className="pd-daychip">{summary || "오늘 계획"}</b>
      {summary && <span className="pd-daytotal">{revenue}</span>}
      {stored && <svg className="pd-i pd-dim" viewBox="0 0 20 20" aria-hidden="true"><rect x="4.5" y="9" width="11" height="7.5" rx="2" /><path d="M7 9V6.5a3 3 0 016 0V9" /></svg>}
      <svg className="pd-i pd-chev" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 8l5 5 5-5" /></svg>
    </button>
  );
  let body: ReactNode;
  if (loading && !data) body = <p className="pd-dim" role="status"><Spinner /></p>;
  else if (!data && failed) {
    // No successful lookup yet: never show the "no plan" state, and offer no confirm/recommend until a lookup succeeds.
    body = (
      <div className="pd-dayact">
        <p className="pd-err" role="alert">오늘 계획을 불러오지 못했습니다</p>
        <button type="button" className="pd-ab" aria-label="다시 불러오기" title="다시 불러오기" onClick={onRetry}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 5v4h4M4.4 8.7a6 6 0 1 1-.1 3.1" /></svg>
        </button>
      </div>
    );
  } else if (showStored) {
    body = (
      <>
        {cards}
        <div className="pd-dayact">
          <button type="button" className="pd-ab" aria-label="계획 수정" title="계획 수정" disabled={pl.hasDraft || pl.confirming || !!pl.pendingOrder} onClick={pl.startRevise}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 5v4h4M4.4 8.7a6 6 0 1 1-.1 3.1" /></svg>
          </button>
          <button type="button" className="pd-ab" aria-label="계획 기록" title="계획 기록" aria-expanded={historyOpen} onClick={toggleHistory}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.5 10a6.5 6.5 0 102-4.6M3.5 3.5v3h3M10 6.5V10l2.5 1.5" /></svg>
          </button>
          {pl.pendingOrder && <>
            <button type="button" className="pd-ab" aria-label="순서 변경 취소" title="순서 변경 취소" disabled={pl.confirming} onClick={pl.resetOrder}>
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.5 5.5l9 9M14.5 5.5l-9 9" /></svg>
            </button>
            <button type="button" className="pd-confirm pd-confirm-icon pd-primary" aria-label="순서 저장" title="순서 저장" disabled={pl.confirming || pl.hasDraft} onClick={pl.saveOrder}>
              {pl.confirming ? <Spinner /> : <svg className="pd-i" viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 10.5l3.5 3.5 7.5-8" /></svg>}
            </button>
          </>}
        </div>
        {pl.error && <p className="pd-err" role="alert">{pl.error}</p>}
        {historyOpen && (
          <div className="pd-snaps" aria-label="계획 기록">
            {historyError && <p className="pd-err" role="alert">불러오지 못했습니다</p>}
            {!history && !historyError && <Spinner />}
            {history && history.length > 0 && (() => {
              const shown = history.find((h) => h.plan.id === selected) ?? history.find((h) => h.plan.id === historyDefaultId(history.map((x) => x.plan.id))) ?? history[0];
              const move = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
                const to = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? history.length - 1 : -1;
                if (to < 0 || to >= history.length) return;
                e.preventDefault();
                setSelected(history[to].plan.id);
                document.getElementById(`pd-ver-${history[to].plan.id}`)?.focus();
              };
              return (
                <>
                  <div className="pd-vers" role="tablist" aria-label="계획 버전">
                    {history.map((h, i) => (
                      <button type="button" key={h.plan.id} id={`pd-ver-${h.plan.id}`} role="tab" className="pd-ver" aria-selected={h.plan.id === shown.plan.id} aria-controls="pd-verpanel" tabIndex={h.plan.id === shown.plan.id ? 0 : -1}
                        aria-label={`${i + 1}번째 계획, ${h.plan.budget_minutes}분${h.plan.id === storedId ? ", 현재" : ""}`} onClick={() => setSelected(h.plan.id)} onKeyDown={(e) => move(e, i)}>
                        {i + 1}
                      </button>
                    ))}
                  </div>
                  <div id="pd-verpanel" role="tabpanel" className="pd-snap" aria-labelledby={`pd-ver-${shown.plan.id}`}>
                    <span className="pd-snaplabel">{`${shown.plan.budget_minutes}분`}</span>
                    <PlanCards segments={segmentsFromPicks(shown.picks, mesoOf)} names={names} colors={colors}
                      renderTile={(g) => { const pk = shown.picks.find((x) => x.todo_id === g.run.todoId); return pk ? <SnapshotTile pick={pk} kind={g.run.kind ?? "mission"} imageUrl={g.run.kind !== "mission" ? bossImageUrl(iconMap, pk.title) : null} /> : null; }} />
                  </div>
                </>
              );
            })()}
          </div>
        )}
      </>
    );
  } else {
    // ---- no plan yet
    const warn = plan.warnings.find((w) => w.kind === "shortest-run");
    body = (
      <>
        <div className="pd-dayctl">
          {pl.characters.length > 1 && (
            <span className="pd-charrow" role="group" aria-label="캐릭터">
              {pl.characters.map((id) => (
                <button type="button" key={id} className="pd-charbtn" style={{ "--cc": colors.get(id) } as CSSProperties}
                  aria-pressed={pl.only === id} aria-label={names.get(id) ?? ""} title={names.get(id)} onClick={() => pl.setOnly(pl.only === id ? null : id)}>
                  <CharacterFace name={names.get(id) ?? ""} />
                </button>
              ))}
            </span>
          )}
          <span className="pd-stepper" role="group" aria-label="분">
            <button type="button" aria-label="분 줄이기" disabled={minutes <= MINUTES_MIN} onClick={() => pl.setN(minutes - 1)}>−</button>
            <input aria-label="분" inputMode="numeric" value={minutes} onChange={(e) => pl.setN(Number(e.target.value.replace(/\D/g, "")))} />
            <button type="button" aria-label="분 늘리기" disabled={minutes >= MINUTES_MAX} onClick={() => pl.setN(minutes + 1)}>+</button>
          </span>
          <span className="pd-chips" role="group" aria-label="빠른 선택">
            {QUICK_MINUTES.map((m) => <button type="button" key={m} className="pd-chip" aria-pressed={minutes === m} onClick={() => pl.setN(m)}>{m}</button>)}
          </span>
          <button type="button" className="pd-ab" aria-label="추천" title={data?.itemsProblem ?? "추천"} disabled={!!data?.itemsProblem || !data?.items || pl.runs.length === 0} onClick={pl.recommendNow}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4.5" y="2.5" width="11" height="15" rx="2" /><path d="M7 5.5h6M7.5 9.5h.01M10 9.5h.01M12.5 9.5h.01M7.5 12.5h.01M10 12.5h.01M12.5 12.5h.01M7.5 15h.01M10 15h.01M12.5 15h.01" /></svg>
          </button>
        </div>
        {data?.itemsProblem && <p className="pd-err" role="status">{data.itemsProblem}</p>}
        {pl.showPlan && cards}
        {!pl.showPlan && rec && warn?.kind === "shortest-run" && <p className="pd-dim" role="status">{`가장 짧은 항목 ${warn.title} ${warn.minutes}분`}</p>}
        {pl.conflict && pl.error !== PIN_CONFLICT && <p className="pd-err" role="status">{PIN_CONFLICT}</p>}
        {!!pl.need && <p className="pd-err" role="status">{`최소 ${pl.need}분`}</p>}
        {rec && !pl.showPlan && !warn && !pl.conflict && pl.error !== PIN_CONFLICT && <p className="pd-dim" role="status">{`${minutes}분 안에 넣을 항목이 없습니다`}</p>}
        <div className="pd-dayact">
          {pl.revising && (
            <button type="button" className="pd-ab" aria-label="취소" title="취소" onClick={pl.cancelRevise}>
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.5 5.5l9 9M14.5 5.5l-9 9" /></svg>
            </button>
          )}
          {!pl.revising && pl.hasAnything && (
            <button type="button" className="pd-ab" aria-label={PLAN_TEXT.reset} title={PLAN_TEXT.reset} disabled={pl.confirming} onClick={pl.clear}>
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M8 6V4h4v2M6 6l.7 10h6.6L14 6" /></svg>
            </button>
          )}
          {pl.hasDraft && (
            <span className="pd-hint" title="반영 안 된 변경이 있어 확정할 수 없습니다" aria-label="반영 안 된 변경이 있어 확정할 수 없습니다">
              <svg className="pd-i" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7" /><path d="M10 6.5v4.2M10 13.3v.1" /></svg>
            </span>
          )}
          <button type="button" className={`pd-confirm pd-primary${pl.revising ? " pd-confirm-icon" : ""}`} aria-label={pl.revising ? "저장" : undefined} title={pl.revising ? "저장" : undefined} disabled={pl.confirming || pl.hasDraft || !pl.canSave} aria-busy={pl.confirming || undefined} onClick={pl.confirm}>
            {pl.confirming ? <Spinner /> : pl.revising ? <svg className="pd-i" viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 10.5l3.5 3.5 7.5-8" /></svg> : "확정"}
          </button>
        </div>
        {pl.error && <p className="pd-err" role="alert">{pl.error}</p>}
      </>
    );
  }
  // The panel expands downward (grid rows 0fr -> 1fr), so nothing jumps; closed, it is out of the tab order.
  const showAutoBoss = !!autoBoss && (!!stored || autoBoss.pending.length > 0 || autoBoss.status !== "off");
  const showPending = showAutoBoss && pendingOpen && autoBoss.pending.length > 0;
  return (
    <div className="pd-fold pd-dayfold" data-open={open ? "1" : undefined}>
      <div className="pd-dayhead">
        {header}
        {showAutoBoss && <AutoBossButtons autoBoss={autoBoss} pendingOpen={showPending} onTogglePending={() => setPendingOpen(!showPending)} />}
      </div>
      {showPending && <BossMeasurementList autoBoss={autoBoss} />}
      <div className="pd-dayx" data-open={open ? "1" : undefined} inert={!open} aria-hidden={!open}>
        <div className="pd-dayxin">
          <section id="pd-daypanel" className="pd-day" aria-label="오늘 계획">{body}</section>
        </div>
      </div>
    </div>
  );
}

function ClockIcon() {
  return <svg className="pd-i" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="6.5" /><path d="M10 6.5V10l2.5 1.5" /></svg>;
}

function PlusIcon() {
  return <svg className="pd-i" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 5v10M5 10h10" /></svg>;
}

const CAPTURE_STATUS = {
  off: { action: "전체 화면 공유", detail: "자동 측정 꺼짐" },
  connecting: { action: "자동 측정 연결 취소", detail: "화면 공유 연결 중" },
  watching: { action: "자동 측정 중지", detail: "자동 측정 중" },
  obscured: { action: "자동 측정 중지", detail: "화면 판독 대기 중" },
  error: { action: "전체 화면 공유", detail: "화면 공유 오류" },
};

const SCREEN_LABEL = { combat: "전투 중", reward: "보상방", transition: "전환 중", waiting: "인식 대기" };

function AutoBossButtons({ autoBoss, pendingOpen, onTogglePending }: {
  autoBoss: AutoBossPanel; pendingOpen: boolean; onTogglePending: () => void;
}) {
  const { action, detail } = CAPTURE_STATUS[autoBoss.status];
  const sharing = autoBoss.status === "watching" || autoBoss.status === "obscured";
  const recognition = autoBoss.recognition;
  const screen = SCREEN_LABEL[recognition?.phase ?? "waiting"];
  const bossTitle = autoBoss.manualTitle ?? (recognition?.boss && BOSS_NAMES[recognition.boss]);
  const visible = bossTitle ? `${bossTitle} · ${screen}` : screen;
  const status = sharing ? visible : detail;
  const announcement = autoBoss.message ? `${status}. ${autoBoss.message}` : status;
  return (
    <div className="pd-bosscapture" role="group" aria-label="보스 자동 측정">
      <button type="button" className="pd-ab pd-capturebtn" data-capture={autoBoss.status} aria-label={action}
        aria-describedby="pd-bosscapturestatus" title={`${action} · ${announcement}`} onClick={autoBoss.toggle}>
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <rect x="2.5" y="3.5" width="15" height="10.5" rx="1.7" />
          <path d="M7 17h6M10 14v3" />
          {autoBoss.status === "off" && <path d="m8.5 6.5 3.5 2.25-3.5 2.25z" />}
          {autoBoss.status === "connecting" && <path d="M7 8.8h.01M10 8.8h.01M13 8.8h.01" />}
          {autoBoss.status === "watching" && <rect x="8" y="6.8" width="4" height="4" rx=".4" />}
          {autoBoss.status === "obscured" && <path d="M8.4 6.8v4M11.6 6.8v4" />}
          {autoBoss.status === "error" && <path d="M10 6.4v2.9M10 11.3v.01" />}
        </svg>
      </button>
      {autoBoss.overlay && (
        <button type="button" className="pd-ab" aria-label="보스 측정 작은 창 열기" title="보스 측정 작은 창 열기"
          aria-disabled={autoBoss.overlay.active || autoBoss.overlay.opening}
          onClick={autoBoss.overlay.open}>
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <rect x="2.5" y="4" width="15" height="12" rx="1.5" />
            <rect x="9.5" y="9.5" width="5.5" height="4" rx=".5" />
          </svg>
        </button>
      )}
      {autoBoss.overlay?.error && <span role="status" className="pd-bossscreen">작은 창을 열지 못했어요</span>}
      <span className={sharing ? "pd-bossscreen" : "pd-dayvisuallyhidden"} role="status" id="pd-bosscapturestatus" aria-label={announcement}>
        {sharing ? <><span className="pd-bossname">{bossTitle ? `${bossTitle} · ` : ""}</span><span>{screen}</span>{autoBoss.message && <span className="pd-dayvisuallyhidden">. {autoBoss.message}</span>}</> : announcement}
      </span>
      {autoBoss.pending.length > 0 && (
        <button type="button" className="pd-ab pd-bosspendingbtn" aria-expanded={pendingOpen} aria-controls="pd-bosspending"
          aria-label={`연결 대기 ${autoBoss.pending.length}건`} title="연결 대기" onClick={onTogglePending}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="9" cy="9" r="6.3" /><path d="M9 5.5v3.8l2.2 1.3" /></svg>
          <span aria-hidden="true">{autoBoss.pending.length}</span>
        </button>
      )}
    </div>
  );
}

function BossMeasurementList({ autoBoss }: { autoBoss: AutoBossPanel }) {
  return (
    <section id="pd-bosspending" className="pd-bosspending" aria-label="연결 대기">
      <ul>
        {autoBoss.pending.map((result) => <BossMeasurementRow key={result.id} result={result} assign={autoBoss.assign}
          interact={autoBoss.interact} dismiss={autoBoss.dismiss} />)}
      </ul>
    </section>
  );
}

function BossMeasurementRow({ result, assign, interact, dismiss }: {
  result: AutoBossPanel["pending"][number]; assign: AutoBossPanel["assign"];
  interact: AutoBossPanel["interact"]; dismiss: AutoBossPanel["dismiss"];
}) {
  const [editedTime, setEditedTime] = useState<string>();
  const [characterId, setCharacterId] = useState("");
  const [todoId, setTodoId] = useState("");
  const duration = editedTime ?? formatBossDuration(result.seconds);
  const validTime = parseBossDuration(duration, result.boss) !== undefined;
  const characters = new Map(result.options.map(({ characterId, character }) => [characterId, character]));
  const bosses = result.options.filter((option) => option.characterId === characterId);
  const selected = bosses.some((option) => option.todoId === todoId) ? todoId : "";
  const label = result.title ?? "보스 미확인";
  const sameBoss = result.title && result.options.every((option) => option.title === result.options[0]?.title);
  const image = sameBoss && result.options.find((option) => option.imageUrl)?.imageUrl;
  return (
    <li>
      <form className="pd-bossassign" aria-label={label} onFocus={() => interact(result.id)} onSubmit={(event) => {
        event.preventDefault();
        if (selected && validTime) assign(result.id, selected, duration);
      }}>
        <div className="pd-bossresult">
          {image ? <img src={image} alt="" className="pd-bossresultimg" /> : <ClockIcon />}
          <input className="pd-bossduration" aria-label="소요 시간 (분:초)" title="분:초" aria-invalid={!validTime}
            value={duration} onChange={(event) => setEditedTime(event.target.value)} size={5} maxLength={5} />
          <span>{result.estimated ? "추정" : label}</span>
        </div>
        {result.title && result.options.length > 0 ? <div className="pd-bosschoices">
          {result.options.map((option) => {
            const name = `${option.character}, ${option.title}`;
            return (
              <button type="button" className="pd-bosschoice" key={option.todoId} title={name} aria-label={`${name}에 ${duration} 연결`}
                onClick={() => assign(result.id, option.todoId, duration)} disabled={!validTime}>
                {!sameBoss && option.imageUrl && <img src={option.imageUrl} alt="" className="pd-bossresultimg" />}
                <CharacterFace name={option.character} />
                <span>{sameBoss ? option.character : `${option.character} · ${option.title}`}</span>
              </button>
            );
          })}
        </div> : <div className="pd-bosschoices">
          <select aria-label="연결할 캐릭터" value={characters.has(characterId) ? characterId : ""}
            onChange={(event) => { setCharacterId(event.target.value); setTodoId(""); }} disabled={characters.size === 0}>
            <option value="">{characters.size ? "캐릭터" : "연결할 보스 없음"}</option>
            {[...characters].map(([id, name]) => <option value={id} key={id}>{name}</option>)}
          </select>
          <select aria-label="연결할 보스" value={selected} onChange={(event) => setTodoId(event.target.value)} disabled={!bosses.length}>
            <option value="">보스</option>
            {bosses.map((boss) => <option value={boss.todoId} key={boss.todoId}>{boss.title}</option>)}
          </select>
          <button type="submit" className="pd-bosslink" disabled={!selected || !validTime}>연결</button>
        </div>}
      </form>
      <button type="button" className="pd-ab pd-bossdismiss" aria-label={`${label} 연결 대기에서 지우기`} title="지우기" onClick={() => dismiss(result.id)}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m6 6 8 8m0-8-8 8" /></svg>
      </button>
    </li>
  );
}

function SnapshotTile({ pick, kind, imageUrl, orphan = false }: { pick: DayPlanPick; kind: "boss" | "mission"; imageUrl: string | null; orphan?: boolean }) {
  const done = pickDone(pick, undefined);
  const unit = Math.round(pick.planned_minutes / pick.planned_units);
  return (
    <BossCell
      title={pick.title} label={`${pick.title}, ${unit}분, 계획 ${pick.planned_units}회${done ? ", 완료" : ""}${orphan ? ", 원래 항목 없음" : ""}`}
      kind={kind} monthly={false} locked done={done} pickNo={pick.position} planDone={done}
      minutes={unit} times={pick.planned_units > 1 ? pick.planned_units : undefined}
      doping={pick.doping} imageUrl={imageUrl} reward={null} onClick={() => {}}
    />
  );
}

function TimerPill({ title, timer, plannedMinutes, canStart, onToggle, onReset }: {
  title: string; timer: Stopwatch | undefined; plannedMinutes: number; canStart: boolean; onToggle: () => void; onReset: () => void;
}) {
  const [now, setNow] = useState(0);
  const running = timer?.status === "running";
  useEffect(() => {
    if (!running) return;
    const tick = () => setNow(Date.now());
    tick();
    const id = setInterval(tick, 200);
    return () => clearInterval(id);
  }, [running]);

  const { time, tone } = stopwatchView(timer, Math.max(now, timer?.changedAt ?? 0), plannedMinutes);
  const finished = timer?.status === "finished";
  const action = running ? "일시정지" : timer?.status === "paused" ? "계속" : "시작";
  const status = { idle: "시작 전", running: "측정 중", late: "계획 시간 초과", paused: "일시정지", finished: "측정 완료", "finished-late": "측정 완료, 계획 시간 초과" }[tone];
  return (
    <div className="pd-timer" data-tone={tone} role="group" aria-label={`${title} 타이머, ${status}`}>
      {finished ? <span className="pd-timerbtn"><span className="pd-timervalue">{time}</span></span> :
        <button type="button" className="pd-timerbtn" aria-pressed={running} aria-label={`${title} 타이머 ${action}`} title={action} disabled={!running && !canStart} onClick={onToggle}>
          <span className="pd-timervalue">{time}</span>
        </button>}
      <button type="button" aria-label={`${title} 타이머 초기화`} title="초기화" disabled={!timer} onClick={onReset}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 5v4h4M4.4 8.7a6 6 0 1 1-.1 3.1" /></svg>
      </button>
    </div>
  );
}
