import { expect, it } from "vitest";
import { createCharacter } from "../db/characters";
import { confirmDayPlan, reviseDayPlan } from "../db/day-plan";
import { createEntry } from "../db/entries";
import { loadObservation } from "../db/observation";
import { ensureCurrentPlans } from "../db/plans";
import { completeTodo } from "../db/runs";
import { listTodos } from "../db/todos";
import { useTestDatabase } from "./helpers/db";
import { OWNER_A, OWNER_B } from "./helpers/owners";

const sql = useTestDatabase();

it("scopes historical observations by owner and uses Seoul dates, skipping video days", async () => {
  const from = "2026-12-05";
  const to = "2026-12-06";
  const before = new Date(`${from}T09:00:00+09:00`);
  const now = new Date(`${to}T00:15:00+09:00`);
  const after = new Date(`${to}T00:30:00+09:00`);
  const foreign = await arrange(OWNER_B);
  const own = await arrange(OWNER_A);
  for (const [owner, fixture] of [[OWNER_A, own], [OWNER_B, foreign]] as const) {
    const result = await loadObservation(sql, owner, { from, to });
    expect(result.versions).toEqual([
      { id: fixture.first, date: to, created_at: now }, { id: fixture.second, date: to, created_at: after },
    ]);
    expect(result.picks).toMatchObject([
      { plan_id: fixture.first, todo_id: fixture.todo, block_no: 1 },
      { plan_id: fixture.second, todo_id: fixture.todo, block_no: 2 },
    ]);
    expect(result.runs).toMatchObject([{ todo_id: fixture.todo, run_date: to, done: true }]);
  }

  async function arrange(owner: typeof OWNER_A) {
    const character = await createCharacter(sql, owner, "Observation character");
    await createEntry(sql, owner, {
      character_id: character.id, title: "Observation boss", period_kind: "weekly",
      clear_minutes: 5, reward_meso: 0, party_size: 1, target_count: 3,
    });
    const { weekly } = await ensureCurrentPlans(sql, owner, before);
    const [todo] = await listTodos(sql, owner, { planRootId: weekly.root_id }, before);
    const pick = { todoId: todo.id, position: 1, plannedUnits: 1, blockNo: 1, blockLevel: 2 as const };
    const input = { picks: [pick], pickSource: "own" as const, budgetMinutes: 30 };
    await confirmDayPlan(sql, owner, input, before);
    await completeTodo(sql, owner, todo.id, before);
    const { plan: first } = await confirmDayPlan(sql, owner, input, now);
    const next = await reviseDayPlan(sql, owner, {
      ...input, picks: [{ ...pick, blockNo: 2 }], today: to, expectedVersionId: first.id,
    }, after);
    if (!("plan" in next)) throw new Error("Could not create the historical plan fixture.");
    await completeTodo(sql, owner, todo.id, after);
    return { first: first.id, second: next.plan.id, todo: todo.id };
  }
}, 30_000);
