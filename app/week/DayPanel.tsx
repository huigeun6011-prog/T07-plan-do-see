"use client";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { bossImageUrl } from "../../lib/boss-icons";
import { CharacterFace } from "../components/CharacterFace";
import { buildDayRuns, chipText, pickDone, plannedMesoPerUnit, segmentsFromPicks } from "../../lib/ui/day";
import { earlierPicks, outsideBosses, plannedTodoIds } from "../../lib/ui/day-cards";
import type { DayPlanPick } from "../../db/day-plan";
import type { WeekData } from "./types";
import { formatMesoOk } from "../../lib/ui/meso";
import { BOSS_NAMES, formatBossDuration, parseBossDuration, type Boss, type BossTarget } from "../../lib/ui/auto-boss-measurement";
import type { ScreenRecognition } from "../../lib/ui/auto-boss-screen";
import { Spinner } from "../components/Spinner";
import { stopwatchView, type Stopwatch } from "../../lib/ui/exec";
import { WeekTile, type WeekTileContext } from "./WeekView";
import { DayHistory } from "./DayHistory";
import { DayPicker } from "./DayPicker";
import { ExtraSnapshotTile, PlanCards, SnapshotTile } from "./DayPlanCards";
import { useDayHistory, type DayLoad, type DayPlanner } from "./useDayPanelState";

export { useDayPlanner, type DayLoad, type DayPlanner } from "./useDayPanelState";

type Timers = {
  get: (id: string) => Stopwatch | undefined;
  toggle: (id: string) => void;
  reset: (id: string) => void;
};

export type AutoBossPanel = {
  status: "off" | "connecting" | "watching" | "obscured" | "error";
  toggle: () => void;
  message?: string;
  recognition?: ScreenRecognition;
  pending: readonly {
    id: string; boss?: Boss; seconds: number; title?: string; estimated?: boolean;
    options: readonly BossTarget[];
  }[];
  assign: (measurementId: string, todoId: string, duration: string) => void;
  interact: (measurementId: string) => void;
  dismiss: (measurementId: string) => void;
};

// The collapsible `오늘 계획` panel between the summary and the character cards.
export function DayPanel({ planner: pl, data, loading, failed = false, onRetry = () => {}, open, onToggle, colors, ctx, timers, icons, autoBoss, view, saved }: {
  view: WeekData; saved: WeekData; // `view` includes the unapplied draft, `saved` does not
  icons: Record<string, string>; planner: DayPlanner; data: DayLoad | null; loading: boolean; failed?: boolean; onRetry?: () => void; open: boolean; onToggle: () => void; colors: Map<string, string>;
  ctx: WeekTileContext; timers: Timers; autoBoss?: AutoBossPanel;
}) {
  const { stored, displayedPicks, monthly, todoById, names, plan, minutes } = pl;
  const showStored = !!stored && !pl.revising;
  const storedPicks = new Map(displayedPicks?.map((p) => [p.todo_id, p]));
  const mesoOf = (id: string) => plannedMesoPerUnit(todoById.get(id), ctx.cut);
  const segments = showStored ? segmentsFromPicks(displayedPicks ?? [], mesoOf) : plan.segments;
  const total = showStored ? segments.reduce((sum, segment) => sum + segment.meso, 0) : plan.meso;
  const iconMap = useMemo(() => new Map(Object.entries(icons)), [icons]);
  const [pendingOpen, setPendingOpen] = useState(false);
  const storedId = stored?.plan.id;
  const { selected, setSelected, history, historyOpen, historyError, toggleHistory } = useDayHistory(data, storedId);
  const summary = showStored ? chipText(stored, todoById) : pl.showPlan ? `오늘 ${minutes}분` : "";
  const revenue = formatMesoOk(total);
  const barLabel = summary
    ? `오늘 계획, ${summary.slice("오늘 ".length)}${showStored ? " 완료" : ""}, ${revenue}${showStored ? ", 확정됨" : ""}`
    : "오늘 계획";
  const savedTodos = useMemo(() => buildDayRuns(saved).todos, [saved]);
  const planned = useMemo(() => plannedTodoIds(history ?? [], stored), [history, stored]);
  // Earlier-version completions (A) and off-plan completions (C) come from saved data; both wait for the history so a card never jumps sides.
  const loadedHistory = history !== null || historyError;
  const earlier = showStored && stored && history
    ? earlierPicks(history, stored.plan.id, new Set(stored.picks.map((p) => p.todo_id)), (id) => todoById.get(id))
    : undefined;
  const extras = showStored && loadedHistory ? outsideBosses([view.weekly, view.monthly], planned) : undefined;
  const outsideContext = { ...ctx, pick: undefined };
  const renderExtra = (id: string, owner: string) => {
    const todo = todoById.get(id);
    if (!todo) return null;
    return (
      <>
        <WeekTile todo={todo} monthly={monthly.has(id)} owner={owner} ctx={outsideContext} inPlan />
        <TimerPill title={todo.title} timer={timers.get(id)} plannedMinutes={todo.expected_minutes ?? 0}
          canStart={!todo.is_done} onToggle={() => timers.toggle(id)} onReset={() => timers.reset(id)} />
      </>
    );
  };
  const renderEarlier = (pick: DayPlanPick, owner: string) => {
    const todo = todoById.get(pick.todo_id);
    const kind = pick.is_boss === false ? "mission" : "boss";
    if (!todo) return <SnapshotTile pick={pick} kind={kind} imageUrl={kind === "boss" ? bossImageUrl(iconMap, pick.title) : null} orphan />;
    return (
      <>
        <WeekTile todo={todo} monthly={monthly.has(todo.id)} owner={owner} ctx={ctx} inPlan />
        {(todo.kind === "boss" || pick.planned_minutes > 0) && <TimerPill title={todo.title} timer={timers.get(todo.id)} plannedMinutes={pick.planned_minutes}
          canStart={!pickDone(pick, todo) && !todo.is_done}
          onToggle={() => timers.toggle(todo.id)} onReset={() => timers.reset(todo.id)} />}
      </>
    );
  };
  const preScroll = showStored && stored
    ? { key: stored.plan.id, ready: loadedHistory, picks: storedPicks, savedDone: (pick: DayPlanPick) => pickDone(pick, savedTodos.get(pick.todo_id)) }
    : undefined;
  const cards = (
    <PlanCards segments={segments} names={names} colors={colors} onMove={pl.hasDraft || pl.confirming ? undefined : pl.move}
      earlier={earlier} renderEarlier={renderEarlier} extras={extras} renderExtra={renderExtra} preScroll={preScroll} renderTile={(g, owner) => {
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
          <DayHistory history={history} historyError={historyError} selected={selected} setSelected={setSelected}
            storedId={storedId} mesoOf={mesoOf} names={names} colors={colors} iconMap={iconMap} extras={extras} renderExtra={(id) => { const todo = todoById.get(id); return todo ? <ExtraSnapshotTile todo={todo} monthly={monthly.has(id)} /> : null; }} />
        )}
      </>
    );
  } else {
    // ---- no plan yet
    body = <DayPicker pl={pl} data={data} colors={colors} cards={cards} />;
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
  const visible = recognition?.boss ? `${BOSS_NAMES[recognition.boss]} · ${screen}` : screen;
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
      <span className={sharing ? "pd-bossscreen" : "pd-dayvisuallyhidden"} role="status" id="pd-bosscapturestatus" aria-label={announcement}>
        {sharing ? <><span className="pd-bossname">{recognition?.boss ? `${BOSS_NAMES[recognition.boss]} · ` : ""}</span><span>{screen}</span>{autoBoss.message && <span className="pd-dayvisuallyhidden">. {autoBoss.message}</span>}</> : announcement}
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
