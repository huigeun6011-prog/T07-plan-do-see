"use client";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { formatMesoOk } from "../../lib/ui/meso";
import { bar, cubeSections, cubeTotal, inner, minutes, pct, remainingMeso, remainingMinutes, ringOffset, rowColor, ticks } from "../../lib/ui/summary-chart";
import type { Cubes, Period, PeriodSummary, WeekSummary } from "../../lib/week-summary";

type Metric = "rev" | "cube" | "time";
const METRICS: [Metric, string][] = [["rev", "남은수익"], ["cube", "큐브"], ["time", "남은시간"]];
const CUBE_ICON = { gold: "cube_gold_2711033.png", silver: "cube_silver_2711032.png", bronze: "cube_bronze_add_2730034.png" } as const;
const CUBE_NAME = { gold: "골드", silver: "실버", bronze: "브론즈" } as const;
const ORDER = ["gold", "silver", "bronze"] as const;

const sty = (b: { width: string }): CSSProperties => ({ width: b.width });

function CubeCounts({ cubes }: { cubes: Cubes }) {
  return (
    <span className="pd-scubes">
      {ORDER.map((k) => <span key={k}><img src={`/maple/item-icons/${CUBE_ICON[k]}`} alt={`${CUBE_NAME[k]} 큐브`} />{cubes[k]}</span>)}
    </span>
  );
}

function RingTile({ s, selected, grown, onSelect }: { s: PeriodSummary; selected: boolean; grown: boolean; onSelect: () => void }) {
  const p = pct(s.totals.progress, s.totals.items);
  const left = minutes(remainingMinutes(s.totals));
  const leftMeso = remainingMeso(s.totals);
  const name = s.period === "w" ? "주간" : "월간";
  const all = s.totals.items > 0 && p >= 1 && remainingMinutes(s.totals) === 0;
  return (
    <button type="button" className="pd-rtile" data-k={s.period} aria-pressed={selected}
      aria-label={`${name}: 남은 ${left}, ${Math.round(p * 100)}% 완료, 남은 수익 ${formatMesoOk(leftMeso)} / 전체 ${formatMesoOk(s.totals.confirmedMeso)}`} onClick={onSelect}>
      <span className="pd-ringbox">
        <svg viewBox="0 0 184 184" aria-hidden="true">
          <circle className="pd-trk0" cx="92" cy="92" r="82" />
          <circle className="pd-prg" cx="92" cy="92" r="82" transform="rotate(-90 92 92)" style={{ strokeDasharray: ringOffset(0), strokeDashoffset: ringOffset(grown ? p : 0) }} />
        </svg>
        <span className="pd-rc" aria-hidden="true">
          {!all && <span className="pd-rl">남은 시간</span>}
          {!all && <span className="pd-rbig">{left}</span>}
          <span className="pd-rsub" data-done={all ? "1" : undefined}>{Math.round(p * 1000) / 10}%{!all && " 완료"}</span>
        </span>
      </span>
      <span className="pd-inc" aria-hidden="true">
        {formatMesoOk(leftMeso)}
        {s.totals.confirmedMeso > 0 && <span className="pd-inc-all"> / {formatMesoOk(s.totals.confirmedMeso)}</span>}
      </span>
      <CubeCounts cubes={s.totals.confirmedCubes} />
    </button>
  );
}

function Rows({ s, metric, ready, colors }: { s: PeriodSummary; metric: Metric; ready: boolean; colors: Map<string, string> }) {
  const z = (b: { width: string }) => (ready ? b : { width: "0%" });
  const axis = metric === "rev" ? ticks(s.scales.mesoOk) : metric === "cube" ? ticks(s.scales.cubes) : ticks(s.scales.minutes, true);
  return (
    <>
      {s.characters.map((c, i) => {
        const style = { "--cc": rowColor(colors, c) ?? "var(--gray)" } as CSSProperties;
        const key = c.characterId ?? `acct${i}`;
        if (metric === "rev") {
          const base = bar(c.confirmedMeso / 1e8, s.scales.mesoOk);
          const left = remainingMeso(c);
          return (
            <div className="pd-crow" style={style} key={key}>
              <span className="pd-cn"><i className="pd-dot" /><span>{c.name}</span></span>
              <span className="pd-trk" title={`남은 ${formatMesoOk(left)} · 완료 ${formatMesoOk(c.earnedMeso)} / 전체 ${formatMesoOk(c.confirmedMeso)}`}>
                <span className="pd-rbase" style={sty(z(base))}><span className="pd-fill" style={sty(inner(c.earnedMeso, c.confirmedMeso))} /></span>
              </span>
              <span className="pd-val">{formatMesoOk(left)}{c.confirmedMeso > 0 && <span className="pd-inc-all"> / {formatMesoOk(c.confirmedMeso)}</span>}</span>
            </div>
          );
        }
        if (metric === "cube") {
          const sum = cubeTotal(c.confirmedCubes);
          return (
            <div className="pd-crow" style={style} key={key}>
              <span className="pd-cn"><i className="pd-dot" /><span>{c.name}</span></span>
              <span className="pd-trk">
                <span className="pd-cubar" style={sty(z(bar(sum, s.scales.cubes)))}>
                  {cubeSections(c.confirmedCubes).map((sec) => (
                    <span className="pd-cs2" key={sec.key} data-k={sec.key} style={{ width: sec.width, borderLeft: sec.divider ? "2px solid var(--card)" : 0 }}
                      title={`${CUBE_NAME[sec.key]} ${c.earnedCubes[sec.key]} / ${c.confirmedCubes[sec.key]}`}>
                      <i style={sty(inner(c.earnedCubes[sec.key], c.confirmedCubes[sec.key]))} />
                    </span>
                  ))}
                </span>
              </span>
              <span className="pd-val">{sum}</span>
            </div>
          );
        }
        return (
          <div className="pd-crow" style={style} key={key}>
            <span className="pd-cn"><i className="pd-dot" /><span>{c.name}</span></span>
            <span className="pd-trk">
              <span className="pd-tbar" style={sty(z(bar(c.totalMinutes, s.scales.minutes)))}>
                <i className="pd-tr" /><i className="pd-td" style={sty(ready ? inner(c.doneMinutes, c.totalMinutes) : { width: "0%" })} />
              </span>
            </span>
            <span className="pd-val">{minutes(remainingMinutes(c))}</span>
          </div>
        );
      })}
      <div className="pd-axis"><span /><span className="pd-tk">{axis.map((v) => <span key={v}>{v}</span>)}</span><span /></div>
    </>
  );
}

function Legend({ metric }: { metric: Metric }) {
  if (metric === "time") return <><span><i className="pd-lg-done" />완료</span><span><i />남은 시간</span></>;
  if (metric === "cube") return <>{ORDER.map((k) => <span key={k}><i data-k={k} />{CUBE_NAME[k]}</span>)}<span><i />전체</span></>;
  return <><span><i className="pd-lg-done" />완료</span><span><i />남은 수익</span></>;
}

export function SummaryPanel({ summary, colors }: { summary: WeekSummary; colors: Map<string, string> }) {
  const [period, setPeriod] = useState<Period>("w");
  const [metric, setMetric] = useState<Metric>("rev");
  const [readyKey, setReadyKey] = useState<string | null>(null);
  const [intro, setIntro] = useState(true);
  const [stuck, setStuck] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const key = `${period}-${metric}`;

  // First paint and a period or metric switch: render bars empty, then grow them (base first, color after).
  useEffect(() => {
    setIntro(true);
    let r2 = 0;
    const r1 = requestAnimationFrame(() => { r2 = requestAnimationFrame(() => setReadyKey(key)); });
    const t = setTimeout(() => setIntro(false), 1600);
    return () => { cancelAnimationFrame(r1); cancelAnimationFrame(r2); clearTimeout(t); };
  }, [key]);

  useEffect(() => {
    const el = panel.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setStuck(!e.isIntersecting && e.boundingClientRect.top < 0));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const s = period === "w" ? summary.weekly : summary.monthly;
  return (
    <>
      <section className="pd-sum2" ref={panel} aria-label="요약">
        <div className="pd-rings">
          <RingTile s={summary.weekly} selected={period === "w"} grown={readyKey !== null} onSelect={() => setPeriod("w")} />
          <RingTile s={summary.monthly} selected={period === "m"} grown={readyKey !== null} onSelect={() => setPeriod("m")} />
        </div>
        <div className="pd-chart">
          <div className="pd-chead">
            <h3>{period === "w" ? "주간 현황" : "월간 현황"}</h3>
            <span className="pd-over" data-on={s.overLimit ? "1" : undefined} title="90개를 넘게 등록해서 상위 90개만 합산합니다">90↑</span>
            <div className="pd-seg2" role="group" aria-label="지표">
              {METRICS.map(([m, label]) => <button type="button" key={m} aria-pressed={metric === m} onClick={() => setMetric(m)}>{label}</button>)}
            </div>
          </div>
          <div className="pd-chartbody" data-intro={intro ? "1" : undefined} data-metric={metric} key={key}>
            <Rows s={s} metric={metric} ready={readyKey === key} colors={colors} />
          </div>
          <div className="pd-clegend"><Legend metric={metric} /></div>
        </div>
      </section>
      <button type="button" className="pd-stick" data-on={stuck ? "1" : "0"} tabIndex={stuck ? 0 : -1} aria-hidden={!stuck}
        aria-label="요약 보기, 맨 위로" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}>
        {([summary.weekly, summary.monthly]).map((p) => {
          const v = pct(p.totals.progress, p.totals.items);
          return (
            <span className="pd-sb" data-k={p.period} key={p.period}>
              <span className="pd-st"><i style={{ width: `${v * 100}%` }} /></span>
              <b className="pd-mv">{minutes(remainingMinutes(p.totals))}</b>
            </span>
          );
        })}
      </button>
    </>
  );
}
