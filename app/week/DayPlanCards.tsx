import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import type { DayPlanPick } from "../../db/day-plan";
import type { Segment } from "../../lib/day-planner";
import { CharacterFace } from "../components/CharacterFace";
import { PLAN_TEXT } from "../../lib/ui/plan-text";
import { pickDone, segmentTotalMinutes, type RunGroup } from "../../lib/ui/day";
import { buildSections, leadingDoneCount, planSideDone, preScrollLeft, type ExtraCard } from "../../lib/ui/day-cards";
import { formatBossDuration } from "../../lib/ui/auto-boss-measurement";
import type { WeekTodo } from "./types";
import { BossCell } from "../components/BossCell";
import { SortableRow, SortableTile } from "./SortableRow";

// Pre-scroll of the strip (current plan view only): `key` changes with the stored version; `savedDone` reads the SAVED state, never the draft.
export type PreScroll = { key: string; ready: boolean; picks: ReadonlyMap<string, DayPlanPick>; savedDone: (pick: DayPlanPick) => boolean };

export function PlanCards({ segments, names, colors, renderTile, earlier, renderEarlier, extras, renderExtra, preScroll, onMove }: {
  segments: Segment[]; names: ReadonlyMap<string, string>; colors: ReadonlyMap<string, string>;
  renderTile: (g: RunGroup, owner: string) => ReactNode;
  earlier?: readonly DayPlanPick[];
  renderEarlier?: (pick: DayPlanPick, owner: string) => ReactNode;
  extras?: readonly ExtraCard[];
  renderExtra?: (id: string, owner: string) => ReactNode;
  preScroll?: PreScroll;
  onMove?: (active: string, over: string) => void;
}) {
  const sections = buildSections(segments, renderEarlier ? earlier : undefined, renderExtra ? extras : undefined);
  const strip = useRef<HTMLDivElement>(null);
  const leading = preScroll ? leadingDoneCount(planSideDone(sections, preScroll.picks, preScroll.savedDone)) : 0;
  const scrollKey = preScroll ? `${preScroll.key}:${preScroll.ready}:${leading}` : null;
  // One instant jump when the strip first shows, the stored version changes or the saved leading count changes; never forced again.
  useEffect(() => {
    const el = strip.current;
    if (!el || !scrollKey || !preScroll?.ready || !leading) return; // wait for the history: its cards move the layout
    const cards = [...el.querySelectorAll<HTMLElement>(".pd-hrun")].filter((card) => !card.closest(".pd-hextras"));
    const previous = cards[leading - 1];
    if (!previous) return;
    const left = preScrollLeft(previous.getBoundingClientRect().right - el.getBoundingClientRect().left + el.scrollLeft);
    if (typeof el.scrollTo === "function") el.scrollTo({ left, behavior: "instant" });
    else el.scrollLeft = left;
  }, [scrollKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="pd-hl" role="region" aria-label="계획" tabIndex={0} ref={strip}>
      {sections.map(({ characterId, segment, groups, earlier: before, extras: after }, i) => {
        const color = colors.get(characterId);
        const name = names.get(characterId);
        const tile = (group: RunGroup) => renderTile(group, name ?? "");
        const planSide = before.length > 0 || groups.length > 0;
        return (
          <section key={`${characterId}:${i}`} className="pd-hseg" style={color ? ({ "--cc": color } as CSSProperties) : undefined}>
            <header className="pd-charband pd-hseghead">
              <span className="pd-hsegpin"><CharacterFace name={name ?? ""} />{name && <b className="pd-segname" title={name}>{name}</b>}</span>
              {segment && <span className="pd-segmin">{segmentTotalMinutes(segment)}{PLAN_TEXT.minutes}</span>}
            </header>
            {(planSide || after.length > 0) && <div className="pd-hrow">
              {before.map((pick) => <div key={pick.todo_id} className="pd-hrun">{renderEarlier?.(pick, name ?? "")}</div>)}
              {!!groups.length && (onMove && groups.length > 1
                ? <SortableRow id={`pd-day-${i}`} live={groups} className="pd-hruns" liftClass="pd-hrun" body={tile} onMove={onMove}
                  tile={(g) => <SortableTile key={g.id} id={g.id} className="pd-hrun pd-daydrag">{tile(g)}</SortableTile>} />
                : <div className="pd-hruns">{groups.map((g) => <div key={g.id} className="pd-hrun">{tile(g)}</div>)}</div>)}
              {after.length > 0 && (
                <div className="pd-hruns pd-hextras" role="group" aria-label={name ? `${name}, 계획 밖 보스` : "계획 밖 보스"}>
                  {planSide && <span className="pd-hdivider" aria-hidden="true" />}
                  <span className="pd-bossextramark" title="계획 밖 보스"><PlusIcon /></span>
                  {after.map((id) => <div key={id} className="pd-hrun">{renderExtra?.(id, name ?? "")}</div>)}
                </div>
              )}
            </div>}
          </section>
        );
      })}
    </div>
  );
}

function PlusIcon() {
  return <svg className="pd-i" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 5v10M5 10h10" /></svg>;
}

export function SnapshotTile({ pick, kind, imageUrl, orphan = false }: { pick: DayPlanPick; kind: "boss" | "mission"; imageUrl: string | null; orphan?: boolean }) {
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

// A past version is a snapshot: a boss done outside every plan shows as a static done card (no stopwatch, no click).
export function ExtraSnapshotTile({ todo, monthly }: { todo: WeekTodo; monthly: boolean }) {
  const clear = todo.last_clear;
  const clearTime = clear?.seconds != null ? formatBossDuration(clear.seconds).padStart(5, "0") : clear?.minutes != null ? `${clear.minutes}분` : undefined;
  return (
    <BossCell
      title={todo.title} label={`${todo.title}, ${todo.expected_minutes ?? 0}분, 계획 밖, 완료`}
      kind="boss" monthly={monthly} locked done planDone={false} minutes={todo.expected_minutes ?? undefined} clearTime={clearTime}
      doping={todo.doping} imageUrl={todo.bossImageUrl} reward={null} onClick={() => {}}
    />
  );
}
