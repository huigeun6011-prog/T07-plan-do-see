import { useEffect, useRef, useState } from "react";
import { cellLetters, difficultyKey } from "../../lib/ui/boss-cell";
import { dopingLevel } from "../../lib/doping";
import { formatMesoOk } from "../../lib/ui/meso";
import { wedgePoints, wedgeStates } from "../../lib/ui/pizza";

export type CellReward = { meso: number; bronze: number; silver: number; gold: number };
export type CellMark = "new" | "edit" | "del";

const CUBES = [["gold", "cube_gold_2711033.png"], ["silver", "cube_silver_2711032.png"], ["bronze", "cube_bronze_add_2730034.png"]] as const;

// Same size as every other cell: the square cut into wedges, the first letter in the center with a halo.
export function Pizza({ letter, target, floor, units }: { letter: string; target: number; floor: number; units: number }) {
  const states = wedgeStates(target, floor, units);
  return (
    <svg className="pd-pizza" viewBox="0 0 50 50" width="50" height="50" aria-hidden="true">
      {states.map((s, i) => <polygon key={i} points={wedgePoints(i, target, 50)} data-s={s} />)}
      <text x="25" y="25" textAnchor="middle" dominantBaseline="central" data-n={letter.length > 1 ? 2 : 1}>{letter}</text>
    </svg>
  );
}

// Memo marker: a real button beside the cell button (never inside it). Hover/focus shows the text; a tap toggles it, a tap elsewhere closes it.
function MemoMark({ memo, left }: { memo: string; left: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  return (
    <span className="pd-memo" ref={box} data-open={open ? "1" : undefined} data-left={left ? "1" : undefined}>
      <button type="button" className="pd-memobtn" aria-label="메모" aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7" /><path d="M8 4.5v4.2M8 11.2v.1" /></svg>
      </button>
      <span className="pd-memotip" role="tooltip">{memo}</span>
    </span>
  );
}

// Boss or mission cell: no box. Framed image (letter placeholder without one), reward text under it, check badge when done.
export function BossCell({ title, label, kind, monthly, done, count, times, minutes, clearTime, reward, imageUrl, cut, busy, locked, earlier, mark, expanded, pressed, pizza, memo, party, doping, picked, pickNo, planDone, onClick }: {
  title: string; label: string; kind: "boss" | "mission" | "other"; monthly: boolean; done: boolean; count?: string; times?: number; minutes?: number | null;
  clearTime?: string;
  reward: CellReward | null; imageUrl: string | null; cut?: boolean; busy?: boolean; locked?: boolean; earlier?: boolean; mark?: CellMark;
  expanded?: boolean; pressed?: boolean; pizza?: { target: number; floor: number; units: number }; memo?: string; party?: number; doping?: string | null; picked?: boolean; pickNo?: number; planDone?: boolean; onClick: () => void;
}) {
  const [showClearTime, setShowClearTime] = useState(false);
  const letter = cellLetters(title);
  const level = kind === "boss" ? dopingLevel(doping) : "쌀먹";
  const crystal = monthly ? "crystal_4001929_monthly.png" : "crystal_4001928_weekly.png";
  // The time line's 12px icon tells the doping level: clock (쌀먹), flask (콜렉터), 4-point star (풀도핑, drawn larger by CSS without moving anything).
  const clock = level === "콜렉터"
    ? <svg viewBox="0 0 12 12" data-dp="c" aria-hidden="true"><path d="M4.4 1.4h3.2M5 1.4v2.7L2.3 8.6a1.4 1.4 0 0 0 1.2 2.1h5a1.4 1.4 0 0 0 1.2-2.1L7 4.1V1.4" /><path className="pd-fill" d="M3.2 7.5h5.6l.7 1.3a.8.8 0 0 1-.7 1.2H3.2a.8.8 0 0 1-.7-1.2z" /></svg>
    : level === "풀도핑"
      ? <svg viewBox="0 0 12 12" data-dp="f" aria-hidden="true"><path className="pd-fill" d="M5.4 0.7L6.7 4.4 10.4 5.7 6.7 7.0 5.4 10.7 4.1 7.0 0.4 5.7 4.1 4.4z" /><circle className="pd-fill" cx="10.2" cy="2.1" r="1.15" /></svg>
      : <svg viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="7" r="4" /><path d="M6 7V4.8M4.5 1.2h3" /></svg>;
  const cell = (
    <button
      type="button" className="pd-cell" data-picked={picked ? "1" : undefined} data-kind={kind} data-done={done} data-day={done ? (locked || earlier ? "earlier" : "today") : undefined} data-monthly={monthly ? "1" : undefined} data-cut={cut ? "1" : undefined} data-mark={mark}
      aria-pressed={pressed} aria-expanded={expanded} aria-disabled={locked || undefined} aria-label={label} title={label} disabled={busy} onClick={locked ? undefined : onClick}
    >
      <span className="pd-tm" aria-hidden="true">
        {!clearTime && (minutes ? <>{clock}{minutes}분</> : level !== "쌀먹" ? clock : null)}
      </span>
      <span className="pd-ico" data-n={letter.length > 1 ? 2 : 1} data-d={kind === "boss" ? difficultyKey(title) ?? undefined : undefined} data-p={kind === "mission" ? (monthly ? "m" : "w") : undefined}>
        {pizza ? <Pizza letter={letter} {...pizza} /> : imageUrl ? <img src={imageUrl} alt="" width={50} height={50} /> : <span aria-hidden="true">{letter}</span>}
      </span>
      {pickNo !== undefined && <span className="pd-pickno" data-done={planDone || undefined} data-wide={pickNo >= 10 || undefined} aria-hidden="true">{pickNo}</span>}
      {party !== undefined && party >= 2 && <span className="pd-party" aria-hidden="true"><svg viewBox="0 0 16 16"><circle cx="8" cy="5" r="3" /><path d="M2 14c0-3.3 2.7-5 6-5s6 1.7 6 5z" /></svg>{party}</span>}
      {done && <span className="pd-chk" aria-hidden="true">✓</span>}
      {mark && <span className="pd-mark2" data-m={mark} aria-hidden="true">{mark === "new" ? "+" : mark === "del" ? "×" : "•"}</span>}
      <span className="pd-info" aria-hidden="true">
        {count && <span>{count}</span>}
        {times ? <span>×{times}</span> : null}
        {reward && (
          <span className="pd-pr">{reward.meso > 0 && <><img src={`/maple/item-icons/${crystal}`} alt="" />{formatMesoOk(reward.meso)}</>}</span>
        )}
        {reward && (
          <span className="pd-cu">
            {CUBES.map(([k, f]) => reward[k] > 0 && <span key={k}><img src={`/maple/item-icons/${f}`} alt="" />{reward[k]}</span>)}
          </span>
        )}
      </span>
    </button>
  );
  const note = memo?.trim() && !done ? memo : ""; // a done cell shows the check badge in the same corner
  return note || clearTime ? (
    <span className="pd-cellwrap">
      {clearTime && <button type="button" className="pd-tm pd-cleartime"
        data-revealed={showClearTime || undefined}
        aria-label={showClearTime ? `${title}, ${clearTime}, 예상 시간 보기` : `${title}, 실제 소요 시간 보기`}
        onClick={() => setShowClearTime(!showClearTime)}>
        <span className="pd-clearplan">{minutes ? <>{clock}{minutes}분</> : level !== "쌀먹" ? clock : null}</span>
        <span className="pd-clearactual">{clearTime}</span>
      </button>}
      {cell}
      {note && <MemoMark memo={note} left={!!mark} />}
    </span>
  ) : cell;
}
