import { describe, expect, it } from "vitest";
import * as characters from "../db/characters";
import * as entries from "../db/entries";
import * as limits from "../db/entry-limits";
import * as plans from "../db/plans";
import * as register from "../db/register";
import * as runs from "../db/runs";
import * as todos from "../db/todos";
import * as week from "../db/week";
import { useTestDatabase } from "./helpers/db";
import {
  createOwnerFixture, ownerSnapshot, OWNER_A, OWNER_B, OWNER_TEST_DAY as day, OWNER_TEST_NOW as now,
} from "./helpers/owners";

describe("database owner access", () => {
  const sql = useTestDatabase();

  it("isolates lists and rejects foreign reads and mutations in both directions", async () => {
    const a = await createOwnerFixture(sql, OWNER_A);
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
      await expect(ownerSnapshot(sql, other.owner)).resolves.toEqual(snapshot);
    }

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
});
