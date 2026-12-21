import { OWNER_A } from "./helpers/owners";
import { describe, expect, it } from "vitest";
import { createCharacter, getCharacter, listCharacters, renameCharacter, setCharacterColor, setCharacterOrder } from "../db/characters";
import { createEntry, deleteEntry, editEntry, getEntryHistory, hideEntry, listEntries, listHiddenEntries, restoreEntry } from "../db/entries";
import { completeTodo, listRuns, uncompleteTodo } from "../db/runs";
import { getTodo, listTodos } from "../db/todos";
import { type EntryInput, ValidationError } from "../lib/validate";
import { useTestDatabase } from "./helpers/db";

const base: EntryInput = {
  title: "Boss",
  period_kind: "weekly",
  clear_minutes: 5,
  reward_meso: "9007199254740991",
  party_size: 1,
  tags: ["mission", "with, commas"],
};

describe("characters and registrations", () => {
  const sql = useTestDatabase();

  it("creates, renames and reorders characters with deterministic ties", async () => {
    const first = await createCharacter(sql, OWNER_A, "  아크  ");
    const second = await createCharacter(sql, OWNER_A, "팔라딘");
    const third = await createCharacter(sql, OWNER_A, "Job 'quote'");
    expect(first).toEqual({
      id: expect.any(String), name: "아크", sort_order: 0, created_at: expect.any(String), color: null,
    });
    expect(new Date(first.created_at).toISOString()).toBe(first.created_at);
    await expect(createCharacter(sql, OWNER_A, " 아크 ")).rejects.toMatchObject({ field: "name" });
    await expect(renameCharacter(sql, OWNER_A, second.id, "아크")).rejects.toMatchObject({ field: "name" });
    await expect(renameCharacter(sql, OWNER_A, second.id, "  듀얼블레이드 ")).resolves.toMatchObject({
      id: second.id, name: "듀얼블레이드",
    });
    await expect(setCharacterOrder(sql, OWNER_A, third.id, -1)).resolves.toMatchObject({
      id: third.id, sort_order: -1,
    });
    expect((await listCharacters(sql, OWNER_A)).map(({ id }) => id)).toEqual([third.id, first.id, second.id]);
  });

  it("sets and clears a character color in place and validates the ID and palette", async () => {
    const character = await createCharacter(sql, OWNER_A, "Hero");
    const color = "#f0c0bc";
    await expect(setCharacterColor(sql, OWNER_A, character.id, color)).resolves.toBe(true);
    await expect(setCharacterColor(sql, OWNER_A, character.id, color)).resolves.toBe(false);
    await expect(getCharacter(sql, OWNER_A, character.id)).resolves.toEqual({ ...character, color });
    await expect(listCharacters(sql, OWNER_A)).resolves.toEqual([{ ...character, color }]);
    for (const invalid of ["#ff0000", "", 123, "#B5E0C8", " #b5e0c8"]) {
      await expect(setCharacterColor(sql, OWNER_A, character.id, invalid)).rejects.toMatchObject({
        name: "ValidationError", field: "color",
      });
    }
    for (const id of ["999", "invalid"]) {
      await expect(setCharacterColor(sql, OWNER_A, id, color)).rejects.toMatchObject({
        name: "ValidationError", field: "character_id", message: "캐릭터를 확인하세요.",
      });
    }
    await expect(getCharacter(sql, OWNER_A, character.id)).resolves.toEqual({ ...character, color });
    await expect(setCharacterColor(sql, OWNER_A, character.id, null)).resolves.toBe(true);
    await expect(getCharacter(sql, OWNER_A, character.id)).resolves.toEqual(character);
    await expect(listCharacters(sql, OWNER_A)).resolves.toEqual([character]);
  });

  it("keeps the original and two edits under the same root in version order", async () => {
    const owned = { ...base, character_id: (await createCharacter(sql, OWNER_A, "Owner")).id };
    const original = await createEntry(sql, OWNER_A, owned);
    expect(original).toMatchObject({
      id: expect.any(String), reward_meso: base.reward_meso, tags: base.tags, use_yn: "Y",
    });
    expect(original.id).toBe(original.root_id);
    expect(new Date(original.created_at).toISOString()).toBe(original.created_at);

    const first = await editEntry(sql, OWNER_A, original.root_id, original.id, { ...owned, clear_minutes: 8 });
    if (!("id" in first)) throw new Error("First edit unexpectedly conflicted.");
    const second = await editEntry(sql, OWNER_A, original.root_id, first.id, { ...owned, title: "New", memo: "edit two" });
    if (!("id" in second)) throw new Error("Second edit unexpectedly conflicted.");
    const history = await getEntryHistory(sql, OWNER_A, original.root_id);
    expect(history).toEqual([
      { ...original, use_yn: "N" },
      { ...original, id: first.id, use_yn: "N", clear_minutes: 8, created_at: expect.any(String) },
      { ...original, id: second.id, title: "New", memo: "edit two", created_at: expect.any(String) },
    ]);
  });

  it("enforces current title uniqueness per character and requires an owner", async () => {
    const first = await createCharacter(sql, OWNER_A, "First");
    const second = await createCharacter(sql, OWNER_A, "Second");
    const entry = await createEntry(sql, OWNER_A, { ...base, character_id: first.id });
    await expect(createEntry(sql, OWNER_A, { ...base, character_id: first.id })).rejects.toMatchObject({ field: "title" });
    await expect(createEntry(sql, OWNER_A, { ...base, character_id: second.id })).resolves.toMatchObject({ title: base.title });
    await expect(deleteEntry(sql, OWNER_A, entry.root_id)).resolves.toBe(true);
    await expect(createEntry(sql, OWNER_A, { ...base, character_id: first.id })).resolves.toMatchObject({ title: base.title });
    await expect(createEntry(sql, OWNER_A, base)).rejects.toMatchObject({ field: "character_id" });
    await expect(createEntry(sql, OWNER_A, { ...base, character_id: null })).rejects.toMatchObject({ field: "character_id" });
  });

  it("requires an existing character when a character ID is supplied", async () => {
    const input = { ...base, character_id: "9223372036854775807" };
    await expect(createEntry(sql, OWNER_A, input)).rejects.toBeInstanceOf(ValidationError);
    await expect(createEntry(sql, OWNER_A, input)).rejects.toMatchObject({ field: "character_id" });
  });

  it("saves exactly one of five parallel edits of the same version", async () => {
    const owned = { ...base, character_id: (await createCharacter(sql, OWNER_A, "Owner")).id };
    const original = await createEntry(sql, OWNER_A, owned);
    const results = await Promise.all(
      [1, 2, 3, 4, 5].map((attempt) =>
        editEntry(sql, OWNER_A, original.root_id, original.id, { ...owned, memo: String(attempt) }),
      ),
    );
    const history = await getEntryHistory(sql, OWNER_A, original.root_id);
    expect(history).toHaveLength(2);
    expect(history[0]).toEqual({ ...original, use_yn: "N" });
    expect(history[1]).toMatchObject({ root_id: original.root_id, use_yn: "Y" });
    expect(results.filter((result) => "conflict" in result)).toEqual(Array(4).fill({ conflict: true }));
    expect(results.filter((result) => "id" in result)).toEqual([{ id: history[1].id }]);
    expect(history[1].memo).toBe(String(results.findIndex((result) => "id" in result) + 1));
  });

  it("returns a conflict after deletion and never resurrects the entry", async () => {
    const owned = { ...base, character_id: (await createCharacter(sql, OWNER_A, "Owner")).id };
    const original = await createEntry(sql, OWNER_A, owned);
    await expect(deleteEntry(sql, OWNER_A, original.root_id)).resolves.toBe(true);
    await expect(editEntry(sql, OWNER_A, original.root_id, original.id, owned)).resolves.toEqual({ conflict: true });
    await expect(deleteEntry(sql, OWNER_A, original.root_id)).resolves.toBe(false);
    await expect(getEntryHistory(sql, OWNER_A, original.root_id)).resolves.toEqual([{ ...original, use_yn: "N" }]);
  });

  it("syncs a todo without runs at the start of the new week and leaves the ended week intact", async () => {
    const before = new Date("2026-11-26T00:00:00Z");
    const owned = { ...base, character_id: (await createCharacter(sql, OWNER_A, "Owner")).id };
    const original = await createEntry(sql, OWNER_A, owned, before);
    const [ended] = await listTodos(sql, OWNER_A, {}, before);
    const now = new Date(ended.due_at!);
    const edited = await editEntry(sql, OWNER_A, original.root_id, original.id, {
      ...owned, title: "New", clear_minutes: 8, target_count: 3,
    }, now);
    if (!("id" in edited)) throw new Error("Edit unexpectedly conflicted.");

    await expect(getTodo(sql, OWNER_A, ended.id)).resolves.toEqual(ended);
    const todos = await listTodos(sql, OWNER_A, {}, now);
    expect(todos).toHaveLength(2);
    expect(todos.find((todo) => todo.plan_id !== ended.plan_id)).toMatchObject({
      entry_id: original.root_id, entry_version_id: edited.id, title: "New", expected_minutes: 24, target_count: 3,
    });
  }, 30_000);

  it("keeps the original todo version and minutes after check, undo, edit and recheck", async () => {
    const now = new Date("2026-11-28T00:00:00Z");
    const owned = { ...base, character_id: (await createCharacter(sql, OWNER_A, "Owner")).id };
    const original = await createEntry(sql, OWNER_A, owned, now);
    const [todo] = await listTodos(sql, OWNER_A, {}, now);
    const completed = await completeTodo(sql, OWNER_A, todo.id, now, undefined, "plain");
    if (!("run" in completed)) throw new Error("First check unexpectedly skipped.");
    await expect(uncompleteTodo(sql, OWNER_A, todo.id, completed.run.run_date, "plain")).resolves.toBe(true);
    await expect(listRuns(sql, OWNER_A, todo.id)).resolves.toMatchObject([{ id: completed.run.id, done: false, use_yn: "Y" }]);

    await expect(editEntry(sql, OWNER_A, original.root_id, original.id, { ...owned, clear_minutes: 8, target_count: 3 }, now))
      .resolves.toEqual({ id: expect.any(String) });
    await expect(getTodo(sql, OWNER_A, todo.id)).resolves.toMatchObject({
      entry_version_id: original.id, expected_minutes: 5, target_count: 1, is_done: false,
    });
    await expect(completeTodo(sql, OWNER_A, todo.id, now, undefined, "plain")).resolves.toMatchObject({
      run: { id: completed.run.id, done: true },
      todo: { entry_version_id: original.id, expected_minutes: 5, target_count: 1, is_done: true },
    });
  }, 30_000);

  it.each([
    { runState: "none", visible: false },
    { runState: "done", visible: true },
    { runState: "undone", visible: false },
  ])("preserves retirement behavior with run state $runState", async ({ runState, visible }) => {
    const now = new Date("2026-11-28T00:00:00Z");
    const owned = { ...base, character_id: (await createCharacter(sql, OWNER_A, "Owner")).id };
    const original = await createEntry(sql, OWNER_A, owned, now);
    const [todo] = await listTodos(sql, OWNER_A, {}, now);
    if (runState !== "none") await completeTodo(sql, OWNER_A, todo.id, now);
    if (runState === "undone") await uncompleteTodo(sql, OWNER_A, todo.id, "2026-11-28");

    await expect(deleteEntry(sql, OWNER_A, original.root_id, now)).resolves.toBe(true);
    expect((await getTodo(sql, OWNER_A, todo.id)) !== null).toBe(visible);
  }, 30_000);

  it("keeps the old row current when PostgreSQL rejects the replacement", async () => {
    const owned = { ...base, character_id: (await createCharacter(sql, OWNER_A, "Owner")).id };
    const original = await createEntry(sql, OWNER_A, owned);
    await createEntry(sql, OWNER_A, { ...owned, title: "Taken" });
    await expect(editEntry(sql, OWNER_A, original.root_id, original.id, { ...owned, title: "Taken" }))
      .rejects.toMatchObject({ field: "title" });
    await expect(getEntryHistory(sql, OWNER_A, original.root_id)).resolves.toEqual([original]);
  });

  it("lists current entries ordered by sort order and ID, with both filters", async () => {
    const character = await createCharacter(sql, OWNER_A, "Character");
    const second = await createCharacter(sql, OWNER_A, "Second");
    const original = await createEntry(sql, OWNER_A, { ...base, character_id: character.id });
    const monthly = await createEntry(sql, OWNER_A, { ...base, character_id: second.id, title: "Monthly", period_kind: "monthly", sort_order: -1 });
    const weekly = await createEntry(sql, OWNER_A, { ...base, character_id: second.id, title: "Weekly", sort_order: 0 });
    const deleted = await createEntry(sql, OWNER_A, { ...base, character_id: second.id, title: "Deleted" });
    await deleteEntry(sql, OWNER_A, deleted.root_id);
    const edited = await editEntry(sql, OWNER_A, original.root_id, original.id, { ...base, character_id: character.id });
    if (!("id" in edited)) throw new Error("Edit unexpectedly conflicted.");

    const ids = async (filters?: Parameters<typeof listEntries>[2]) =>
      (await listEntries(sql, OWNER_A, filters)).map(({ id }) => id);
    await expect(ids()).resolves.toEqual([monthly.id, weekly.id, edited.id]);
    await expect(ids({ period_kind: "weekly" })).resolves.toEqual([weekly.id, edited.id]);
    await expect(ids({ character_id: character.id })).resolves.toEqual([edited.id]);
    await expect(ids({ character_id: second.id })).resolves.toEqual([monthly.id, weekly.id]);
    await expect(ids({ character_id: character.id, period_kind: "monthly" })).resolves.toEqual([]);
    await expect(ids({ character_id: second.id, period_kind: "monthly" })).resolves.toEqual([monthly.id]);
  });
  it("hides a mission like a delete (entry and todo vanish) and restores it with its todo", async () => {
    const now = new Date("2026-11-28T00:00:00Z");
    const character = await createCharacter(sql, OWNER_A, "Owner");
    const mission = await createEntry(sql, OWNER_A, { ...base, character_id: character.id, title: "Mission" }, now);
    const boss = await createEntry(sql, OWNER_A, { ...base, character_id: character.id, title: "Boss", tags: ["boss"] }, now);
    expect(await listTodos(sql, OWNER_A, {}, now)).toHaveLength(2);

    await expect(hideEntry(sql, OWNER_A, boss.root_id, now)).resolves.toBe(false); // bosses cannot be hidden
    await expect(hideEntry(sql, OWNER_A, mission.root_id, now)).resolves.toBe(true);
    await expect(hideEntry(sql, OWNER_A, mission.root_id, now)).resolves.toBe(false);
    expect((await listEntries(sql, OWNER_A)).map((e) => e.title)).toEqual(["Boss"]);
    expect((await listTodos(sql, OWNER_A, {}, now)).map((t) => t.title)).toEqual(["Boss"]);
    expect((await listHiddenEntries(sql, OWNER_A)).map((e) => e.root_id)).toEqual([mission.root_id]);
    await expect(deleteEntry(sql, OWNER_A, mission.root_id, now)).resolves.toBe(false); // hidden is not live

    await expect(restoreEntry(sql, OWNER_A, mission.root_id, now)).resolves.toBe(true);
    await expect(restoreEntry(sql, OWNER_A, mission.root_id, now)).resolves.toBe(false);
    expect((await listEntries(sql, OWNER_A)).map((e) => e.title)).toEqual(["Mission", "Boss"]);
    expect((await listTodos(sql, OWNER_A, {}, now)).map((t) => t.title).sort()).toEqual(["Boss", "Mission"]);
    await expect(listHiddenEntries(sql, OWNER_A)).resolves.toEqual([]);
  }, 30_000);

  it("a hidden mission with a done record leaves the todo list; restoring brings it back with the record", async () => {
    const now = new Date("2026-11-28T00:00:00Z");
    const character = await createCharacter(sql, OWNER_A, "Owner");
    const mission = await createEntry(sql, OWNER_A, { ...base, character_id: character.id, title: "Mission" }, now);
    const [todo] = await listTodos(sql, OWNER_A, {}, now);
    await completeTodo(sql, OWNER_A, todo.id, now, undefined, "plain");
    await hideEntry(sql, OWNER_A, mission.root_id, now);
    expect(await listTodos(sql, OWNER_A, {}, now)).toHaveLength(0);
    expect(await listRuns(sql, OWNER_A, todo.id)).toHaveLength(1);
    await restoreEntry(sql, OWNER_A, mission.root_id, now);
    expect((await listTodos(sql, OWNER_A, {}, now)).map((t) => t.title)).toEqual(["Mission"]);
    // a delete still keeps a done todo visible
    await deleteEntry(sql, OWNER_A, mission.root_id, now);
    expect(await listTodos(sql, OWNER_A, {}, now)).toHaveLength(1);
  }, 30_000);

  it("refuses to restore a hidden mission whose title was taken meanwhile", async () => {
    const character = await createCharacter(sql, OWNER_A, "Owner");
    const mission = await createEntry(sql, OWNER_A, { ...base, character_id: character.id, title: "Mission" });
    await hideEntry(sql, OWNER_A, mission.root_id);
    await createEntry(sql, OWNER_A, { ...base, character_id: character.id, title: "Mission" });
    await expect(restoreEntry(sql, OWNER_A, mission.root_id)).rejects.toMatchObject({ field: "title" });
    expect((await listHiddenEntries(sql, OWNER_A)).map((e) => e.root_id)).toEqual([mission.root_id]);
  });
});
