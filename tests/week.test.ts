import { OWNER_A } from "./helpers/owners";
import { describe, expect, it, vi } from "vitest";
import { createCharacter, getCharacter, hideCharacter, setCharacterColor, setCharacterOrder } from "../db/characters";
import type { SqlClient } from "../db/client";
import { createEntry, deleteEntry, editEntry, listEntries } from "../db/entries";
import { buildExport } from "../db/export";
import { createEventPlan, ensureCurrentPlans, ensurePeriodPlan } from "../db/plans";
import { loadRegistration } from "../db/register";
import { completeTodo, deleteRun, uncompleteTodo } from "../db/runs";
import { createTodo, deleteTodo, listTodos } from "../db/todos";
import { loadWeek, loadWeekSummary } from "../db/week";
import { useTestDatabase } from "./helpers/db";

const before = new Date("2026-11-27T14:59:59.000Z");
const now = new Date("2026-11-27T15:00:00.000Z");
const next = new Date("2026-11-28T15:00:00.000Z");
const weeklyEntry = { period_kind: "weekly" as const, clear_minutes: 5, reward_meso: 0, party_size: 1 };

describe("week data", () => {
  const sql = useTestDatabase();

  it("syncs todos without runs, freezes progressed todos, and retains them on registration deletion", async () => {
    const beforeWeek = new Date("2026-11-24T15:00:00Z");
    const character = await createCharacter(sql, OWNER_A, "Hero");
    const base = { ...weeklyEntry, character_id: character.id, tags: ["mission"] };
    const open = await createEntry(sql, OWNER_A, { ...base, title: "Open" }, beforeWeek);
    const ready = await createEntry(sql, OWNER_A, { ...base, title: "Partial", target_count: 2 }, now);
    const past = await ensurePeriodPlan(sql, OWNER_A, "weekly", beforeWeek);
    const current = await ensurePeriodPlan(sql, OWNER_A, "weekly", now);
    await ensureCurrentPlans(sql, OWNER_A, now);
    const read = (planRootId: string) => listTodos(sql, OWNER_A, { planRootId }, now);
    const [openTodo, partialTodo] = await read(current.root_id);
    expect([openTodo.title, partialTodo.title]).toEqual(["Open", "Partial"]);
    await completeTodo(sql, OWNER_A, partialTodo.id, now, { units: 1 });

    const edited = await editEntry(sql, OWNER_A, open.root_id, open.id, {
      ...base, title: "Renamed", memo: "new", clear_minutes: null, target_count: 4,
    }, now);
    if (!("id" in edited)) throw new Error("Expected an edit.");
    await expect(editEntry(sql, OWNER_A, open.root_id, open.id, { ...base, title: "Stale" }, now))
      .resolves.toEqual({ conflict: true });
    await expect(editEntry(sql, OWNER_A, ready.root_id, ready.id, {
      ...base, title: "Future title", clear_minutes: 20, target_count: 1,
    }, now)).resolves.toHaveProperty("id");
    const synced = await read(current.root_id);
    expect(synced).toMatchObject([
      { id: openTodo.id, title: "Renamed", note: "new", expected_minutes: null, target_count: 4, entry_version_id: edited.id },
      { id: partialTodo.id, title: "Partial", expected_minutes: 10, target_count: 2, entry_version_id: ready.id, done_n: 1 },
    ]);
    await expect(deleteEntry(sql, OWNER_A, open.root_id, now)).resolves.toBe(true);
    await expect(deleteEntry(sql, OWNER_A, ready.root_id, now)).resolves.toBe(true);
    await ensureCurrentPlans(sql, OWNER_A, now);
    expect(await read(current.root_id)).toEqual([synced[1]]);
    expect(await read(past.root_id)).toMatchObject([{ title: "Open", expected_minutes: 5 }]);
  }, 30_000);

  it("hides a character from live views and generation while retaining its data and releasing its name", async () => {
    const character = await createCharacter(sql, OWNER_A, "Hero");
    const entry = await createEntry(sql, OWNER_A, { ...weeklyEntry, character_id: character.id, title: "Boss" });
    const { weekly } = await ensureCurrentPlans(sql, OWNER_A, now);
    const [todo] = await listTodos(sql, OWNER_A, { planRootId: weekly.root_id }, now);
    await completeTodo(sql, OWNER_A, todo.id, now);
    await expect(hideCharacter(sql, OWNER_A, character.id)).resolves.toBe(true);
    await expect(getCharacter(sql, OWNER_A, character.id)).resolves.toBeNull();
    await expect(listEntries(sql, OWNER_A)).resolves.toEqual([]);
    await expect(loadRegistration(sql, OWNER_A)).resolves.toEqual({ characters: [], hidden: [] });
    await expect(loadWeek(sql, OWNER_A, now)).resolves.toMatchObject({
      weekly: { groups: [] }, summary: { weekly: { characters: [], totals: { items: 0 } } },
    });
    const nextWeek = await ensurePeriodPlan(sql, OWNER_A, "weekly", now, "next");
    await expect(sql`SELECT id FROM todo WHERE plan_id = ${nextWeek.root_id}`).resolves.toEqual([]);
    const replacement = await createCharacter(sql, OWNER_A, character.name);
    expect(replacement.id).not.toBe(character.id);
    const snapshot = await buildExport(sql, OWNER_A, now);
    expect(snapshot.tables.game_character).toMatchObject([
      { id: character.id, use_yn: "N" }, { id: replacement.id, use_yn: "Y" },
    ]);
    expect(snapshot.tables.entry).toMatchObject([{ id: entry.id }]);
    expect(snapshot.tables.run_record).toMatchObject([{ todo_id: todo.id, done: true }]);
  }, 30_000);

  it("a boss todo carries the doping of the current registration, not of its snapshot", async () => {
    const character = await createCharacter(sql, OWNER_A, "D");
    const entry = await createEntry(sql, OWNER_A, { ...weeklyEntry, title: "하드 스우", character_id: character.id, tags: ["boss"], doping: "콜렉터" });
    expect((await loadWeek(sql, OWNER_A, now)).weekly.groups[0].bosses[0].doping).toBe("콜렉터");
    await editEntry(sql, OWNER_A, entry.root_id, entry.id, { ...entry, doping: "풀도핑" });
    expect((await loadWeek(sql, OWNER_A, now)).weekly.groups[0].bosses[0].doping).toBe("풀도핑");
  }, 30_000);

  it("loads summary and tile rewards from the current schedule and catalog", async () => {
    const character = await createCharacter(sql, OWNER_A, "A");
    const second = await createCharacter(sql, OWNER_A, "계정");
    await setCharacterColor(sql, OWNER_A, character.id, "#c5cbea");
    await createEntry(sql, OWNER_A, {
      ...weeklyEntry, title: "카오스 자쿰", character_id: character.id, party_size: 3, tags: ["boss"],
    });
    await createEntry(sql, OWNER_A, {
      ...weeklyEntry, title: "하드 검은 마법사", period_kind: "monthly", character_id: character.id,
      party_size: 6, tags: ["boss"],
    });
    await createEntry(sql, OWNER_A, {
      ...weeklyEntry, title: "드래곤 아일랜드", period_kind: "monthly", character_id: second.id, tags: ["mission"],
    });
    const { weekly } = await ensureCurrentPlans(sql, OWNER_A, now);
    const [boss] = await listTodos(sql, OWNER_A, { planRootId: weekly.root_id }, now);
    await completeTodo(sql, OWNER_A, boss.id, now);

    const data = await loadWeek(sql, OWNER_A, now);
    expect(data.weekly.groups[0].character).toEqual({ id: character.id, name: "A", color: "#c5cbea" });
    expect(data.weekly.groups[0].bosses[0]).toMatchObject({
      bossImageUrl: "/maple/boss-icons/1.png", meso: 4_040_000 / 3, cubes: { gold: 0, silver: 0, bronze: 0 }, doping: "base",
    });
    expect(data.monthly.groups.find((g) => g.character.id === second.id)?.missions[0].doping).toBeNull(); // missions carry none
    expect(data.summary.weekly.totals).toMatchObject({ earnedMeso: 4_040_000 / 3, doneItems: 1, doneMinutes: 5 });
    expect(data.summary.monthly.totals).toMatchObject({
      confirmedMeso: 77_500_000, confirmedCubes: { gold: 0, silver: 8, bronze: 24 }, items: 2,
    });
    expect(data.summary.monthly.characters.map(({ name }) => name)).toEqual(["A", "계정"]);
    expect(data.summary.weekly.characters[0].color).toBe("#c5cbea");
    expect(data.summary.monthly.characters.map(({ color }) => color)).toEqual(["#c5cbea", null]);
    await expect(loadWeekSummary(sql, OWNER_A, now)).resolves.toEqual(data.summary);
  }, 30_000);

  it("groups both current periods and preserves registration ordering, metadata and Seoul run days", async () => {
    const a = await createCharacter(sql, OWNER_A, "A");
    const b = await createCharacter(sql, OWNER_A, "B");
    const c = await createCharacter(sql, OWNER_A, "C");
    await setCharacterOrder(sql, OWNER_A, a.id, 4);
    const moved = await createEntry(sql, OWNER_A, { ...weeklyEntry, title: "Moved", character_id: b.id, sort_order: 5 });
    const deleted = await createEntry(sql, OWNER_A, { ...weeklyEntry, title: "Deleted registration", character_id: b.id, sort_order: 0 });
    await createEntry(sql, OWNER_A, { ...weeklyEntry, title: "Later boss", character_id: b.id, sort_order: 4 });
    await createEntry(sql, OWNER_A, {
      ...weeklyEntry, title: "Hunt", character_id: b.id, tags: ["mission"], target_count: 6, sort_order: 3,
    });
    await createEntry(sql, OWNER_A, { ...weeklyEntry, title: "Other character", character_id: a.id });
    await createEntry(sql, OWNER_A, { ...weeklyEntry, title: "Monthly boss", character_id: a.id, period_kind: "monthly" });
    await createEntry(sql, OWNER_A, { ...weeklyEntry, title: "Monthly mission", period_kind: "monthly", character_id: c.id, tags: ["mission"] });
    const { weekly, monthly } = await ensureCurrentPlans(sql, OWNER_A, before);
    const hand = await createTodo(sql, OWNER_A, weekly.root_id, {
      title: "Hand-made", note: "Todo note", expected_minutes: 4, character_id: a.id,
    });
    const event = await createEventPlan(sql, OWNER_A, {
      title: "Event", success_criteria: "Done", priority: 1, expected_minutes: 0,
      starts_at: new Date("2026-11-01T15:00:00.000Z"), ends_at: before,
    });
    await sql`
      INSERT INTO todo (owner_id, plan_id, source_plan_id, title, tags, due_at)
      VALUES (${OWNER_A}, ${weekly.root_id}, ${event.root_id}, 'Improve', ARRAY['improvement'], ${weekly.ends_at})
    `;
    await expect(editEntry(sql, OWNER_A, moved.root_id, moved.id, { ...moved, sort_order: -3, memo: "New memo", party_size: 3 }))
      .resolves.toHaveProperty("id");
    await deleteEntry(sql, OWNER_A, deleted.root_id);
    const hunt = (await listTodos(sql, OWNER_A, { planRootId: weekly.root_id, q: "Hunt" }, now))[0];
    await completeTodo(sql, OWNER_A, hunt.id, before, { units: 3, actual_minutes: 5 });
    await completeTodo(sql, OWNER_A, hunt.id, now, { units: 2, actual_minutes: 6 });
    await uncompleteTodo(sql, OWNER_A, hunt.id, "2026-11-28");
    await completeTodo(sql, OWNER_A, hunt.id, next, { units: 1, actual_minutes: 7 });
    await deleteRun(sql, OWNER_A, hunt.id, "2026-11-29");

    const old = await loadWeek(sql, OWNER_A, before);
    expect(old.today).toBe("2026-11-27");
    expect(old.weekly.groups[0].missions[0]).toMatchObject({ today_units: 3, today_done: true, other_days_units: 0 });
    const data = await loadWeek(sql, OWNER_A, now);
    expect(data.today).toBe("2026-11-28");
    expect(data.weekly.plan.root_id).toBe(weekly.root_id);
    expect(data.monthly.plan.root_id).toBe(monthly.root_id);
    expect(data.weekly.groups.map(({ character }) => character.id)).toEqual([b.id, a.id]);
    expect(data.monthly.groups.map(({ character }) => character.id)).toEqual([c.id, a.id]);
    const [group, other] = data.weekly.groups;
    expect(group.bosses.map(({ title }) => title)).toEqual(["Moved", "Deleted registration", "Later boss"]);
    expect(group.bosses[0]).toMatchObject({ party_size: 1, memo: "", due_at: weekly.ends_at });
    expect(group.bosses[1].party_size).toBe(1);
    expect(group.missions).toMatchObject([{
      id: hunt.id, kind: "mission", today_units: 2, today_done: false, other_days_units: 3,
      last_run_date: "2026-11-28", last_run_minutes: 6, actual_minutes: 5, done_n: 3, is_done: false,
    }]);
    expect(other.others.map(({ id }) => id)).toEqual([hand.id]);
    expect(other.others[0]).toMatchObject({ kind: "other", party_size: null, memo: "Todo note", last_run_date: null });
    expect(data.monthly.groups[0].missions[0].title).toBe("Monthly mission");
    expect(data.monthly.groups[1].bosses[0].title).toBe("Monthly boss");
    expect(group.totals).toEqual({ total_todos: 4, done_todos: 0, remaining_todos: 4, remaining_minutes: 30 });
    expect(data.totals).toEqual({ total_todos: 8, done_todos: 0, remaining_todos: 8, remaining_minutes: 49 });
  }, 30_000);

  it("creates the new week's snapshot and backfills a later registration during parallel page loads", async () => {
    const character = await createCharacter(sql, OWNER_A, "A");
    const owned = { ...weeklyEntry, character_id: character.id };
    const original = await createEntry(sql, OWNER_A, { ...owned, title: "Original", target_count: 2 });
    const previous = await loadWeek(sql, OWNER_A, new Date("2026-11-24T15:00:00Z"));
    const newWeek = new Date(previous.weekly.plan.ends_at);
    const loadInParallel = () => Promise.all(Array.from({ length: 3 }, () => loadWeek(sql, OWNER_A, newWeek)));
    const [fresh, ...otherLoads] = await loadInParallel();
    expect(otherLoads).toEqual([fresh, fresh]);
    expect(fresh.weekly.plan).toMatchObject({ starts_at: newWeek.toISOString(), expected_minutes: 10 });
    expect(fresh.weekly.plan.root_id).not.toBe(previous.weekly.plan.root_id);
    expect(fresh.monthly.plan).toEqual(previous.monthly.plan);

    const later = await createEntry(sql, OWNER_A, { ...owned, title: "Later" });
    const [backfilled, ...otherBackfills] = await loadInParallel();
    expect(otherBackfills).toEqual([backfilled, backfilled]);
    expect(backfilled.weekly.plan).toEqual(fresh.weekly.plan);
    const todos = await sql`
      SELECT entry_id, expected_minutes FROM todo
      WHERE plan_id = ${fresh.weekly.plan.root_id} ORDER BY entry_id
    `;
    expect(todos).toEqual([
      { entry_id: original.root_id, expected_minutes: fresh.weekly.plan.expected_minutes },
      { entry_id: later.root_id, expected_minutes: 5 },
    ]);
    expect(backfilled.totals.total_todos).toBe(2);
  }, 30_000);

  it("loads an up-to-date page in two read-only requests regardless of todo count", async () => {
    const character = await createCharacter(sql, OWNER_A, "A");
    await createEntry(sql, OWNER_A, { ...weeklyEntry, character_id: character.id, title: "Deleted todo" });
    const { weekly } = await ensureCurrentPlans(sql, OWNER_A, now);
    const [generated] = await listTodos(sql, OWNER_A, { planRootId: weekly.root_id }, now);
    await deleteTodo(sql, OWNER_A, generated.id);
    const readOnly = { isolationLevel: "ReadCommitted", readOnly: true } as const;
    const tagged = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const [rows] = await sql.transaction((tx) => [tx(strings, ...values)], readOnly);
      return rows;
    });
    const query = vi.fn(sql.query);
    let batchStatements = 0;
    const transaction = vi.fn<SqlClient["transaction"]>((build, options) => {
      const readOptions = { ...options, readOnly: true };
      return sql.transaction((tx) => {
        const statements = build(tx);
        batchStatements += statements.length;
        return statements;
      }, readOptions);
    });
    const counted: SqlClient = Object.assign(tagged, {
      query,
      transaction,
    });
    const first = await loadWeek(counted, OWNER_A, now);
    expect(first.totals.total_todos).toBe(0);
    const counts = () => [tagged.mock.calls.length, query.mock.calls.length, transaction.mock.calls.length, batchStatements];
    expect(counts()).toEqual([1, 0, 1, 2]);
    await sql`
      INSERT INTO todo (owner_id, plan_id, title, due_at, character_id)
      SELECT ${OWNER_A}, ${weekly.root_id}, 'Todo ' || n, ${now}, ${character.id} FROM generate_series(1, 30) n
    `;
    tagged.mockClear();
    query.mockClear();
    transaction.mockClear();
    batchStatements = 0;
    const expanded = await loadWeek(counted, OWNER_A, now);
    expect(expanded.totals.total_todos).toBe(30);
    expect(counts()).toEqual([1, 0, 1, 2]);
  }, 30_000);
});
