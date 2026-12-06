"use client";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { CatalogRow } from "../../lib/catalog";
import { applyChanges } from "../../lib/ui/apply-client";
import { afterApply, changeCount, dropStaleTodos, emptyDraft, normalizeDraft, toChanges, type Draft, type Keyed } from "../../lib/ui/draft";
import { createRequestTokens } from "../../lib/ui/request-token";
import { canApply, discardScope, leaveAfter, leaveCount, nextFocusIndex, shouldAskLeave, type LeaveChoice } from "../../lib/ui/leave";
import { describeFailure, type Failure } from "../../lib/ui/apply-result";
import { koMessage } from "../../lib/ui/messages";
import { applyDraftToWeek, baselineOf } from "../../lib/ui/week-draft";
import { modeOnPop, shouldRefreshOnSwitch, switchTo, type Mode } from "../../lib/ui/mode";
import { Shell } from "../components/Shell";
import { JobsContext } from "../components/CharacterFace";
import type { JobRow } from "../../lib/ui/jobs";
import type { RegistrationData } from "../register/types";
import { allCharacterColors } from "../../lib/ui/summary-chart";
import { draftProblem, entriesOf, ownersOf } from "../../lib/ui/edit-model";
import { finishStopwatch, toggleStopwatch, type Stopwatch } from "../../lib/ui/exec";
import { automaticTarget, BOSS_NAMES, canAttachBossMeasurement, formatBossDuration, manualBossTargets, parseBossDuration, stageBossMeasurement, type BossMeasurement, type BossTarget } from "../../lib/ui/auto-boss-measurement";
import { capturePlanScopes, chooseOverlaySubject, matchingOverlayChoice, plannedOverlayTargets, recognizedCharacter, resolveCaptureTarget, type OverlayChoice, type OverlaySubject } from "../../lib/ui/capture-overlay";
import { periodFor, todaySeoul } from "../../lib/time";
import { CaptureOverlay } from "./CaptureOverlay";
import { useAutoBossCapture } from "./useAutoBossCapture";
import { useCapturePictureInPicture } from "./useCapturePictureInPicture";
import { Spinner } from "../components/Spinner";
import { SignOutButton } from "../auth/SignOutButton";
import { DayPanel, useDayPlanner, type DayLoad } from "./DayPanel";
import { loadDayAction } from "./day-actions";
import { loadRetroBellAction } from "./retro-actions";
import { RetroOverlayView } from "./RetroOverlay";
import type { RetroBell } from "../../lib/ui/retro";
import { EditView } from "./EditView";
import { useDraft } from "./useDraft";
import { WeekView } from "./WeekView";
import type { WeekData } from "./types";

const TOAST_MS = 3000;

// One screen, two modes. Nothing is sent until `반영`; every change waits in the draft.
export function HomeScreen({ owner, week, reg, catalog, icons, jobs, edit: editProp, day: dayProp = false }: { owner: string; week: WeekData; reg: RegistrationData; catalog: CatalogRow[]; icons: Record<string, string>; jobs: JobRow[]; edit: boolean; day?: boolean }) {
  const router = useRouter();
  // The mode is client state: the URL only gives its first value (and follows back/forward).
  const [mode, setMode] = useState<Mode>(editProp ? "edit" : "view");
  const edit = mode === "edit";
  // The retro bell loads after the first paint: a dot while the last closed week is undecided.
  const [bell, setBell] = useState<RetroBell | null>(null);
  const [retroOpen, setRetroOpen] = useState(false);
  const retroOpener = useRef<HTMLElement | null>(null);
  const bellFetched = useRef(false);
  const bellRequests = useRef(createRequestTokens());
  useEffect(() => {
    if (bellFetched.current) return;
    bellFetched.current = true;
    const token = bellRequests.current.begin();
    void loadRetroBellAction().then((r) => {
      if (r.ok && bellRequests.current.isCurrent(token)) setBell(r.bell);
    }).catch(() => {});
  }, []);
  const openRetro = () => { retroOpener.current = document.activeElement as HTMLElement | null; setRetroOpen(true); };
  const closeRetro = () => { setRetroOpen(false); retroOpener.current?.focus(); };
  // The day panel's own data (doping table, today's stored plan) is fetched AFTER the home has rendered, once: the home gets no blocking extra round trip.
  const [dayData, setDayData] = useState<DayLoad | null>(null);
  const [dayLoading, setDayLoading] = useState(false);
  const [dayOpen, setDayOpen] = useState(dayProp && !editProp); // old `/?day=1` links open it expanded
  const dayFetched = useRef(false);
  const fetchDay = () => loadDayAction().then((r) => {
    if (!r.ok) throw new Error("day lookup failed");
    setDayData({ items: r.items, itemsProblem: r.itemsProblem, stored: r.stored, today: r.today });
  });
  const [dayFailed, setDayFailed] = useState(false); // the lookup of today's plan failed: the panel must not look like "no plan yet"
  const loadDay = () => {
    setDayLoading(true);
    setDayFailed(false);
    fetchDay().catch(() => setDayFailed(true)).finally(() => setDayLoading(false));
  };
  useEffect(() => {
    if (mode !== "view" || dayFetched.current) return;
    dayFetched.current = true;
    loadDay();
  }, [mode]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const pop = () => setMode((m) => modeOnPop(location.pathname, location.search, m));
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);
  // pushState (not replaceState): every switch is a history entry, as the links were. Next patches it and keeps its router in step.
  const goMode = (next: Mode) => {
    const url = switchTo(mode, next);
    if (!url) return;
    window.history.pushState(null, "", url);
    setMode(next);
    if (shouldRefreshOnSwitch(mode, next)) router.refresh(); // background: the screen has already switched
  };
  const { draft, setDraft, restored, getDraft } = useDraft(owner);
  // The baseline also knows today's stored plan and its saved reasons (for the `pick.miss` changes).
  const base = useMemo(() => {
    const b = baselineOf(week, reg);
    const st = dayData?.stored;
    return st ? { ...b, day: { planId: st.plan.id, miss: Object.fromEntries(st.picks.map((p) => [p.todo_id, p.miss_reason])) } } : b;
  }, [week, reg, dayData]);
  const setD = (f: (d: Draft) => Draft) => setDraft((d) => normalizeDraft(f(d), base));
  const view = useMemo(() => applyDraftToWeek(week, draft), [week, draft]);
  const rank = useMemo(() => new Map(reg.characters.flatMap((g) => g.entries).map((e, i) => [e.root_id, i] as const)), [reg]); // saved entry order
  const colors = useMemo(() => allCharacterColors(reg.characters.map((g) => g.character)), [reg]);
  const count = changeCount(draft, base);
  const problem = draftProblem(draft, reg, catalog);
  const planner = useDayPlanner(view, dayData, count > 0, (d) => setDayData((cur) => ({ items: cur?.items ?? null, itemsProblem: cur?.itemsProblem ?? null, today: cur?.today ?? "", stored: d })));
  const [stopwatches, setStopwatches] = useState<ReadonlyMap<string, Stopwatch>>(() => new Map());
  const stopwatchesRef = useRef(stopwatches);
  const changeStopwatches = (update: (current: ReadonlyMap<string, Stopwatch>) => ReadonlyMap<string, Stopwatch>) => {
    const next = update(stopwatchesRef.current);
    stopwatchesRef.current = next;
    setStopwatches(next);
  };
  const timerKey = (id: string) => `${dayData?.stored?.plan.root_id}:${base.today}:${id}`;
  const timers = {
    get: (id: string) => stopwatches.get(timerKey(id)),
    toggle: (id: string) => {
      const key = timerKey(id);
      const now = Date.now();
      changeStopwatches((cur) => new Map(cur).set(key, toggleStopwatch(cur.get(key), now)));
    },
    reset: (id: string) => {
      const key = timerKey(id);
      changeStopwatches((cur) => {
        const next = new Map(cur);
        next.delete(key);
        return next;
      });
    },
  };
  const finishTiming = (id: string) => {
    const key = timerKey(id);
    const result = finishStopwatch(stopwatchesRef.current.get(key), Date.now());
    if (!result) return undefined;
    if (result.timer !== stopwatchesRef.current.get(key)) changeStopwatches((cur) => new Map(cur).set(key, result.timer));
    return result.patch;
  };
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false); // a screenshot is being read: locked like during `반영`
  const tokens = useRef(createRequestTokens()).current;
  const locked = busy || reading;
  const [bossPending, setBossPending] = useState<(BossMeasurement & { scope: string })[]>([]);
  const [outsideBosses, setOutsideBosses] = useState<(BossTarget & { day: string })[]>([]);
  const bossResultState = useRef(new Map<string, "pending" | "interacting" | "closed">());
  const [clockDay, setClockDay] = useState(base.today);
  useEffect(() => {
    const sync = () => setClockDay(todaySeoul(new Date()));
    sync();
    const now = new Date();
    const midnight = setTimeout(sync, periodFor("daily", now).endsAt.getTime() - now.getTime());
    window.addEventListener("focus", sync);
    return () => {
      clearTimeout(midnight);
      window.removeEventListener("focus", sync);
    };
  }, [base.today]);
  const storedPlan = dayData?.stored;
  const scopes = storedPlan && dayData.today === base.today && clockDay === base.today
    ? capturePlanScopes(owner, base.today, storedPlan.plan) : undefined;
  const pendingScope = scopes?.pending;
  const captureScope = edit ? null : scopes?.encounter ?? null;
  const pip = useCapturePictureInPicture(captureScope);
  const overlayChoice = useRef<OverlayChoice | undefined>(undefined);
  const [manualChoice, setManualChoice] = useState<OverlayChoice>();
  const changeOverlayChoice = (choice?: OverlayChoice) => {
    overlayChoice.current = choice;
    setManualChoice(choice);
  };
  const [menu, setMenu] = useState<{ mount: HTMLElement; subject?: OverlaySubject }>();
  useLayoutEffect(() => { setMenu(undefined); }, [pip.mount]);
  const targets = useMemo<BossTarget[]>(() => [view.weekly, view.monthly].flatMap((period) =>
    period.groups.flatMap(({ character, bosses }) => bosses.map((todo) => ({
      todoId: todo.id, title: todo.title, character: character.name,
      characterId: character.id, imageUrl: todo.bossImageUrl,
    })))), [view]);
  const attachMeasurement = (measurement: BossMeasurement, target: BossTarget) => {
    const todo = planner.todoById.get(target.todoId);
    if (!captureScope || todaySeoul(new Date()) !== base.today || locked || !todo) return false;
    const key = timerKey(todo.id);
    const staged = stageBossMeasurement(getDraft(), base, todo, measurement, stopwatchesRef.current.get(key));
    if (!staged) return false;
    setD(() => staged.draft);
    changeStopwatches((cur) => new Map(cur).set(key, staged.timer));
    if (!dayData?.stored?.picks.some((pick) => pick.todo_id === target.todoId)) {
      setOutsideBosses((current) => current.some((item) => item.day === base.today && item.todoId === target.todoId)
        ? current : [...current, { ...target, day: base.today }]);
    }
    return true;
  };
  const measurementKey = (id: string) => `${pendingScope}:${id}`;
  const dismissMeasurement = (id: string) => {
    bossResultState.current.set(measurementKey(id), "closed");
    setBossPending((current) => current.filter((item) => item.scope !== pendingScope || item.id !== id));
  };
  const interactWithMeasurement = (id: string) => {
    const key = measurementKey(id);
    if (bossResultState.current.get(key) === "pending") bossResultState.current.set(key, "interacting");
  };
  const capture = useAutoBossCapture(captureScope, (measurement, encounterId) => {
    if (!captureScope || !pendingScope || todaySeoul(new Date()) !== base.today) return;
    const key = measurementKey(measurement.id);
    const state = bossResultState.current.get(key);
    if (state === "closed") return;
    const choice = matchingOverlayChoice(overlayChoice.current, captureScope, encounterId);
    const target = resolveCaptureTarget(measurement, targets, choice);
    // A recognized reward can upgrade a pending result. Keep any row the
    // user is already editing, and never reopen a dismissed or linked result.
    if (state !== "interacting" && target && attachMeasurement(measurement, target)) {
      dismissMeasurement(measurement.id);
      return;
    }
    const pending = { ...measurement, scope: pendingScope };
    if (!state) bossResultState.current.set(key, "pending");
    setBossPending((current) => state
      ? current.map((item) => item.scope === pendingScope && item.id === measurement.id ? pending : item)
      : [...current, pending]);
  }, dismissMeasurement);
  const pendingToday = bossPending.filter((item) => item.scope === pendingScope);
  const assignMeasurement = (id: string, todoId: string, duration: string) => {
    if (bossResultState.current.get(measurementKey(id)) === "closed") return;
    const measurement = pendingToday.find((item) => item.id === id);
    const seconds = parseBossDuration(duration, measurement?.boss);
    if (!measurement || seconds === undefined) return;
    const target = manualBossTargets(measurement, targets).find((candidate) => candidate.todoId === todoId);
    if (!target || !attachMeasurement({ ...measurement, seconds }, target)) return;
    dismissMeasurement(id);
  };
  const sharing = capture.status === "watching" || capture.status === "obscured";
  const combat = capture.status === "watching" ? capture.encounter?.combatId : undefined;
  const pinnedMenu = pip.mount && menu?.mount === pip.mount ? menu : undefined;
  const subject = pinnedMenu && !pinnedMenu.subject ? undefined
    : chooseOverlaySubject(pinnedMenu?.subject, combat, pendingToday.map(({ id }) => id));
  const reviewing = subject?.kind === "result" ? pendingToday.find(({ id }) => id === subject.id) : undefined;
  const manualTarget = matchingOverlayChoice(manualChoice, captureScope, capture.encounter?.id);
  const recognizedBoss = reviewing ? reviewing.boss : capture.recognition?.boss;
  const characterHint = recognizedCharacter(recognizedBoss,
    reviewing ? reviewing.difficulty : capture.encounter?.difficulty, targets);
  const eligible = (id: string) => canAttachBossMeasurement(getDraft(), base, id, stopwatchesRef.current.get(timerKey(id)));
  const planned = pip.mount && !locked && captureScope
    ? plannedOverlayTargets(storedPlan?.picks.map((pick) => pick.todo_id) ?? [], targets, eligible) : [];
  const options = reviewing ? manualBossTargets(reviewing, planned)
    : subject?.kind === "combat" ? planned.filter((target) => !characterHint || target.characterId === characterHint.characterId)
      : [];
  const difficulty = capture.encounter?.difficulty;
  const automaticSelection = !reviewing && recognizedBoss && difficulty
    ? automaticTarget(manualBossTargets({ boss: recognizedBoss, difficulty }, planned)) : undefined;
  const displayedTarget = reviewing ? undefined : manualTarget ?? automaticSelection;
  const selectOverlayTarget = (id: string) => {
    if (!captureScope || locked || todaySeoul(new Date()) !== base.today || !eligible(id)) return;
    const target = options.find((option) => option.todoId === id);
    if (!target || !subject) return;
    if (reviewing) assignMeasurement(reviewing.id, id, formatBossDuration(reviewing.seconds));
    else if (capture.isCurrentCombat(subject.id)) changeOverlayChoice({ scope: captureScope, encounterId: subject.id, target });
  };
  const overlay = pip.mount && captureScope ? createPortal(
    <CaptureOverlay
      character={displayedTarget?.character ?? characterHint?.character}
      bossTitle={displayedTarget?.title ?? (recognizedBoss && BOSS_NAMES[recognizedBoss])}
      state={!sharing ? "off" : reviewing ? "review"
        : capture.status === "obscured" || (capture.recognition?.phase === "combat" && !recognizedBoss && !manualTarget) ? "unknown"
        : capture.recognition?.phase === "waiting" || !capture.recognition ? "idle" : capture.recognition.phase}
      manual={!reviewing && !!manualTarget}
      canStop={sharing || capture.status === "connecting"}
      options={options.map(({ todoId, title, character }) => ({ id: todoId, title, character }))}
      selectedId={displayedTarget?.todoId}
      pendingText={reviewing ? `${formatBossDuration(reviewing.seconds)} · ${reviewing.estimated ? "추정" : "확인 필요"}` : undefined}
      onSelect={selectOverlayTarget}
      onAuto={() => changeOverlayChoice()}
      onStop={() => { capture.stop(); changeOverlayChoice(); }}
      onExpandedChange={(expanded) => {
        pip.resize(expanded);
        setMenu(expanded && pip.mount ? { mount: pip.mount, subject } : undefined);
        if (expanded && reviewing && options.length) interactWithMeasurement(reviewing.id);
      }}
    />, pip.mount) : null;
  const autoBoss = {
    ...capture,
    manualTitle: manualTarget?.title,
    overlay: pip.supported && captureScope && (sharing || pip.mount || pip.opening)
      ? { open: pip.open, active: !!pip.mount, opening: pip.opening, error: pip.error } : undefined,
    pending: pendingToday.map((item) => ({
      id: item.id, boss: item.boss, seconds: item.seconds, title: item.boss && BOSS_NAMES[item.boss], estimated: item.estimated,
      options: manualBossTargets(item, targets).filter((target) => !locked
        && canAttachBossMeasurement(draft, base, target.todoId, stopwatches.get(timerKey(target.todoId)))),
    })),
    outside: outsideBosses.filter((item) => item.day === base.today
      && !dayData?.stored?.picks.some((pick) => pick.todo_id === item.todoId)
      && targets.some((target) => target.todoId === item.todoId)),
    assign: assignMeasurement,
    interact: interactWithMeasurement,
    dismiss: dismissMeasurement,
  };

  const reader = useMemo(() => ({ begin: () => { setReading(true); return tokens.begin(); }, isCurrent: tokens.isCurrent, end: () => setReading(false) }), [tokens]);
  useEffect(() => () => tokens.cancel(), [tokens]); // unmounted: a late result is discarded
  useEffect(() => { tokens.cancel(); }, [edit, tokens]); // the mode changed: so is the draft's context
  useEffect(() => { // no navigation while reading
    if (!reading) return;
    const stop = (ev: MouseEvent) => { if ((ev.target as Element).closest?.(".pd-modesw a")) { ev.preventDefault(); ev.stopPropagation(); } };
    document.addEventListener("click", stop, true);
    return () => document.removeEventListener("click", stop, true);
  }, [reading]);
  const [toast, setToast] = useState<string | null>(null);
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [failures, setFailures] = useState<Failure[]>([]);
  const keepFailures = useRef(false); // the draft change made by apply itself must not clear the failure list

  useEffect(() => { // the success message goes away by itself
    if (toast !== "반영했습니다") return;
    const t = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => { // any later edit clears the failure list
    if (keepFailures.current) { keepFailures.current = false; return; }
    setFailures([]);
  }, [draft]);

  useEffect(() => {
    if (!count) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [count]);

  async function apply(): Promise<boolean> {
    const keyed = toChanges(draft, base);
    if (!keyed.length || locked || problem) return false; // the same check as the bottom button
    setBusy(true);
    setToast(null);
    const r = await applyChanges(keyed.map((k) => k.change));
    setBusy(false);
    if (!r.ok) {
      setFailures([{ key: "all", label: "", reason: koMessage(undefined, r.message) }]);
      router.refresh();
      return false;
    }
    const done: Keyed[] = [];
    const ids: Record<string, string> = {};
    const fails: Record<string, string> = {};
    const list: Failure[] = [];
    const owners = ownersOf(reg, draft);
    const ctx = {
      charName: (id: string) => owners.find((o) => o.id === id)?.name ?? "?",
      entry: (id: string) => { for (const o of owners) { const e = entriesOf(reg, draft, o.id).find((x) => x.id === id); if (e) return { owner: o.name, fields: e.fields }; } return undefined; },
    };
    for (const res of r.data.results) {
      const k = keyed[res.index];
      if (!k) continue;
      if (res.ok) {
        done.push(k);
        const c = k.change;
        if (res.id && "tempId" in c) ids[c.tempId] = res.id;
      } else {
        const f = describeFailure(k.key, k.change, res.message, ctx);
        fails[k.key.slice(k.key.indexOf(":") + 1)] = f.reason;
        list.push(f);
      }
    }
    setFailed(fails);
    keepFailures.current = true;
    setFailures(list);
    setDraft((d) => afterApply(d, done, ids, base));
    const bad = Object.keys(fails).length;
    setToast(bad ? null : "반영했습니다");
    router.refresh();
    if (dayData?.stored) void fetchDay().catch(() => {}); // the saved reasons and times come back with the stored plan
    return bad === 0;
  }

  // Leaving a mode with unapplied changes OF THAT MODE: ask first (Home checks and edit changes are asked separately).
  const [asking, setAsking] = useState<Mode | null>(null); // the mode to go to once the human has chosen
  const leaving = leaveCount(mode, toChanges(draft, base).map((k) => k.key));
  const go = (next: Mode) => {
    if (next === mode) return;
    if (shouldAskLeave(leaving)) { opener.current = document.activeElement as HTMLElement | null; setAsking(next); } else goMode(next);
  };
  const modal = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => { // the dialog: Escape = keep editing, Tab stays inside, focus goes back to the link that opened it
    if (asking === null) return;
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); setAsking(null); }
      else if (ev.key === "Tab") {
        const btns = [...(modal.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
        ev.preventDefault();
        btns[nextFocusIndex(btns.indexOf(document.activeElement as HTMLButtonElement), btns.length, ev.shiftKey)]?.focus();
      }
    };
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("keydown", key, true); opener.current?.focus(); };
  }, [asking !== null]); // eslint-disable-line react-hooks/exhaustive-deps
  async function choose(c: LeaveChoice) {
    const target = asking;
    if (!target || (c === "apply" && !canApply(locked, leaving, problem))) return; // the reason is shown in the dialog
    setAsking(null);
    const ok = c === "apply" ? await apply() : undefined;
    if (c === "discard") { tokens.cancel(); setDraft((d) => discardScope(d, mode)); setFailed({}); setToast(null); }
    if (leaveAfter(c, ok) === "leave") goMode(target);
  }

  const barOn = count > 0 || busy;
  const lastCount = useRef(0); // keep the last number on screen while the bar fades out
  if (count > 0) lastCount.current = count;
  const revert = () => { tokens.cancel(); setDraft(emptyDraft()); setFailed({}); setToast(null); };
  const [staleNote, setStaleNote] = useState(0);
  useEffect(() => { // a restored draft: earlier days' checks are dropped (and said so), the rest is normalized
    if (!restored) return;
    setStaleNote(dropStaleTodos(restored, base.today).dropped);
    setDraft((d) => normalizeDraft(d, base));
  }, [restored]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <JobsContext.Provider value={jobs}>
    {overlay}
    <Shell wide mode={mode} onMode={go} retro={{ dot: !!bell?.undecided, onOpen: openRetro }} accountControl={<SignOutButton />}>
      {staleNote > 0 && (
        <p className="pd-banner" role="status">지난 날짜의 체크 {staleNote}개는 버렸습니다. <button type="button" className="pd-link2" onClick={() => setStaleNote(0)}>확인</button></p>
      )}
      <div className="pd-busyw" inert={locked}>{/* nothing can be edited while a request is in flight */}
        {edit ? (
          <EditView reg={reg} base={base} draft={draft} setDraft={setD} catalog={catalog} icons={icons} failed={failed} reader={reader} />
        ) : (
          <WeekView
            data={view} edits={{ base, setDraft: setD, failed, finishTiming }} colors={colors} rank={rank} onEdit={() => go("edit")} pick={planner.pickMode(dayOpen)}
            panel={(ctx) => <DayPanel icons={icons} planner={planner} data={dayData} loading={dayLoading} failed={dayFailed} onRetry={loadDay} open={dayOpen} onToggle={() => setDayOpen((o) => !o)} colors={colors} ctx={ctx} timers={timers} autoBoss={autoBoss} />}
          />
        )}
      </div>
      {retroOpen && (
        <RetroOverlayView icons={icons} colors={colors} locked={busy || reading} onClose={closeRetro} onLatest={(latest) => {
          bellRequests.current.cancel();
          setBell(latest);
        }} onDecided={(planId) => {
          setBell((b) => (b && b.planId === planId ? { ...b, undecided: false } : b));
          closeRetro();
          router.refresh(); // the registered minutes may have changed
        }} />
      )}
      {asking !== null && (
        <div className="pd-modalbg" onClick={() => setAsking(null)}>
          <div className="pd-modal" ref={modal} role="dialog" aria-modal="true" aria-label="반영 안 된 변경" onClick={(e) => e.stopPropagation()}>
            <p>반영 안 된 변경 {leaving}개</p>
            <button type="button" className="pd-primary" autoFocus disabled={!canApply(locked, leaving, problem)} onClick={() => choose("apply")}>반영하고 나가기</button>
            {problem && <p className="pd-err" role="status">{problem}</p>}
            <button type="button" disabled={locked} onClick={() => choose("discard")}>버리고 나가기</button>
            <button type="button" onClick={() => setAsking(null)}>계속 수정</button>
          </div>
        </div>
      )}
      {failures.length > 0 && (
        <div className="pd-fail" role="alert">
          <button type="button" className="pd-failx" aria-label="닫기" title="닫기" onClick={() => setFailures([])}>×</button>
          <p>반영하지 못했습니다</p>
          <ul>{failures.map((f) => <li key={f.key}>{f.label ? `${f.label}: ` : ""}{f.reason}</li>)}</ul>
        </div>
      )}
      {toast && <p className="pd-toast" role="status">{toast}</p>}
        <div className="pd-applybar" role="region" aria-label="변경 사항" data-on={barOn ? "1" : "0"} aria-hidden={!barOn} inert={!barOn}>
          <span className="pd-applycount">변경 {count || lastCount.current}개</span>
          <span className="pd-applyhint">{problem ?? "이 브라우저에 임시 저장됨"}</span>
          <button type="button" className="pd-ab" aria-label="되돌리기" title="되돌리기" onClick={revert} disabled={locked}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 5L4 8l3 3M4 8h8a4 4 0 010 8H9" /></svg>
          </button>
          <button type="button" className="pd-ab pd-primary" aria-label={busy ? "반영 중" : "반영"} title={busy ? "반영 중" : "반영"} aria-busy={busy || undefined} onClick={apply} disabled={!canApply(locked, count, problem)}>
            {busy ? <Spinner /> : <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10.5l4 4 8-9" /></svg>}
          </button>
        </div>
    </Shell>
    </JobsContext.Provider>
  );
}
