import type { CSSProperties, ReactNode } from "react";
import { CharacterFace } from "../components/CharacterFace";
import { PLAN_TEXT } from "../../lib/ui/plan-text";
import { Spinner } from "../components/Spinner";
import { MINUTES_MIN, MINUTES_MAX, PIN_CONFLICT, type DayLoad, type DayPlanner } from "./useDayPanelState";

const QUICK_MINUTES = [30, 60, 90, 120];

export function DayPicker({ pl, data, colors, cards }: {
  pl: DayPlanner; data: DayLoad | null; colors: ReadonlyMap<string, string>; cards: ReactNode;
}) {
  const { names, plan, rec, minutes } = pl;
  const warn = plan.warnings.find((w) => w.kind === "shortest-run");
  return (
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
