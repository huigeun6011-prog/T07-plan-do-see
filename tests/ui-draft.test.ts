import { describe, expect, it } from "vitest";
import type { EntryFields } from "../lib/changes";
import { afterApply, deleteEntry, hideEntry, dropStaleTodos, editEntry, emptyDraft, moveInList, parseDraft, setTodo, toChanges, type Baseline } from "../lib/ui/draft";

const f = (o: Partial<EntryFields> = {}): EntryFields => ({ kind: "boss", title: "하드 스우", minutes: 10, partySize: 1, rewardMeso: 100, doping: "base", memo: "", targetCount: 1, cycle: "weekly", ...o });
const base: Baseline = {
  today: "2026-12-01",
  chars: [{ id: "c1", name: "비숍", color: null }, { id: "c2", name: "아델", color: "#b5e0c8" }],
  entries: [{ rootId: "e1", version: "v1", ownerId: "c1", fields: f() }, { rootId: "e2", version: "v2", ownerId: "c1", fields: f({ title: "미션", kind: "mission" }) }],
  todos: { t1: { is_done: false, target_count: 1, today_units: 0, minutes: null }, t2: { is_done: false, target_count: 6, today_units: 1, minutes: 20 } },
};
const ops = (d: ReturnType<typeof emptyDraft>) => toChanges(d, base).map((k) => k.change.op);

describe("toChanges", () => {
  it("is empty for an empty draft", () => expect(ops(emptyDraft())).toEqual([]));

  it("checks, counters and minutes use today's runDate; equal values cancel out", () => {
    let d = setTodo(emptyDraft(), base, "t1", { done: true });
    d = setTodo(d, base, "t2", { units: 3, minutes: 25 });
    expect(toChanges(d, base).map((k) => k.change)).toEqual([
      { op: "todo.done", todoId: "t1", done: true, runDate: "2026-12-01" },
      { op: "todo.units", todoId: "t2", units: 3, runDate: "2026-12-01" },
      { op: "todo.minutes", todoId: "t2", runDate: "2026-12-01", minutes: 25 },
    ]);
    d = setTodo(setTodo(d, base, "t1", { done: false }), base, "t2", { units: 1, minutes: 20 });
    expect(d.todos).toEqual({});
    expect(ops(d)).toEqual([]);
  });

  it("entry edit carries the version and only the differing fields", () => {
    const d = editEntry(emptyDraft(), "e1", { minutes: 12, title: "하드 스우" });
    expect(toChanges(d, base)[0].change).toEqual({ op: "entry.edit", rootId: "e1", expectedVersion: "v1", fields: { minutes: 12 } });
    expect(ops(editEntry(emptyDraft(), "e1", { minutes: 10 }))).toEqual([]);
  });

  it("delete wins over edit; a new entry that is deleted vanishes", () => {
    const d = deleteEntry(editEntry(emptyDraft(), "e1", { minutes: 12 }), "e1", true);
    expect(ops(d)).toEqual(["entry.delete"]);
    const n = { ...emptyDraft(), entries: { ...emptyDraft().entries, added: [{ tempId: "tmp1", ownerId: "c1", fields: f() }] } };
    expect(ops(n)).toEqual(["entry.add"]);
    expect(ops(deleteEntry(n, "tmp1", true))).toEqual([]);
    expect(ops(deleteEntry(deleteEntry(emptyDraft(), "e1", true), "e1", false))).toEqual([]);
  });

  it("order is sent only when it changed, one per owner, without deleted ones", () => {
    const same = { ...emptyDraft(), entries: { ...emptyDraft().entries, order: { c1: ["e1", "e2"] } } };
    expect(ops(same)).toEqual([]);
    const moved = { ...same, entries: { ...same.entries, order: { c1: ["e2", "e1"] } } };
    expect(toChanges(moved, base)[0].change).toEqual({ op: "entries.order", characterId: "c1", rootIds: ["e2", "e1"] });
    expect(ops(deleteEntry(moved, "e2", true))).toEqual(["entry.delete"]);
  });

  it("characters: add with tempId, rename, color, hide, order", () => {
    const d = { ...emptyDraft(), chars: { added: [{ tempId: "tmpC", name: "새", color: null }], rename: { c1: "비숍2", c2: "아델" }, color: { c1: "#f6bfcb" }, hidden: [], order: ["c2", "c1"] } };
    expect(ops(d)).toEqual(["character.add", "character.rename", "character.color", "characters.order"]);
    const hid = { ...d, chars: { ...d.chars, hidden: ["c1"] } };
    expect(ops(hid)).toEqual(["character.add", "character.hide"]);
  });
});

describe("afterApply", () => {
  it("drops applied parts and swaps temp ids", () => {
    const d = { ...emptyDraft(), chars: { ...emptyDraft().chars, added: [{ tempId: "tmpC", name: "새", color: null }] }, entries: { ...emptyDraft().entries, added: [{ tempId: "tmpE", ownerId: "tmpC", fields: f() }], order: { tmpC: ["tmpE"] } }, todos: { t1: { done: true } } };
    const next = afterApply(d, [
      { key: "char.add:tmpC", change: { op: "character.add", tempId: "tmpC", name: "새", color: null } },
      { key: "todo.done:t1", change: { op: "todo.done", todoId: "t1", done: true, runDate: "2026-12-01" } },
    ], { tmpC: "c9" });
    expect(next.chars.added).toEqual([]);
    expect(next.todos).toEqual({});
    expect(next.entries.added[0].ownerId).toBe("c9");
    expect(next.entries.order).toEqual({ c9: ["tmpE"] });
  });
});

it("moveInList and parseDraft", () => {
  expect(moveInList([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
  expect(moveInList([1, 2, 3], 0, 5)).toEqual([1, 2, 3]);
  expect(parseDraft("nope")).toBeNull();
  expect(parseDraft(JSON.stringify({ v: 2 }))).toBeNull();
  expect(parseDraft(JSON.stringify(emptyDraft()))).toEqual(emptyDraft());
});

import { normalizeDraft } from "../lib/ui/draft";
describe("normalizeDraft: no-ops leave no trace", () => {
  const f = { kind: "boss" as const, title: "하드 스우", minutes: 10, partySize: 1, rewardMeso: 1, doping: "base", memo: "", targetCount: 1, cycle: "weekly" as const };
  const b = {
    today: "2026-12-01", chars: [{ id: "c1", name: "A", color: "#111" }, { id: "c2", name: "B", color: null }],
    entries: [{ rootId: "e1", version: "v", ownerId: "c1", fields: f }, { rootId: "e2", version: "v", ownerId: "c1", fields: { ...f, title: "x" } }],
    todos: { t1: { is_done: false, target_count: 1, today_units: 0, minutes: null } },
  };
  const empty = emptyDraft();
  it("an edit that returns to the saved value is dropped (clock off and on)", () => {
    const d = normalizeDraft({ ...empty, entries: { ...empty.entries, edit: { e1: { minutes: 10, memo: "m" } } } }, b);
    expect(d.entries.edit).toEqual({ e1: { memo: "m" } });
    expect(normalizeDraft({ ...empty, entries: { ...empty.entries, edit: { e1: { minutes: 10 } } } }, b)).toEqual(empty);
  });
  it("rename, color, order and todo reverts", () => {
    const d = { ...empty, todos: { t1: { done: false, units: 0, minutes: null } },
      chars: { ...empty.chars, rename: { c1: "A" }, color: { c1: "#111", c2: null }, order: ["c1", "c2"] } };
    expect(normalizeDraft(d, b)).toEqual(empty);
    expect(normalizeDraft({ ...d, chars: { ...d.chars, rename: { c1: "Z" }, order: ["c2", "c1"] } }, b).chars).toMatchObject({ rename: { c1: "Z" }, order: ["c2", "c1"] });
  });
  it("entry order back to the saved one is dropped; an added then deleted entry leaves nothing", () => {
    expect(normalizeDraft({ ...empty, entries: { ...empty.entries, order: { c1: ["e1", "e2"] } } }, b)).toEqual(empty);
    const gone = { ...empty, entries: { ...empty.entries, order: { c1: ["e1", "e2", "tmp-x"] } } };
    expect(normalizeDraft(gone, b)).toEqual(empty);
    expect(normalizeDraft({ ...empty, entries: { ...empty.entries, order: { c1: ["e2", "e1"] } } }, b).entries.order).toEqual({ c1: ["e2", "e1"] });
  });
  it("an added then removed character leaves no order or entry references", () => {
    const d = { ...empty, chars: { ...empty.chars, order: ["c1", "c2", "tmp-c"] }, entries: { ...empty.entries, order: { "tmp-c": ["tmp-e"] } } };
    expect(normalizeDraft(d, b)).toEqual(empty);
  });
});

describe("afterApply is value-aware", () => {
  const sent = (memo: string) => [{ key: "entry.edit:e1", change: { op: "entry.edit" as const, rootId: "e1", expectedVersion: "v1", fields: { memo } } }];
  it("removes the edit when the draft still holds the sent value", () => {
    expect(afterApply(editEntry(emptyDraft(), "e1", { memo: "A" }), sent("A"), {}).entries.edit).toEqual({});
  });
  it("keeps what was typed after the request went out", () => {
    expect(afterApply(editEntry(emptyDraft(), "e1", { memo: "AB" }), sent("A"), {}).entries.edit).toEqual({ e1: { memo: "AB" } });
  });
  it("a partial failure only removes what succeeded", () => {
    let d = editEntry(emptyDraft(), "e1", { memo: "A" });
    d = setTodo(d, base, "t1", { done: true });
    const next = afterApply(d, [{ key: "todo.done:t1", change: { op: "todo.done", todoId: "t1", done: true, runDate: "2026-12-01" } }], {});
    expect(next.todos).toEqual({});
    expect(next.entries.edit).toEqual({ e1: { memo: "A" } });
  });
  it("an added entry edited meanwhile becomes an edit of the real one", () => {
    const d = { ...emptyDraft(), entries: { ...emptyDraft().entries, added: [{ tempId: "tmp1", ownerId: "c1", fields: f({ memo: "later" }) }] } };
    const next = afterApply(d, [{ key: "entry.add:tmp1", change: { op: "entry.add", tempId: "tmp1", characterId: "c1", fields: f() } }], { tmp1: "e9" });
    expect(next.entries.added).toEqual([]);
    expect(next.entries.edit.e9?.memo).toBe("later");
  });
});

describe("a change remembers what it was made against", () => {
  it("a todo change keeps its date; on the next day it is not sent (see the stale tests)", () => {
    const d = normalizeDraft(setTodo(emptyDraft(), base, "t1", { done: true }), base);
    expect(toChanges(d, base)[0].change).toMatchObject({ op: "todo.done", runDate: "2026-12-01" });
    expect(normalizeDraft(setTodo(d, base, "t1", { done: false }), base).todoDate).toBeUndefined();
  });
  it("an entry edited against version 5 sends 5 although the base is now 6", () => {
    const v5 = { ...base, entries: base.entries.map((e) => (e.rootId === "e1" ? { ...e, version: "5" } : e)) };
    const d = normalizeDraft(editEntry(emptyDraft(), "e1", { minutes: 12 }), v5);
    const v6 = { ...base, entries: base.entries.map((e) => (e.rootId === "e1" ? { ...e, version: "6" } : e)) };
    expect(toChanges(d, v6)[0].change).toMatchObject({ op: "entry.edit", expectedVersion: "5" });
  });
  it("an old draft without stamps falls back to the current base", () => {
    expect(toChanges(editEntry(emptyDraft(), "e1", { minutes: 12 }), base)[0].change).toMatchObject({ expectedVersion: "v1" });
  });
});

describe("batch order and orders that need no sending", () => {
  it("deletes come before edits before adds", () => {
    let d = deleteEntry(emptyDraft(), "e1", true);
    d = editEntry(d, "e2", { minutes: 12 });
    d = { ...d, entries: { ...d.entries, added: [{ tempId: "tmp1", ownerId: "c1", fields: f({ title: "하드 윌" }) }] } };
    expect(ops(d)).toEqual(["entry.delete", "entry.edit", "entry.add"]);
  });
  it("a new character with its entries sends no entries.order; a real reorder still does", () => {
    const e = { ...emptyDraft().entries, added: [{ tempId: "tmpE1", ownerId: "tmpC", fields: f() }, { tempId: "tmpE2", ownerId: "tmpC", fields: f({ title: "x" }) }] };
    const d = { ...emptyDraft(), chars: { ...emptyDraft().chars, added: [{ tempId: "tmpC", name: "새", color: null }] }, entries: { ...e, order: { tmpC: ["tmpE1", "tmpE2"] } } };
    expect(ops(d)).toEqual(["character.add", "entry.add", "entry.add"]);
    expect(ops({ ...d, entries: { ...e, order: { tmpC: ["tmpE2", "tmpE1"] } } })).toContain("entries.order");
  });
  it("adding to an existing character at the end sends no entries.order", () => {
    const e = { ...emptyDraft().entries, added: [{ tempId: "tmp1", ownerId: "c1", fields: f({ title: "n" }) }], order: { c1: ["e1", "e2", "tmp1"] } };
    expect(ops({ ...emptyDraft(), entries: e })).toEqual(["entry.add"]);
  });
});

describe("parseDraft checks the shape", () => {
  const good = JSON.parse(JSON.stringify(emptyDraft()));
  it("accepts a valid draft with stamps", () => {
    expect(parseDraft(JSON.stringify({ ...good, editVer: { e1: "5" }, todoDate: { t1: "2026-12-01" } }))).not.toBeNull();
  });
  it.each([
    ["chars.added missing", (d: any) => { delete d.chars.added; }],
    ["added is not an array", (d: any) => { d.chars.added = {}; }],
    ["rename is an array", (d: any) => { d.chars.rename = []; }],
    ["order has numbers", (d: any) => { d.chars.order = [1]; }],
    ["entry fields are wrong", (d: any) => { d.entries.added = [{ tempId: "a", ownerId: "b", fields: { kind: "boss" } }]; }],
    ["edit has an unknown field", (d: any) => { d.entries.edit = { e1: { nope: 1 } }; }],
    ["edit field has the wrong type", (d: any) => { d.entries.edit = { e1: { minutes: "10" } }; }],
    ["todo has the wrong type", (d: any) => { d.todos = { t1: { done: "yes" } }; }],
    ["stamp is not a string", (d: any) => { d.editVer = { e1: 5 }; }],
  ])("rejects: %s", (_n, mutate) => {
    const d = JSON.parse(JSON.stringify(good));
    mutate(d);
    expect(parseDraft(JSON.stringify(d))).toBeNull();
  });
});

describe("a draft from an earlier day", () => {
  const tomorrow = { ...base, today: "2026-12-02" };
  const made = () => normalizeDraft(editEntry(setTodo(emptyDraft(), base, "t1", { done: true }), "e1", { minutes: 12 }), base);
  it("drops the todo changes, keeps the entry edit", () => {
    const { draft, dropped } = dropStaleTodos(made(), tomorrow.today);
    expect(dropped).toBe(1);
    expect(draft.todos).toEqual({});
    expect(draft.todoDate).toBeUndefined();
    expect(draft.entries.edit).toEqual({ e1: { minutes: 12 } });
    expect(ops2(made(), tomorrow)).toEqual(["entry.edit"]); // and toChanges never sends the stale check
  });
  it("a fresh click on the new day is stamped with the new day", () => {
    const d = normalizeDraft(setTodo(dropStaleTodos(made(), tomorrow.today).draft, tomorrow, "t1", { done: true }), tomorrow);
    expect(toChanges(d, tomorrow).find((k) => k.change.op === "todo.done")?.change).toMatchObject({ runDate: "2026-12-02" });
  });
  it("a click over a stale entry replaces it instead of keeping the old date", () => {
    const d = normalizeDraft(setTodo(made(), tomorrow, "t1", { done: true }), tomorrow);
    expect(d.todoDate).toEqual({ t1: "2026-12-02" });
  });
});
const ops2 = (d: ReturnType<typeof emptyDraft>, b: Baseline) => toChanges(d, b).map((k) => k.change.op);

describe("a skipped default order does not linger", () => {
  it("normalize drops saved+appended; a real reorder stays", () => {
    const added = { tempId: "tmp1", ownerId: "c1", fields: f({ title: "n" }) };
    const d = { ...emptyDraft(), entries: { ...emptyDraft().entries, added: [added], order: { c1: ["e1", "e2", "tmp1"] } } };
    expect(normalizeDraft(d, base).entries.order).toEqual({});
    expect(normalizeDraft({ ...d, entries: { ...d.entries, order: { c1: ["e2", "e1", "tmp1"] } } }, base).entries.order).toEqual({ c1: ["e2", "e1", "tmp1"] });
  });
  it("after apply nothing is left behind (the order was not sent)", () => {
    const added = { tempId: "tmp1", ownerId: "c1", fields: f({ title: "n" }) };
    const d = { ...emptyDraft(), entries: { ...emptyDraft().entries, added: [added], order: { c1: ["e1", "e2", "tmp1"] } } };
    const sent = toChanges(d, base);
    expect(sent.map((k) => k.change.op)).toEqual(["entry.add"]);
    expect(afterApply(d, sent, { tmp1: "e9" }, base)).toEqual(emptyDraft());
  });
});

it("an import order equal to the saved order records nothing", () => {
  const d = { ...emptyDraft(), entries: { ...emptyDraft().entries, order: { c1: ["e1", "e2"] } } };
  expect(normalizeDraft(d, base).entries.order).toEqual({});
});

describe("hiding missions is a draft change", () => {
  const hb: Baseline = { ...base, entries: [...base.entries, { rootId: "e3", version: "v3", ownerId: "c1", fields: f({ title: "숨김", kind: "mission" }), hidden: true }] };
  const hops = (d: ReturnType<typeof emptyDraft>) => toChanges(d, hb).map((k) => k.change);
  it("sends hide and restore only when the wish differs from the saved state", () => {
    expect(hops(hideEntry(emptyDraft(), "e2", true))).toEqual([{ op: "entry.hide", rootId: "e2" }]);
    expect(hops(hideEntry(emptyDraft(), "e3", false))).toEqual([{ op: "entry.restore", rootId: "e3" }]);
    expect(hops(hideEntry(emptyDraft(), "e2", false))).toEqual([]);
    expect(hops(hideEntry(emptyDraft(), "e3", true))).toEqual([]);
  });
  it("restore goes before edits, hide after them, and a hidden entry leaves the order", () => {
    let d = editEntry(emptyDraft(), "e3", { memo: "m" });
    d = hideEntry(hideEntry(d, "e3", false), "e2", true);
    d = editEntry(d, "e2", { minutes: 3 });
    d = { ...d, entries: { ...d.entries, order: { c1: ["e3", "e2", "e1"] } } };
    expect(hops(d).map((c) => c.op)).toEqual(["entry.restore", "entry.edit", "entry.edit", "entry.hide", "entries.order"]);
    expect(hops(d).at(-1)).toMatchObject({ rootIds: ["e3", "e1"] });
  });
  it("an edit of a mission that stays hidden is not sent; normalize drops no-op wishes; afterApply clears the wish", () => {
    expect(hops(editEntry(emptyDraft(), "e3", { memo: "m" }))).toEqual([]);
    const d = hideEntry(hideEntry(emptyDraft(), "e2", false), "e3", true);
    expect(normalizeDraft(d, hb).entries.hide).toBeUndefined();
    const w = hideEntry(emptyDraft(), "e2", true);
    expect(afterApply(w, toChanges(w, hb), {}).entries.hide).toBeUndefined();
  });
  it("a stored draft with a hide map is valid, a bad one is dropped", () => {
    expect(parseDraft(JSON.stringify(hideEntry(emptyDraft(), "e2", true)))).not.toBeNull();
    expect(parseDraft(JSON.stringify({ ...emptyDraft(), entries: { ...emptyDraft().entries, hide: { e2: "yes" } } }))).toBeNull();
  });
});
