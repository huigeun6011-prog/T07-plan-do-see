import type { KeyboardEvent, ReactNode } from "react";
import type { DayPlanDetail } from "../../db/day-plan";
import { bossImageUrl } from "../../lib/boss-icons";
import { historyDefaultId, picksPlannedMinutes, segmentsFromPicks } from "../../lib/ui/day";
import { Spinner } from "../components/Spinner";
import type { ExtraCard } from "../../lib/ui/day-cards";
import { PlanCards, SnapshotTile } from "./DayPlanCards";

export function DayHistory({ history, historyError, selected, setSelected, storedId, mesoOf, names, colors, iconMap, extras, renderExtra }: {
  history: DayPlanDetail[] | null; historyError: boolean; selected: string | null; setSelected: (id: string) => void;
  storedId: string | undefined; mesoOf: (id: string) => number; names: ReadonlyMap<string, string>;
  colors: ReadonlyMap<string, string>; iconMap: ReadonlyMap<string, string>;
  extras?: readonly ExtraCard[]; renderExtra?: (id: string, owner: string) => ReactNode; // bosses done today that are in no version
}) {
  return (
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
                  aria-label={`${i + 1}번째 계획, ${picksPlannedMinutes(h.picks)}분${h.plan.id === storedId ? ", 현재" : ""}`} onClick={() => setSelected(h.plan.id)} onKeyDown={(e) => move(e, i)}>
                  {i + 1}
                </button>
              ))}
            </div>
            <div id="pd-verpanel" role="tabpanel" className="pd-snap" aria-labelledby={`pd-ver-${shown.plan.id}`}>
              <span className="pd-snaplabel">{`${picksPlannedMinutes(shown.picks)}분`}</span>
              <PlanCards segments={segmentsFromPicks(shown.picks, mesoOf)} names={names} colors={colors} extras={extras} renderExtra={renderExtra}
                renderTile={(g) => { const pk = shown.picks.find((x) => x.todo_id === g.run.todoId); return pk ? <SnapshotTile pick={pk} kind={g.run.kind ?? "mission"} imageUrl={g.run.kind !== "mission" ? bossImageUrl(iconMap, pk.title) : null} /> : null; }} />
            </div>
          </>
        );
      })()}
    </div>
  );
}
