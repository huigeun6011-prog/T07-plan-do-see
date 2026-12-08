import { readFileSync } from "node:fs";
import { join } from "node:path";
import { connectDatabase } from "../db/client";
import { loadRegistration } from "../db/register";
import { loadWeek } from "../db/week";
import { CREDIT_TEXT } from "../lib/ui/credit-text";
import { parseBossIconIndex } from "../lib/boss-icons";
import { parseJobAliases } from "../lib/job-aliases";
import { parseCatalog, type CatalogRow } from "../lib/catalog";
import type { JobRow } from "../lib/ui/jobs";
import { AuthError, ForbiddenError, requireOwner } from "./auth/server";
import { LoginScreen } from "./auth/LoginScreen";
import { SignOutButton } from "./auth/SignOutButton";
import { DeleteAccountButton } from "./auth/DeleteAccountButton";
import { Section, Shell } from "./components/Shell";
import "./preview/preview.css";
import "./week/week.css";
import "./retro/retro.css";
import { HomeScreen } from "./week/HomeScreen";
import type { RegistrationData } from "./register/types";
import type { WeekData } from "./week/types";

export const dynamic = "force-dynamic";

// The two files it reads are shipped by `outputFileTracingIncludes` in next.config.mjs, so the tracer must not follow this dynamic path.
const read = (p: string) => readFileSync(join(/*turbopackIgnore: true*/ process.cwd(), p), "utf8");

// Parsed once per server instance; a failed read stays null and is retried on the next request.
let catalogCache: CatalogRow[] | null = null;
let jobsCache: JobRow[] | null = null;
let iconsCache: Record<string, string> | null = null;
function tryRead<T>(f: () => T): T | null {
  try { return f(); } catch { return null; }
}

export default async function Home({ searchParams }: { searchParams: Promise<{
  edit?: string;
  day?: string;
}> }) {
  const owner = await requireOwner({ refreshSession: false }).catch((error: unknown) => {
    if (error instanceof AuthError || error instanceof ForbiddenError) return error;
    throw error;
  });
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
  const q = await searchParams;
  if (owner instanceof AuthError) return <LoginScreen />;
  const edit = q.edit === "1";
  const day = !edit && q.day === "1";
  let week: WeekData | null = null;
  let reg: RegistrationData | null = null;
  try {
    const sql = connectDatabase();
    [week, reg] = await Promise.all([loadWeek(sql, owner, new Date()), loadRegistration(sql, owner)]);
  } catch {}
  // Without these files the edit mode only loses the boss picker and the images.
  catalogCache ??= tryRead(() => parseCatalog(read("data/boss-catalog.csv")));
  iconsCache ??= tryRead(() => Object.fromEntries(parseBossIconIndex(read("public/maple/boss-icons/index.csv"))));
  jobsCache ??= tryRead(() => parseJobAliases(read("data/job-aliases.csv")));
  const catalog = catalogCache ?? [];
  const icons = iconsCache ?? {};
  if (week && reg) return <HomeScreen key={owner} owner={owner} week={week} reg={reg} catalog={catalog} icons={icons} jobs={jobsCache ?? []} edit={edit} day={day} />;
  return (
    <Shell wide mode={edit ? "edit" : "view"} accountControl={<><DeleteAccountButton /><SignOutButton /></>}>
      <Section no="01" title="오류">
        <p role="alert">불러오지 못했습니다. 새로고침하세요.</p>
      </Section>
    </Shell>
  );
}
