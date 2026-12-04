import { OWNER_A } from "./helpers/owners";
import { describe, expect, it, vi } from "vitest";
import { createCharacter } from "../db/characters";
import { createEntry, deleteEntry, editEntry, getEntryHistory, listEntries } from "../db/entries";
import { commitEntryLines, loadRegistration, reorderCharacters, reorderEntries } from "../db/register";
import { parseEntryLines } from "../lib/entry-lines";
import { useTestDatabase } from "./helpers/db";

const now = new Date("2026-11-27T10:00:00Z");
const input = { title: "Boss", period_kind: "weekly" as const, clear_minutes: 2, reward_meso: 0, party_size: 1, tags: ["mission"] };

describe("registration services", () => {
  const sql = useTestDatabase();
  const paste = (text: string, character_id: string) => {
    const { rows, errors } = parseEntryLines(text, { period_kind: "weekly", kind: "mission", character_id });
    expect(errors).toEqual([]);
    return rows;
  };

  it("groups ordered current registrations, including empty character groups", async () => {
    const first = await createCharacter(sql, OWNER_A, "First");
    const second = await createCharacter(sql, OWNER_A, "Second");
    const original = await createEntry(sql, OWNER_A, { ...input, character_id: first.id, sort_order: 4 });
    const leading = await createEntry(sql, OWNER_A, { ...input, title: "Earlier", character_id: first.id, sort_order: -1 });
    const tied = await createEntry(sql, OWNER_A, { ...input, title: "Tie", character_id: first.id, sort_order: -1 });
    const revised = await editEntry(sql, OWNER_A, original.root_id, original.id, {
      ...input, title: "Version two", character_id: first.id, sort_order: 4,
    });
    const third = await createCharacter(sql, OWNER_A, "계정");
    const thirdEntry = await createEntry(sql, OWNER_A, { ...input, character_id: third.id });
    const deleted = await createEntry(sql, OWNER_A, { ...input, character_id: third.id, title: "Deleted" });
    await deleteEntry(sql, OWNER_A, deleted.root_id);
    await reorderCharacters(sql, OWNER_A, [second.id, first.id, third.id]);
    const loaded = await loadRegistration(sql, OWNER_A);
    expect(loaded.characters).toMatchObject([
      { character: { id: second.id }, entries: [] },
      { character: { id: first.id }, entries: [
        { id: leading.id, version_id: leading.id }, { id: tied.id },
        { root_id: original.root_id, version_id: "id" in revised ? revised.id : null, title: "Version two" },
      ] },
      { character: { id: third.id }, entries: [{ ...thirdEntry, version_id: thirdEntry.id }] },
    ]);
  });

  it("reorders entries and characters in a single statement each without adding versions", async () => {
    const first = await createCharacter(sql, OWNER_A, "First");
    const second = await createCharacter(sql, OWNER_A, "Second");
    const a = await createEntry(sql, OWNER_A, { ...input, character_id: first.id });
    const b = await createEntry(sql, OWNER_A, { ...input, title: "Second", character_id: first.id, sort_order: 1 });
    const edited = await editEntry(sql, OWNER_A, b.root_id, b.id, { ...input, title: "Changed", character_id: first.id, sort_order: 1 });
    if (!("id" in edited)) throw new Error("Expected an edit.");
    const deleted = await createEntry(sql, OWNER_A, { ...input, character_id: second.id, title: "Deleted" });
    await deleteEntry(sql, OWNER_A, deleted.root_id);
    const connection = vi.fn(sql);
    const counted = Object.assign(connection, { query: vi.fn(sql.query), transaction: vi.fn(sql.transaction) });

    await expect(reorderEntries(counted, OWNER_A, [b.root_id, a.root_id, deleted.root_id, "99999", edited.id])).resolves.toBe(2);
    expect(connection).toHaveBeenCalledTimes(1);
    expect(counted.query).not.toHaveBeenCalled();
    expect(counted.transaction).not.toHaveBeenCalled();
    await expect(reorderEntries(sql, OWNER_A, [b.root_id, a.root_id])).resolves.toBe(0);
    await expect(getEntryHistory(sql, OWNER_A, b.root_id)).resolves.toMatchObject([
      { id: b.id, sort_order: 1, use_yn: "N" }, { id: edited.id, sort_order: 0, use_yn: "Y" },
    ]);
    await expect(getEntryHistory(sql, OWNER_A, deleted.root_id)).resolves.toMatchObject([{ sort_order: 0, use_yn: "N" }]);
    expect((await listEntries(sql, OWNER_A, { character_id: first.id })).map(({ root_id }) => root_id)).toEqual([b.root_id, a.root_id]);
    await expect(reorderEntries(sql, OWNER_A, [a.root_id, "bad"])).rejects.toMatchObject({ field: "root_id" });
    expect((await listEntries(sql, OWNER_A, { character_id: first.id })).map(({ root_id }) => root_id)).toEqual([b.root_id, a.root_id]);

    connection.mockClear();
    await expect(reorderCharacters(counted, OWNER_A, [second.id, first.id, "99999"])).resolves.toBe(1);
    expect(connection).toHaveBeenCalledTimes(1);
    expect((await loadRegistration(sql, OWNER_A)).characters.map(({ character }) => character.id)).toEqual([second.id, first.id]);
  });

  it("reports every conflicting line and writes no part of the paste", async () => {
    const character = await createCharacter(sql, OWNER_A, "First");
    await createEntry(sql, OWNER_A, { ...input, title: "Existing", tags: ["boss"], character_id: character.id });
    await createEntry(sql, OWNER_A, { ...input, title: "Other", tags: ["mission"], character_id: character.id });
    const before = await listEntries(sql, OWNER_A);
    const rows = paste("# comment\nExisting / 1\nFresh / 2\nOther / 3", character.id);
    await expect(commitEntryLines(sql, OWNER_A, rows, now)).resolves.toEqual({ entries: [], conflictingLines: [2, 4] });
    await expect(listEntries(sql, OWNER_A)).resolves.toEqual(before);
    await expect(commitEntryLines(sql, OWNER_A, paste("Fresh / 1\nSecond / 1", "99999"), now))
      .rejects.toMatchObject({ field: "character_id" });
    await expect(listEntries(sql, OWNER_A)).resolves.toEqual(before);
  });

  it("creates each pasted row once, preserving kind, script text and the supplied timestamp", async () => {
    const owner = await createCharacter(sql, OWNER_A, "Owner");
    const script = "<script>alert('test')</script>";
    const rows = paste(`${script}\t3\t2\t${script}\n지하수로/12분`, owner.id);
    const result = await commitEntryLines(sql, OWNER_A, rows, now);
    expect(result.conflictingLines).toEqual([]);
    expect(result.entries.map(({ id, root_id, created_at, title, memo, tags }) => ({ id, root_id, created_at, title, memo, tags })))
      .toEqual([
        { id: result.entries[0].id, root_id: result.entries[0].id, created_at: now.toISOString(), title: script, memo: script, tags: ["mission"] },
        { id: result.entries[1].id, root_id: result.entries[1].id, created_at: now.toISOString(), title: "지하수로", memo: "", tags: ["mission"] },
      ]);
    await expect(listEntries(sql, OWNER_A)).resolves.toEqual(result.entries);
  });

  it("serializes conflicting pastes so the losing batch writes nothing", async () => {
    const owner = await createCharacter(sql, OWNER_A, "Owner");
    const results = await Promise.all([
      commitEntryLines(sql, OWNER_A, paste("Shared/1\nFirst only/1", owner.id), now),
      commitEntryLines(sql, OWNER_A, paste("Shared/1\nSecond only/1", owner.id), now),
    ]);
    const winners = results.filter(({ conflictingLines }) => !conflictingLines.length);
    expect(winners).toHaveLength(1);
    expect(results.filter(({ conflictingLines }) => conflictingLines.length))
      .toEqual([{ conflictingLines: [1], entries: [] }]);
    await expect(listEntries(sql, OWNER_A)).resolves.toEqual(winners[0].entries);
  });

  it("appends single and pasted entries after a reorder and keeps an edited entry in place", async () => {
    const owned = { ...input, character_id: (await createCharacter(sql, OWNER_A, "Owner")).id };
    const first = await createEntry(sql, OWNER_A, { ...owned, title: "First" });
    const second = await createEntry(sql, OWNER_A, { ...owned, title: "Second" });
    const third = await createEntry(sql, OWNER_A, { ...owned, title: "Third" });
    await reorderEntries(sql, OWNER_A, [third.root_id, first.root_id, second.root_id]);

    const single = await createEntry(sql, OWNER_A, { ...owned, title: "Single" });
    expect(single.sort_order).toBe(3);
    const batch = await commitEntryLines(sql, OWNER_A, paste("Zulu/1\nAlpha/1\nMiddle/1", owned.character_id).reverse(), now);
    expect(batch.entries.map(({ title, sort_order }) => [title, sort_order]))
      .toEqual([["Zulu", 4], ["Alpha", 5], ["Middle", 6]]);

    await expect(editEntry(sql, OWNER_A, second.root_id, second.id, { ...owned, title: "Edited", sort_order: 2 }))
      .resolves.toHaveProperty("id");
    expect((await listEntries(sql, OWNER_A)).map(({ title, sort_order }) => [title, sort_order])).toEqual([
      ["Third", 0], ["First", 1], ["Edited", 2], ["Single", 3],
      ["Zulu", 4], ["Alpha", 5], ["Middle", 6],
    ]);
  });

  it("appends by group and excludes deleted orders while preserving explicit values", async () => {
    const a = await createCharacter(sql, OWNER_A, "First");
    const b = await createCharacter(sql, OWNER_A, "Second");
    const c = await createCharacter(sql, OWNER_A, "Third");
    const retired = await createEntry(sql, OWNER_A, { ...input, title: "Old", character_id: a.id, sort_order: 100 });
    await deleteEntry(sql, OWNER_A, retired.root_id);
    await createEntry(sql, OWNER_A, { ...input, character_id: c.id, sort_order: 9 });
    await createEntry(sql, OWNER_A, { ...input, character_id: a.id, sort_order: 4 });
    await expect(createEntry(sql, OWNER_A, { ...input, character_id: b.id })).resolves.toMatchObject({ sort_order: 0 });

    const batch = await commitEntryLines(sql, OWNER_A, [
      paste("Next C/1", c.id)[0],
      { ...paste("Next A/1", a.id)[0], line: 2 },
      { ...paste("Next B/1", b.id)[0], line: 3 },
      { line: 4, input: { ...input, title: "Explicit", character_id: a.id, sort_order: -4 } },
      { ...paste("Another A/1", a.id)[0], line: 5 },
    ], now);
    expect(batch.entries.map(({ sort_order }) => sort_order)).toEqual([10, 5, 1, -4, 6]);
  });

  it("keeps concurrent adds after existing entries with a stable order by position and ID", async () => {
    const owned = { ...input, character_id: (await createCharacter(sql, OWNER_A, "Owner")).id };
    const existing = await createEntry(sql, OWNER_A, { ...owned, sort_order: 7 });
    const added = await Promise.all([
      createEntry(sql, OWNER_A, { ...owned, title: "Parallel A" }),
      createEntry(sql, OWNER_A, { ...owned, title: "Parallel B" }),
    ]);
    expect(added.every(({ sort_order }) => sort_order > existing.sort_order)).toBe(true);
    const ordered = added.sort((a, b) => a.sort_order - b.sort_order || Number(a.id) - Number(b.id));
    await expect(listEntries(sql, OWNER_A)).resolves.toEqual([existing, ...ordered]);
  });

  it("still appends by ID when the highest order is already the integer limit", async () => {
    const owned = { ...input, character_id: (await createCharacter(sql, OWNER_A, "Owner")).id };
    const max = 2147483647;
    const existing = await createEntry(sql, OWNER_A, { ...owned, sort_order: max });
    const single = await createEntry(sql, OWNER_A, { ...owned, title: "Single" });
    const batch = await commitEntryLines(sql, OWNER_A, paste("First/1\nSecond/1", owned.character_id), now);
    const expected = [existing, single, ...batch.entries];
    expect(expected.map(({ sort_order }) => sort_order)).toEqual([max, max, max, max]);
    await expect(listEntries(sql, OWNER_A)).resolves.toEqual(expected);
  });
});
