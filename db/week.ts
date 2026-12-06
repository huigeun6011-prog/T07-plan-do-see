import type { OwnerId } from "./owner";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SqlClient } from "./client";
import { ensureCurrentPlans, type Plan } from "./plans";
import { bossImageUrl, parseBossIconIndex } from "../lib/boss-icons";
import { parseCatalog } from "../lib/catalog";
import { todaySeoul } from "../lib/time";
import { classifyWeekTodo, weekTotals, type WeekProgress, type WeekTodoKind, type WeekTotals } from "../lib/week-logic";
import { bossRewards, buildWeekSummary, type Cubes, type WeekSummary } from "../lib/week-summary";

type WeekTodoFields = WeekProgress & {
  id: string;
  entry_id: string | null;
  title: string;
  tags: string[];
  party_size: number | null;
  doping: string | null; // the CURRENT registration's doping text, so the home follows edits
  memo: string;
  actual_minutes: number;
};

type WeekTodoRow = WeekTodoFields & {
  plan_id: string;
  character_id: string;
  character_name: string;
  character_color: string | null;
  due_at: Date;
  reward_meso: string | null;
};

type WeekRunInfo = {
  today_units: number;
  today_done: boolean;
  other_days_units: number;
  last_run_date: string | null;
  last_run_minutes: number | null;
  last_clear: { minutes: number | null; seconds: number | null } | null;
};

type WeekRunRow = { todo_id: string; run_date: string; units: number; done: boolean; actual_minutes: number | null; actual_seconds: number | null };
export type WeekTodo = WeekTodoFields & WeekRunInfo & {
  kind: WeekTodoKind;
  due_at: string;
  meso: number;
  cubes: Cubes;
  bossImageUrl: string | null;
};
export type WeekCharacter = { id: string; name: string; color: string | null };
export type WeekGroup = {
  character: WeekCharacter;
  bosses: WeekTodo[];
  missions: WeekTodo[];
  others: WeekTodo[];
  totals: WeekTotals;
};
export type WeekPeriod = { plan: Plan; groups: WeekGroup[] };
export type WeekData = { today: string; weekly: WeekPeriod; monthly: WeekPeriod; totals: WeekTotals; summary: WeekSummary };

function emptyRunInfo(): WeekRunInfo {
  return { today_units: 0, today_done: false, other_days_units: 0, last_run_date: null, last_run_minutes: null, last_clear: null };
}

function runInfo(rows: WeekRunRow[], today: string): Map<string, WeekRunInfo> {
  const byTodo = new Map<string, WeekRunInfo>();
  for (const row of rows) {
    let info = byTodo.get(row.todo_id);
    if (!info) {
      info = { ...emptyRunInfo(), last_run_date: row.run_date, last_run_minutes: row.actual_minutes };
      byTodo.set(row.todo_id, info);
    }
    if (row.done && !info.last_clear) info.last_clear = { minutes: row.actual_minutes, seconds: row.actual_seconds };
    if (row.run_date === today) {
      info.today_units = row.units;
      info.today_done = row.done;
    } else if (row.run_date < today && row.done) info.other_days_units += row.units;
  }
  return byTodo;
}

export async function loadWeek(sql: SqlClient, owner: OwnerId, now: Date): Promise<WeekData> {
  const { weekly, monthly } = await ensureCurrentPlans(sql, owner, now);
  const today = todaySeoul(now);
  const plans = [weekly.root_id, monthly.root_id];
  // Read todo_state and individual runs from the same snapshot.
  const [todoRows, runRows] = await sql.transaction((tx) => [
    tx`
      SELECT t.id, t.plan_id, t.entry_id, t.character_id, c.name AS character_name, c.color AS character_color,
        t.title, t.tags, t.expected_minutes, t.target_count, t.done_n, t.is_done, t.due_at, t.actual_minutes,
        COALESCE(saved_entry.party_size, original_entry.party_size) AS party_size,
        COALESCE(saved_entry.reward_meso, original_entry.reward_meso) AS reward_meso,
        current_entry.doping AS doping,
        t.note AS memo
      FROM todo_state t
      JOIN game_character c ON c.id = t.character_id AND c.use_yn = 'Y' AND c.owner_id = ${owner}
      LEFT JOIN entry current_entry ON current_entry.root_id = t.entry_id AND current_entry.use_yn = 'Y' AND current_entry.owner_id = ${owner}
      LEFT JOIN entry original_entry ON original_entry.id = t.entry_id AND original_entry.owner_id = ${owner}
      LEFT JOIN LATERAL (
        SELECT e.party_size, e.reward_meso FROM entry e
        WHERE e.owner_id = ${owner} AND (e.id = t.entry_version_id OR (
          t.entry_version_id IS NULL AND e.root_id = t.entry_id AND e.created_at <= t.created_at
        ))
        ORDER BY e.id DESC LIMIT 1
      ) saved_entry ON true
      WHERE t.owner_id = ${owner} AND t.plan_id = ANY(${plans}::bigint[])
      ORDER BY c.sort_order ASC NULLS LAST, c.id ASC,
        COALESCE(current_entry.sort_order, original_entry.sort_order, 0) ASC, t.id ASC
    `,
    tx`
      SELECT r.todo_id, r.run_date::text, r.units, r.done, r.actual_minutes, r.actual_seconds
      FROM run_record r JOIN todo t ON t.id = r.todo_id
      WHERE t.owner_id = ${owner} AND t.plan_id = ANY(${plans}::bigint[]) AND t.use_yn = 'Y' AND r.use_yn = 'Y' AND r.owner_id = ${owner}
        AND EXISTS (
          SELECT 1 FROM game_character c WHERE c.id = t.character_id AND c.use_yn = 'Y' AND c.owner_id = ${owner}
        )
      ORDER BY r.run_date DESC
    `,
  ], { isolationLevel: "RepeatableRead" });
  const runs = runInfo(runRows as WeekRunRow[], today);
  const catalog = parseCatalog(readFileSync(join(process.cwd(), "data", "boss-catalog.csv"), "utf8"));
  const icons = parseBossIconIndex(readFileSync(join(process.cwd(), "public", "maple", "boss-icons", "index.csv"), "utf8"));
  const rows = (todoRows as WeekTodoRow[]).map((row) => {
    const { plan_id, character_id, character_name, character_color, due_at, reward_meso, ...fields } = row;
    const kind = classifyWeekTodo(fields);
    if (kind === "other" || (kind === "mission" && fields.doping === "")) fields.doping = null;
    const rewards = bossRewards(catalog, kind, fields.title, fields.party_size, Number(reward_meso));
    const todo: WeekTodo = {
      ...fields, kind, ...rewards, due_at: due_at.toISOString(),
      bossImageUrl: kind === "boss" ? bossImageUrl(icons, fields.title) : null,
      ...(runs.get(row.id) ?? emptyRunInfo()),
    };
    return { plan_id, character_id, character_name, character_color, todo };
  });

  function period(plan: Plan): WeekPeriod {
    const groups = new Map<string, Omit<WeekGroup, "totals">>();
    for (const { plan_id, character_id, character_name, character_color, todo } of rows) {
      if (plan_id !== plan.root_id) continue;
      let group = groups.get(character_id);
      if (!group) {
        group = {
          character: { id: character_id, name: character_name, color: character_color },
          bosses: [], missions: [], others: [],
        };
        groups.set(character_id, group);
      }
      if (todo.kind === "boss") group.bosses.push(todo);
      else if (todo.kind === "mission") group.missions.push(todo);
      else group.others.push(todo);
    }
    return {
      plan,
      groups: Array.from(groups.values(), (group) => ({
        ...group, totals: weekTotals([...group.bosses, ...group.missions, ...group.others]),
      })),
    };
  }

  const summary = buildWeekSummary(rows.map(({ plan_id, character_id, character_name, character_color, todo }) => ({
    ...todo, period: plan_id === weekly.root_id ? "w" : "m", characterId: character_id, characterName: character_name,
    characterColor: character_color,
  })));
  return { today, weekly: period(weekly), monthly: period(monthly), totals: weekTotals(rows.map(({ todo }) => todo)), summary };
}

export async function loadWeekSummary(sql: SqlClient, owner: OwnerId, now: Date): Promise<WeekSummary> {
  return (await loadWeek(sql, owner, now)).summary;
}
