import { connectDatabase } from "../../db/client";
import { loadObservation } from "../../db/observation";
import { computeObservation, parseObservationRange } from "../../lib/observation/compute";
import { CREDIT_TEXT } from "../../lib/ui/credit-text";
import { LoginScreen } from "../auth/LoginScreen";
import { SignOutButton } from "../auth/SignOutButton";
import { AuthError, ForbiddenError, requireOwner } from "../auth/server";
import "../preview/preview.css";
import "./observation.css";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false } };

function groupSeconds(seconds: number | null) {
  return seconds === null ? "–" : Math.round(seconds);
}

function totalSeconds(seconds: number) {
  return seconds.toLocaleString("ko-KR", { maximumFractionDigits: 3, useGrouping: false });
}

export default async function Observation({ searchParams }: {
  searchParams: Promise<{ from?: string | string[]; to?: string | string[] }>;
}) {
  const owner = await requireOwner({ refreshSession: false }).catch((error: unknown) => {
    if (error instanceof AuthError || error instanceof ForbiddenError) return error;
    throw error;
  });
  if (owner instanceof AuthError) return <LoginScreen />;
  if (owner instanceof ForbiddenError) {
    return (
      <main className="pd pd-auth" lang="ko">
        <section className="pd-card pd-auth-card" aria-labelledby="auth-title">
          <h1 id="auth-title">접근 권한이 없습니다</h1>
          <SignOutButton />
          <p className="pd-credit">{CREDIT_TEXT}</p>
        </section>
      </main>
    );
  }

  const range = parseObservationRange(await searchParams);
  const report = computeObservation(range, await loadObservation(connectDatabase(), owner, range));
  const summaries = [
    ["규칙 변경 전", report.before],
    ["규칙 변경 후", report.after],
    ["전체", report.all],
  ] as const;
  return (
    <main className="pd pd-observation">
      <div className="pd-stack">
        <h1 className="pd-h">도핑 묶음당 평균 초과 시간</h1>
        {report.days.map(({ date, groups, note, summary }) => (
          <section className="pd-card" key={date} aria-labelledby={`observation-${date}`}>
            <h2 className="pd-h" id={`observation-${date}`}><time dateTime={date}>{date}</time></h2>
            {note && <p className="pd-dim">{note}</p>}
            <div className="pd-observation-scroll">
              <table className="pd-table" aria-labelledby={`observation-${date}`}>
                <thead>
                  <tr>
                    <th scope="col">묶음</th><th scope="col">보스</th><th scope="col">계획(초)</th>
                    <th scope="col">실제(초)</th><th scope="col">초과(초)</th><th scope="col">출처</th><th scope="col">상태</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.length === 0 && <tr><td colSpan={7}>묶음 없음</td></tr>}
                  {groups.map((group, index) => (
                    <tr key={index} className={group.exclusion ? "pd-dim" : undefined}>
                      <th scope="row">{group.label}</th><td>{group.bosses.join(", ") || "–"}</td><td>{group.planned}</td>
                      <td>{groupSeconds(group.actual)}</td><td>{groupSeconds(group.overtime)}</td><td>{group.source}</td>
                      <td>{group.exclusion ? <>제외 · {group.exclusion.label} ({group.exclusion.code})</> : "검증"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="pd-sum">
              <span>검증 {summary.count}개</span>
              <span>합계 {totalSeconds(summary.total)}초</span>
              <span>평균 {summary.mean === null ? "산출 불가" : `${summary.mean}초`}</span>
            </p>
          </section>
        ))}
        <section className="pd-card" aria-labelledby="observation-summary">
          <h2 className="pd-h" id="observation-summary">요약</h2>
          <div className="pd-observation-scroll">
            <table className="pd-table" aria-labelledby="observation-summary">
              <thead>
                <tr><th scope="col">기간</th><th scope="col">검증 묶음</th><th scope="col">합계(초)</th><th scope="col">평균(초)</th></tr>
              </thead>
              <tbody>
                {summaries.map(([label, summary]) => (
                  <tr key={label}>
                    <th scope="row">{label}</th><td>{summary.count}</td>
                    <td>{totalSeconds(summary.total)}</td><td>{summary.mean ?? "산출 불가"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <p className="pd-credit">{CREDIT_TEXT}</p>
      </div>
    </main>
  );
}
