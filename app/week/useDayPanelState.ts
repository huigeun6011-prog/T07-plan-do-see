import { useEffect, useMemo, useRef, useState } from "react";
import type { DayPlanDetail, DayPlanPick } from "../../db/day-plan";
import { arrange, arrangeWithMustDos, recommendWithMustDos, type Plan } from "../../lib/day-planner";
import { recommendationBudgetUsed } from "../../lib/day-planner/recommend";
import type { DopingItem } from "../../lib/doping-items";
import { activePins, candidateCharacters, narrowByCharacter, runsForRecommendation, setPin as pinTo, tapListPin, type Pins } from "../../lib/ui/day-narrow";
import { keepRecommendation, planAvailability, buildDayRuns, remainingMustDos, remainingRevisionPicks, keepRevisionOrder, pickDone, confirmPayload, cyclePick, picksFromPlan, planOrder, runsFromPicks, segmentsFromPicks, storedPickState, tapMeaning, type Picks, moveDaySegments, reorderedDayPicks, unitsDoneToday } from "../../lib/ui/day";
import { koMessage } from "../../lib/ui/messages";
import { remainingUnits } from "../../lib/week-logic";
import { apiRequest } from "../../lib/ui/api-client";
import type { WeekData, WeekTodo } from "./types";
import type { PickMode } from "./WeekView";

export type DayLoad = { items: DopingItem[] | null; itemsProblem: string | null; stored: DayPlanDetail | null; today: string };

export const MINUTES_MIN = 1;
export const MINUTES_MAX = 1440;
const MINUTES_DEFAULT = 60;
export const PIN_CONFLICT = "고정 순서가 맞지 않습니다";
const NO_DOPING_ITEMS: DopingItem[] = [];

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
  const [error, setError] = useState<string | { requiredMinutes: number } | null>(null);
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
    if (kept) {
      const required = Math.ceil(recommendationBudgetUsed(kept));
      return { plan: kept, need: required > minutes ? required : null, conflict: false };
    }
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
      const result = await apiRequest<{ stored: DayPlanDetail; conflict: boolean }>("/api/day-plan/order", "PUT", {
        today: data.today, expectedVersionId: stored.plan.id, order: pendingOrder.map((pick) => pick.todo_id),
      }, "서버에 연결하지 못했습니다");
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

  const setN = (n: number) => {
    setMinutes(Math.min(MINUTES_MAX, Math.max(MINUTES_MIN, Math.round(n) || MINUTES_MIN)));
    if (error && typeof error !== "string") setError(null);
  };
  const recommendNow = () => {
    const r = recommendWithMustDos(runsForRecommendation(runs, only, active), items, minutes, active, monthly);
    if (!r.ok) {
      if ("pinConflict" in r) setError(PIN_CONFLICT);
      else if ("requiredMinutes" in r) setError({ requiredMinutes: r.requiredMinutes });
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
        ? await apiRequest<{ stored: DayPlanDetail; conflict: boolean }>("/api/day-plan", "PUT", {
          ...payload, today: data?.today, expectedVersionId: stored.plan.id,
        }, "서버에 연결하지 못했습니다")
        : await apiRequest<{ stored: DayPlanDetail; alreadyConfirmed: boolean }>(
          "/api/day-plan", "POST", payload, "서버에 연결하지 못했습니다",
        );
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
  const message = error && typeof error !== "string" ? `추천 최소 ${Math.ceil(error.requiredMinutes)}분` : error;
  return { runs, monthly, todoById, names, items, stored, displayedPicks, pendingOrder, move, saveOrder, resetOrder: () => setSavedOrder(undefined), minutes, setN, rec, plan, need, conflict, showPlan, canSave, confirming, error: message, hasDraft, recommendNow, confirm, pickMode, characters, only, setOnly, pins: active, revising, startRevise, cancelRevise, clear, hasAnything };
}
export type DayPlanner = ReturnType<typeof useDayPlanner>;

export function useDayHistory(data: DayLoad | null, storedId: string | undefined) {
  const [selected, setSelected] = useState<string | null>(null);
  const [history, setHistory] = useState<DayPlanDetail[] | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyError, setHistoryError] = useState(false);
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
      const r = await apiRequest<{ history: DayPlanDetail[] }>(`/api/day-plan/history?today=${encodeURIComponent(data.today)}`);
      if (currentId.current !== asked) return;
      if (r.ok) setHistory(r.history); else setHistoryError(true);
    } catch { if (currentId.current === asked) setHistoryError(true); } finally { if (currentId.current === asked) loadingHistory.current = false; }
  };
  return { selected, setSelected, history, historyOpen, historyError, toggleHistory };
}
