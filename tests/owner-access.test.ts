import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { deleteOwnerData } from "../db/account";
import { applyChanges } from "../db/changes";
import * as characters from "../db/characters";
import * as dayPlan from "../db/day-plan";
import * as entries from "../db/entries";
import * as limits from "../db/entry-limits";
import { buildExport, buildResponse } from "../db/export";
import * as improvement from "../db/improvement";
import { loadObservation } from "../db/observation";
import * as plans from "../db/plans";
import * as register from "../db/register";
import { lockRegistrationTodos, syncRecurringTodos } from "../db/registration-sync";
import * as retro from "../db/retro";
import * as runs from "../db/runs";
import * as todos from "../db/todos";
import * as week from "../db/week";
import * as weeklyRetro from "../db/weekly-retro";
import { useTestDatabase } from "./helpers/db";
import { databaseModules, matrix } from "./helpers/owner-matrix";
import {
  createOwnerFixture, ownerSnapshot, OWNER_A, OWNER_B, OWNER_TEST_DAY as day, OWNER_TEST_NOW as now,
} from "./helpers/owners";

describe("database owner access", () => {
  const sql = useTestDatabase();
  const calls = new Map<string, ReturnType<typeof vi.spyOn>>();
  const exercised = new Set<string>();

  beforeAll(() => {
    for (const [module, names] of Object.entries(matrix)) {
      const functions = databaseModules[`../../db/${module}.ts`] as Record<string, (...args: never[]) => unknown>;
      for (const name of names) calls.set(`${module}.${name}`, vi.spyOn(functions, name));
    }
  });

  afterEach(() => {
    // Vitest may clear call history between cases. Keep coverage across the suite.
    for (const [name, spy] of calls) {
      if (spy.mock.calls.length) exercised.add(name);
    }
  });

  afterAll(() => {
    const unexercised = [...calls.keys()].filter((name) => !exercised.has(name));
    vi.restoreAllMocks();
    expect(unexercised).toEqual([]);
  });

  it("deletes all six tables for only the requested owner and supports retries", async () => {
    for (const owner of [OWNER_A, OWNER_B]) {
      const { todo } = await createOwnerFixture(sql, owner);
      await runs.uncompleteTodo(sql, owner, todo.id, day);
      await dayPlan.confirmDayPlan(sql, owner, {
        picks: [{ todoId: todo.id, position: 1, plannedUnits: 1 }],
        pickSource: "own", budgetMinutes: 30,
      }, now);
      await runs.completeTodo(sql, owner, todo.id, now);
    }

    const a = await buildExport(sql, OWNER_A, now);
    const b = await buildExport(sql, OWNER_B, now);
    const counts = Object.fromEntries(Object.entries(a.tables).map(([table, rows]) => {
      expect(rows.length, table).toBeGreaterThan(0);
      const foreignIds = b.tables[table as keyof typeof b.tables].map((row) => row.id);
      expect(foreignIds.length, table).toBeGreaterThan(0);
      for (const row of rows) expect(foreignIds).not.toContain(row.id);
      return [table, rows.length];
    }));
    const bBefore = await ownerSnapshot(sql, OWNER_B);
    const authCounts = { auth_session: 0, auth_account: 0, auth_member: 0, auth_invitation: 0, auth_user: 0 };
    const [schema] = await sql`SELECT to_regclass('neon_auth."user"') AS auth_table`;
    expect(schema.auth_table).toBeNull();
    await expect(deleteOwnerData(sql, OWNER_A)).resolves.toEqual({ ...counts, ...authCounts });
    await expect(ownerSnapshot(sql, OWNER_A)).resolves.toEqual([{
      characters: null, entries: null, plans: null, todos: null, picks: null, runs: null,
    }]);
    await expect(ownerSnapshot(sql, OWNER_B)).resolves.toEqual(bBefore);
    await expect(buildExport(sql, OWNER_B, now)).resolves.toEqual(b);
    await expect(buildExport(sql, OWNER_A, now)).resolves.toMatchObject({
      tables: { game_character: [], entry: [], plan: [], todo: [], plan_pick: [], run_record: [] },
      retro: [],
    });
    await expect(deleteOwnerData(sql, OWNER_A)).resolves.toEqual({
      run_record: 0, plan_pick: 0, todo: 0, plan: 0, entry: 0, game_character: 0, ...authCounts,
    });
  }, 30_000);

  it("isolates lists and rejects foreign reads and mutations in both directions", async () => {
    const a = await createOwnerFixture(sql, OWNER_A);
    const empty = await todos.listWeekView(sql, OWNER_B, now);
    expect(empty.weekly.plan.root_id).not.toBe(a.plans.weekly.root_id);
    expect(empty.monthly.plan.root_id).not.toBe(a.plans.monthly.root_id);
    expect(empty.weekly.todos).toEqual([]);
    expect(empty.monthly.todos).toEqual([]);
    const b = await createOwnerFixture(sql, OWNER_B);
    expect(a.character.name).toBe(b.character.name);
    for (const [own, other] of [[a, b], [b, a]]) {
      const { owner } = own;
      const snapshot = await ownerSnapshot(sql, other.owner);
      const character = other.character.id;
      const entry = other.entry.root_id;
      const plan = other.plans.weekly.root_id;
      const todo = other.todo.id;
      const foreignEntryInput = { ...own.entry, character_id: character };
      await expect(characters.createCharacter(sql, owner, own.character.name)).rejects.toMatchObject({ field: "name" });
      await expect(characters.listCharacters(sql, owner)).resolves.toEqual([own.character]);
      await expect(characters.getCharacter(sql, owner, character)).resolves.toBeNull();
      await expect(characters.renameCharacter(sql, owner, character, "Changed")).resolves.toBeNull();
      await expect(characters.setCharacterOrder(sql, owner, character, 12)).resolves.toBeNull();
      await expect(characters.setCharacterColor(sql, owner, character, null)).rejects.toMatchObject({ field: "character_id" });
      await expect(characters.hideCharacter(sql, owner, character)).resolves.toBe(false);

      await expect(entries.listEntries(sql, owner)).resolves.toEqual([own.entry]);
      await expect(entries.listEntries(sql, owner, { character_id: character })).resolves.toEqual([]);
      await expect(entries.getActiveEntry(sql, owner, entry)).resolves.toBeNull();
      await expect(entries.getEntryHistory(sql, owner, entry)).resolves.toEqual([]);
      await expect(entries.createEntry(sql, owner, foreignEntryInput)).rejects.toMatchObject({ field: "character_id" });
      await expect(entries.editEntry(sql, owner, own.entry.root_id, own.entry.id, foreignEntryInput, now))
        .rejects.toMatchObject({ field: "character_id" });
      await expect(entries.editEntry(sql, owner, entry, other.entry.id, own.entry, now)).resolves.toEqual({ conflict: true });
      await expect(entries.deleteEntry(sql, owner, entry, now)).resolves.toBe(false);
      await expect(entries.setEntryOrder(sql, owner, entry, 12)).resolves.toBe(false);
      await expect(entries.hideEntry(sql, owner, entry, now)).resolves.toBe(false);
      await expect(entries.restoreEntry(sql, owner, entry, now)).resolves.toBe(false);
      await expect(entries.listHiddenEntries(sql, owner)).resolves.toEqual([]);
      await expect(limits.checkBossSlots(sql, owner, [{ character_id: character, requested: 1 }]))
        .rejects.toMatchObject({ field: "character_id" });

      await expect(register.loadRegistration(sql, owner)).resolves.toMatchObject({
        characters: [{ character: own.character, entries: [own.entry] }],
      });
      await expect(register.reorderEntries(sql, owner, [entry])).resolves.toBe(0);
      await expect(register.reorderOwnerEntries(sql, owner, character, [entry])).rejects.toMatchObject({ field: "root_id" });
      await expect(register.reorderOwnerEntries(sql, owner, own.character.id, [entry])).rejects.toMatchObject({ field: "root_id" });
      await expect(register.reorderCharacters(sql, owner, [character])).resolves.toBe(0);
      await expect(register.reorderCharacters(sql, owner, [character], true)).rejects.toMatchObject({ field: "id" });
      await expect(register.commitEntryLines(sql, owner, [{ line: 1, input: foreignEntryInput }], now))
        .rejects.toMatchObject({ field: "character_id" });

      await expect(plans.ensureCurrentPlans(sql, owner, now)).resolves.toEqual(own.plans);
      await expect(plans.ensurePeriodPlan(sql, owner, "weekly", now)).resolves.toEqual(own.plans.weekly);
      await expect(plans.listPlans(sql, owner)).resolves.toEqual(expect.arrayContaining(Object.values(own.plans)));
      expect(await plans.listPlans(sql, owner)).toHaveLength(2);
      await expect(plans.getPlan(sql, owner, plan)).resolves.toBeNull();
      await expect(plans.getPlanHistory(sql, owner, plan)).resolves.toEqual([]);
      await expect(plans.generateTodos(sql, owner, plan)).rejects.toMatchObject({ field: "plan_id" });
      await expect(plans.editPlan(sql, owner, plan, other.plans.weekly.id, {
        title: "Changed", success_criteria: "Changed", priority: 2, expected_minutes: 5,
      })).resolves.toEqual({ conflict: true });

      await expect(todos.getTodo(sql, owner, todo)).resolves.toBeNull();
      await expect(todos.deleteTodo(sql, owner, todo)).resolves.toBe(false);
      await expect(todos.updateTodo(sql, owner, todo, { title: "Changed" })).resolves.toBeNull();
      await expect(todos.updateTodo(sql, owner, own.todo.id, { character_id: character }))
        .rejects.toMatchObject({ field: "character_id" });
      await expect(todos.createTodo(sql, owner, plan, { title: "Foreign plan", expected_minutes: 0 }))
        .rejects.toMatchObject({ field: "plan_id" });
      await expect(todos.createTodo(sql, owner, own.plans.weekly.root_id, {
        title: "Foreign character", character_id: character, expected_minutes: 0,
      }))
        .rejects.toMatchObject({ field: "character_id" });
      await expect(todos.listTodos(sql, owner, { planRootId: plan }, now)).resolves.toEqual([]);
      await expect(todos.listTodos(sql, owner, {}, now)).resolves.toMatchObject([{ id: own.todo.id }]);
      await expect(todos.listWeekView(sql, owner, now)).resolves.toMatchObject({
        weekly: { todos: [{ id: own.todo.id }] }, monthly: { todos: [] },
      });
      const data = await week.loadWeek(sql, owner, now);
      expect(data.weekly.groups.map(({ character }) => character.id)).toEqual([own.character.id]);
      await expect(week.loadWeekSummary(sql, owner, now)).resolves.toEqual(data.summary);

      await expect(runs.listRuns(sql, owner, todo)).resolves.toEqual([]);
      await expect(runs.listRuns(sql, owner, own.todo.id)).resolves.toEqual([own.run]);
      await expect(runs.completeTodo(sql, owner, todo, now)).rejects.toMatchObject({ field: "todo_id" });
      await expect(runs.uncompleteTodo(sql, owner, todo, day)).resolves.toBe(false);
      await expect(runs.uncompleteTodo(sql, owner, todo, day, "plain")).rejects.toMatchObject({ field: "todo_id" });
      await expect(runs.setRunMinutes(sql, owner, todo, day, 10)).resolves.toBeNull();
      await expect(runs.setRunTimes(sql, owner, todo, day, null, null, now)).rejects.toMatchObject({ field: "todo_id" });
      await expect(runs.setRunDetails(sql, owner, todo, day, {
        actual_minutes: 8, started_at: null, ended_at: null,
      })).resolves.toBeNull();
      await expect(runs.setMissReason(sql, owner, todo, "Changed")).resolves.toBeNull();
      await expect(runs.deleteRun(sql, owner, todo, day)).resolves.toBe(false);
      const ownBeforeSync = await ownerSnapshot(sql, owner);
      const [lock, , registrationLock, sync] = await sql.transaction((tx) => [
        limits.lockBossCharacters(tx, owner, [character]),
        tx`SELECT set_config('pds.entry_retired', '1', true)`,
        lockRegistrationTodos(tx, owner, entry, now),
        syncRecurringTodos(tx, owner, entry, now),
      ]);
      expect(lock).toEqual([]);
      expect(registrationLock).toEqual([]);
      expect(sync).toEqual([]);
      await expect(ownerSnapshot(sql, owner)).resolves.toEqual(ownBeforeSync);

      await expect(register.reorderOwnerEntries(sql, owner, own.character.id, [entry, own.entry.root_id]))
        .rejects.toMatchObject({ field: "root_id" });
      await expect(register.reorderCharacters(sql, owner, [character, own.character.id], true))
        .rejects.toMatchObject({ field: "id" });
      await expect(ownerSnapshot(sql, owner)).resolves.toEqual(ownBeforeSync);
      await expect(register.reorderEntries(sql, owner, [entry, own.entry.root_id])).resolves.toBe(1);
      await expect(entries.getActiveEntry(sql, owner, own.entry.root_id)).resolves.toMatchObject({ sort_order: 1 });
      await expect(register.reorderCharacters(sql, owner, [character, own.character.id])).resolves.toBe(1);
      await expect(characters.getCharacter(sql, owner, own.character.id)).resolves.toMatchObject({ sort_order: 1 });
      await expect(ownerSnapshot(sql, other.owner)).resolves.toEqual(snapshot);
    }

    const event = await plans.createEventPlan(sql, a.owner, {
      title: "Private event", starts_at: now, ends_at: new Date(a.plans.weekly.ends_at),
      success_criteria: "Finish", priority: 2, expected_minutes: 0,
    });
    await expect(plans.listPlans(sql, a.owner, { kind: "event" })).resolves.toEqual([event]);
    await expect(plans.listPlans(sql, b.owner, { kind: "event" })).resolves.toEqual([]);

    await expect(sql`
      SELECT e.id FROM entry e JOIN entry root ON root.id = e.root_id WHERE e.owner_id IS DISTINCT FROM root.owner_id
      UNION ALL SELECT e.id FROM entry e JOIN game_character c ON c.id = e.character_id WHERE e.owner_id IS DISTINCT FROM c.owner_id
      UNION ALL SELECT p.id FROM plan p JOIN plan root ON root.id = p.root_id WHERE p.owner_id IS DISTINCT FROM root.owner_id
      UNION ALL SELECT t.id FROM todo t JOIN plan p ON p.id IN (t.plan_id, t.source_plan_id) WHERE t.owner_id IS DISTINCT FROM p.owner_id
      UNION ALL SELECT t.id FROM todo t JOIN entry e ON e.id IN (t.entry_id, t.entry_version_id) WHERE t.owner_id IS DISTINCT FROM e.owner_id
      UNION ALL SELECT t.id FROM todo t JOIN game_character c ON c.id = t.character_id WHERE t.owner_id IS DISTINCT FROM c.owner_id
      UNION ALL SELECT pick.id FROM plan_pick pick JOIN plan p ON p.id = pick.plan_id WHERE pick.owner_id IS DISTINCT FROM p.owner_id
      UNION ALL SELECT pick.id FROM plan_pick pick JOIN todo t ON t.id = pick.todo_id WHERE pick.owner_id IS DISTINCT FROM t.owner_id
      UNION ALL SELECT pick.id FROM plan_pick pick JOIN game_character c ON c.id = pick.character_id WHERE pick.owner_id IS DISTINCT FROM c.owner_id
      UNION ALL SELECT r.id FROM run_record r JOIN todo t ON t.id = r.todo_id WHERE r.owner_id IS DISTINCT FROM t.owner_id
    `).resolves.toEqual([]);
  }, 120_000);

  it("isolates daily plans, retros, improvements, batch edits and exports in both directions", async () => {
    async function arrange(fixture: Awaited<ReturnType<typeof createOwnerFixture>>, foreignTodo: string) {
      const { owner } = fixture;
      await runs.uncompleteTodo(sql, owner, fixture.todo.id, day);
      const input: dayPlan.ConfirmDayPlanInput = {
        picks: [{ todoId: fixture.todo.id, position: 1, plannedUnits: 1 }],
        pickSource: "own", budgetMinutes: 30,
      };
      const mixed = { ...input, picks: [...input.picks, { todoId: foreignTodo, position: 2, plannedUnits: 1 }] };
      await expect(dayPlan.confirmDayPlan(sql, owner, mixed, now)).rejects.toMatchObject({ field: "picks" });
      await expect(dayPlan.getDayPlan(sql, owner, day)).resolves.toBeNull();
      const daily = await dayPlan.confirmDayPlan(sql, owner, input, now);
      await expect(dayPlan.reviseDayPlan(sql, owner, { ...mixed, today: day, expectedVersionId: daily.plan.id }, now))
        .rejects.toMatchObject({ field: "picks" });
      await expect(dayPlan.getDayPlan(sql, owner, day)).resolves.toMatchObject({
        plan: { id: daily.plan.id }, picks: [{ todo_id: fixture.todo.id }],
      });
      await runs.completeTodo(sql, owner, fixture.todo.id, now, { actual_minutes: 8 });
      const root = fixture.plans.weekly.root_id;
      const closed = new Date(fixture.plans.weekly.ends_at);
      const saved = await improvement.saveImprovement(sql, owner, root, "Improve", closed);
      const nextTodos = await todos.listTodos(sql, owner, { planRootId: saved.target_plan.root_id }, closed);
      return { ...fixture, input, daily: daily.plan, root, closed, saved, nextTodos };
    }
    const fixtureA = await createOwnerFixture(sql, OWNER_A);
    const fixtureB = await createOwnerFixture(sql, OWNER_B);
    const a = await arrange(fixtureA, fixtureB.todo.id);
    const b = await arrange(fixtureB, fixtureA.todo.id);
    for (const [own, other] of [[a, b], [b, a]]) {
      const { owner, input, closed } = own;
      const snapshot = await ownerSnapshot(sql, other.owner);
      await expect(dayPlan.confirmDayPlan(sql, owner, other.input, now)).rejects.toMatchObject({ field: "picks" });
      await expect(dayPlan.reviseDayPlan(sql, owner, { ...input, today: day, expectedVersionId: other.daily.id }, now))
        .resolves.toEqual({ conflict: true });
      await expect(dayPlan.reviseDayPlan(sql, owner, { ...other.input, today: day, expectedVersionId: own.daily.id }, now))
        .rejects.toMatchObject({ field: "picks" });
      await expect(dayPlan.reorderDayPlan(sql, owner, { today: day, expectedVersionId: other.daily.id, order: [own.todo.id] }, now))
        .resolves.toEqual({ conflict: true });
      await expect(dayPlan.reorderDayPlan(sql, owner, { today: day, expectedVersionId: own.daily.id, order: [other.todo.id] }, now))
        .rejects.toMatchObject({ field: "picks" });
      await expect(dayPlan.getDayPlan(sql, owner, day)).resolves.toMatchObject({
        plan: { id: own.daily.id }, picks: [{ todo_id: own.todo.id }],
      });
      const history = await dayPlan.getDayPlanHistory(sql, owner, day);
      expect(history.map(({ plan, picks }) => [plan.id, picks.map(({ todo_id }) => todo_id)]))
        .toEqual([[own.daily.id, [own.todo.id]]]);
      const observation = await loadObservation(sql, owner, { from: day, to: day });
      expect(observation.versions.map(({ id }) => id)).toEqual([own.daily.id]);
      expect(observation.picks.map(({ todo_id }) => todo_id)).toEqual([own.todo.id]);
      expect(observation.runs.map(({ todo_id }) => todo_id)).toEqual([own.todo.id]);
      await expect(dayPlan.setPickMissReason(sql, owner, other.daily.id, other.todo.id, "Changed"))
        .rejects.toMatchObject({ field: "plan_id" });
      await expect(dayPlan.setPickMissReason(sql, owner, own.daily.id, other.todo.id, "Changed"))
        .rejects.toMatchObject({ field: "todo_id" });

      await expect(retro.getRetro(sql, owner, other.root, closed)).resolves.toBeNull();
      await expect(retro.getRetroByGroup(sql, owner, other.root, closed, "character")).resolves.toEqual([]);
      await expect(retro.getRetroEvidence(sql, owner, other.root, "all", closed)).resolves.toEqual([]);
      await expect(retro.getOverview(sql, owner, [other.root], closed)).resolves.toEqual([]);
      const retroHistory = await retro.listRetroHistory(sql, owner, {}, closed);
      expect(retroHistory.map(({ plan }) => plan.root_id).sort())
        .toEqual([own.root, own.plans.monthly.root_id, own.saved.target_plan.root_id].sort());
      await expect(weeklyRetro.getWeeklyRetro(sql, owner, other.root, closed)).resolves.toBeNull();
      await expect(weeklyRetro.getLatestClosedWeekRetro(sql, owner, closed)).resolves.toMatchObject({ planId: own.root });
      await expect(weeklyRetro.getPendingWeekRetro(sql, owner, closed)).resolves.toMatchObject({ plan: { root_id: own.root } });
      await expect(weeklyRetro.getWeekRetroImprovement(sql, owner, other.saved.target_plan.root_id)).resolves.toBeNull();
      await expect(weeklyRetro.decideWeekRetro(sql, owner, other.root, [], closed)).rejects.toMatchObject({ field: "plan_id" });
      const foreignChange = { entryId: other.entry.root_id, entryVersionId: other.entry.id, minutes: 8 };
      const mixedRetro = [{ entryId: own.entry.root_id, entryVersionId: own.entry.id, minutes: 8 }, foreignChange];
      await expect(weeklyRetro.getWeeklyRetro(sql, owner, own.root, closed)).resolves.toMatchObject({
        rows: expect.arrayContaining([expect.objectContaining({ entryId: own.entry.root_id, canUpdateRegistration: true })]),
      });
      const ownBeforeRetro = await ownerSnapshot(sql, owner);
      await expect(weeklyRetro.decideWeekRetro(sql, owner, own.root, [foreignChange], closed))
        .rejects.toMatchObject({ field: "entry_id" });
      await expect(weeklyRetro.decideWeekRetro(sql, owner, own.root, mixedRetro, closed))
        .rejects.toMatchObject({ field: "entry_id" });
      await expect(ownerSnapshot(sql, owner)).resolves.toEqual(ownBeforeRetro);
      await expect(improvement.saveImprovement(sql, owner, other.root, "Changed", closed))
        .rejects.toMatchObject({ field: "plan_id" });
      await expect(improvement.getImprovement(sql, owner, other.root)).resolves.toBeNull();
      await expect(improvement.removeImprovement(sql, owner, other.root)).resolves.toBe(false);
      const needingRetro = await improvement.listPlansNeedingRetro(sql, owner, closed);
      expect(needingRetro.map(({ plan }) => plan.root_id)).toEqual([own.plans.monthly.root_id]);
      const onChange = vi.fn();
      await expect(applyChanges(sql, owner, [
        { op: "character.rename", characterId: other.character.id, name: "Changed" },
        { op: "todo.done", todoId: other.todo.id, runDate: day, done: false },
        { op: "entry.edit", rootId: other.entry.root_id, expectedVersion: other.entry.id, fields: { title: "Changed" } },
        { op: "entry.delete", rootId: other.entry.root_id },
        { op: "entries.order", characterId: other.character.id, rootIds: [other.entry.root_id] },
        { op: "entries.order", characterId: own.character.id, rootIds: [own.entry.root_id, other.entry.root_id] },
        { op: "todo.miss", todoId: other.todo.id, reason: "Changed" },
        { op: "pick.miss", planId: other.daily.id, todoId: other.todo.id, reason: "Changed" },
        { op: "pick.miss", planId: own.daily.id, todoId: other.todo.id, reason: "Changed" },
        { op: "entry.hide", rootId: other.entry.root_id },
        { op: "entry.restore", rootId: other.entry.root_id },
      ], now, onChange)).resolves.toMatchObject({
        // Deleting a missing or inaccessible entry is an idempotent no-op.
        results: [false, false, false, true, false, false, false, false, false, false, false].map((ok, index) => ({ index, ok })),
      });
      await expect(applyChanges(sql, owner, [
        { op: "retro.decide", planId: other.root, changes: [] },
        { op: "retro.decide", planId: own.root, changes: mixedRetro },
      ], closed, onChange)).resolves.toMatchObject({ results: [{ ok: false }, { ok: false }] });
      expect(onChange).not.toHaveBeenCalled();
      await expect(ownerSnapshot(sql, owner)).resolves.toEqual(ownBeforeRetro);

      const exported = await buildExport(sql, owner, closed);
      expect(exported.tables.game_character.map(({ id }) => id)).toEqual([own.character.id]);
      expect(exported.tables.entry.map(({ id }) => id)).toEqual([own.entry.id]);
      expect(exported.tables.plan.map(({ id }) => id).sort())
        .toEqual([own.root, own.plans.monthly.id, own.daily.id, own.saved.target_plan.id].sort());
      expect(exported.tables.todo.map(({ id }) => id).sort())
        .toEqual([own.todo.id, ...own.nextTodos.map(({ id }) => id)].sort());
      expect(exported.tables.plan_pick.map(({ todo_id }) => todo_id)).toEqual([own.todo.id]);
      expect(exported.tables.run_record.map(({ todo_id }) => todo_id)).toEqual([own.todo.id]);
      expect(exported.retro.map(({ plan_root_id }) => plan_root_id).sort())
        .toEqual([own.root, own.plans.monthly.root_id, own.saved.target_plan.root_id].sort());
      const response = await buildResponse(sql, owner, closed);
      expect(response.status).toBe(200);
      const body = await response.text();
      expect(body).not.toMatch(/owner_id|neon_auth/);
      expect(JSON.parse(body)).toEqual(exported);
      await expect(ownerSnapshot(sql, other.owner)).resolves.toEqual(snapshot);
    }
    await expect(sql`
      SELECT pick.id FROM plan_pick pick
      JOIN plan p ON p.id = pick.plan_id JOIN todo t ON t.id = pick.todo_id
      JOIN game_character c ON c.id = pick.character_id
      WHERE pick.owner_id IS DISTINCT FROM p.owner_id OR pick.owner_id IS DISTINCT FROM t.owner_id
        OR pick.owner_id IS DISTINCT FROM c.owner_id
    `).resolves.toEqual([]);
  }, 120_000);
});
