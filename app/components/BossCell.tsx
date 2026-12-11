import { useEffect, useRef, useState } from "react";
import { cellLetters, difficultyKey } from "../../lib/ui/boss-cell";
import { dopingLevel } from "../../lib/doping";
import { formatMesoOk } from "../../lib/ui/meso";
import { wedgePoints, wedgeStates } from "../../lib/ui/pizza";

export type CellReward = { meso: number; bronze: number; silver: number; gold: number };
export type CellMark = "new" | "edit" | "del";

const DOPING_ICON_PATH = "/maple/doping-icons";
const CHAMPION_ICON = "champion_blessing_챔피언의_가호.png";
const MVP_ICON = "mvp_superpower_MVP_슈퍼파워.png";
const dopingSrc = (file: string) => `${DOPING_ICON_PATH}/${encodeURIComponent(file)}`;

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
  const clock = <svg viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="7" r="4" /><path d="M6 7V4.8M4.5 1.2h3" /></svg>;
  const cell = (
    <button
      type="button" className="pd-cell" data-picked={picked ? "1" : undefined} data-kind={kind} data-done={done} data-day={done ? (locked || earlier ? "earlier" : "today") : undefined} data-monthly={monthly ? "1" : undefined} data-cut={cut ? "1" : undefined} data-mark={mark}
      aria-pressed={pressed} aria-expanded={expanded} aria-disabled={locked || undefined} aria-label={label} title={label} disabled={busy} onClick={locked ? undefined : onClick}
    >
      <span className="pd-tm" aria-hidden="true">
        {!clearTime && minutes ? <>{clock}{minutes}분</> : null}
      </span>
      <span className="pd-ico" data-n={letter.length > 1 ? 2 : 1} data-d={kind === "boss" ? difficultyKey(title) ?? undefined : undefined} data-p={kind === "mission" ? (monthly ? "m" : "w") : undefined}>
        {pizza ? <Pizza letter={letter} {...pizza} /> : imageUrl ? <img src={imageUrl} alt="" width={50} height={50} /> : <span aria-hidden="true">{letter}</span>}
      </span>
      {level !== "쌀먹" && (
        <span className="pd-dope" data-two={level === "풀도핑" ? "1" : undefined} aria-hidden="true">
          <img src={dopingSrc(CHAMPION_ICON)} alt="" width={18} height={18} />
          {level === "풀도핑" && <img src={dopingSrc(MVP_ICON)} alt="" width={18} height={18} />}
        </span>
      )}
      {pickNo !== undefined && <span className="pd-pickno" data-done={planDone || undefined} aria-hidden="true">{pickNo}</span>}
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
        <span className="pd-clearplan">{minutes ? <>{clock}{minutes}분</> : null}</span>
        <span className="pd-clearactual">{clearTime}</span>
      </button>}
      {cell}
      {note && <MemoMark memo={note} left={!!mark} />}
    </span>
  ) : cell;
}
