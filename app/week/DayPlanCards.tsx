import type { CSSProperties, ReactNode } from "react";
import type { DayPlanPick } from "../../db/day-plan";
import { segmentParts, type Segment } from "../../lib/day-planner";
import { CharacterFace } from "../components/CharacterFace";
import { PLAN_TEXT } from "../../lib/ui/plan-text";
import { groupUnits, pickDone, segmentTotalMinutes, type RunGroup } from "../../lib/ui/day";
import { BossCell } from "../components/BossCell";
import { SortableRow, SortableTile } from "./SortableRow";

export function PlanCards({ segments, names, colors, renderTile, outside, renderOutside, onMove }: {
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
