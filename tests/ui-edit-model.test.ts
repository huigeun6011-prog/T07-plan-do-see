import { describe, expect, it } from "vitest";
import type { EntryFields } from "../lib/changes";
import { deleteEntry, editEntry, emptyDraft } from "../lib/ui/draft";
import { draftProblem, entriesOf, ownersOf, ownerProblem } from "../lib/ui/edit-model";
import type { RegistrationData } from "../db/register";

const entry = (root_id: string, title: string) => ({ root_id, version_id: "v" + root_id, id: "v" + root_id, title, tags: ["boss"], clear_minutes: 10, reward_meso: "1", party_size: 1, doping: "base", memo: "", target_count: 1, period_kind: "weekly", character_id: "c1" });
const reg = { characters: [{ character: { id: "c1", name: "비숍", color: null }, entries: [entry("e1", "하드 스우"), entry("e2", "노멀 윌")] }, { character: { id: "c2", name: "계정", color: "#b5e0c8" }, entries: [] }], hidden: [] } as unknown as RegistrationData;

describe("owners", () => {
  it("applies rename, color, hide, order and appends new ones", () => {
    const d = { ...emptyDraft(), chars: { added: [{ tempId: "tmp", name: "새", color: null }], rename: { c1: "비숍2" }, color: { c2: null }, hidden: ["c2"], order: ["c2", "c1"] } };
    const o = ownersOf(reg, d);
    expect(o.map((x) => x.id)).toEqual(["c2", "c1", "tmp"]);
    expect(o[0]).toMatchObject({ hidden: true, color: null });
    expect(o[1].name).toBe("비숍2");
    expect(o[2].isNew).toBe(true);
  });
});

describe("entries", () => {
  it("merges edits, marks new and deleted, keeps the saved order", () => {
    let d = editEntry(emptyDraft(), "e1", { minutes: 12 });
    d = deleteEntry(d, "e2", true);
    d = { ...d, entries: { ...d.entries, added: [{ tempId: "t1", ownerId: "c1", fields: { ...(entry("x", "하드 윌") as unknown as object), kind: "boss" } as unknown as EntryFields }], order: { c1: ["e2", "e1"] } } };
    const list = entriesOf(reg, d, "c1");
    expect(list.map((e) => e.id)).toEqual(["e2", "e1", "t1"]);
    expect(list[1]).toMatchObject({ edited: true });
    expect(list[1].fields.minutes).toBe(12);
    expect(list[0].deleted).toBe(true);
    expect(list[2].isNew).toBe(true);
  });
});

describe("problems", () => {
  const boss = (i: number) => ({ id: "b" + i, ownerId: "c1", isNew: false, deleted: false, edited: false, hidden: false, fields: { kind: "boss", title: "보스" + i, minutes: 5, partySize: 1, rewardMeso: 1, doping: "base", memo: "", targetCount: 1, cycle: "weekly" } as EntryFields });
  it("13 weekly bosses fail, a deleted draft frees its place at once", () => {
    const list = Array.from({ length: 13 }, (_, i) => boss(i));
    expect(ownerProblem(list, [])).toMatch("12");
    list[0].deleted = true;
    expect(ownerProblem(list, [])).toBeNull();
  });
  it("duplicate names and bad minutes", () => {
    const a = boss(1), b = { ...boss(2), fields: { ...boss(2).fields, title: "보스1" } };
    expect(ownerProblem([a, b], [])).toMatch("이미");
    expect(ownerProblem([{ ...a, fields: { ...a.fields, minutes: 0 } }], [])).toMatch("1분");
  });
  it("draftProblem names the owner", () => {
    const d = editEntry(emptyDraft(), "e1", { minutes: 0 });
    expect(draftProblem(d, reg, [])).toMatch("비숍");
    expect(draftProblem(emptyDraft(), reg, [])).toBeNull();
  });
});

import { moveWithinGroup } from "../lib/ui/edit-model";
describe("moveWithinGroup", () => {
  const all = ["b1", "m1", "b2", "x", "b3", "m2"]; // x = deleted, not in any group
  const bosses = ["b1", "b2", "b3"];
  it("moves forward and backward inside the group, other slots stay", () => {
    expect(moveWithinGroup(all, bosses, "b1", "b3")).toEqual(["b2", "m1", "b3", "x", "b1", "m2"]);
    expect(moveWithinGroup(all, bosses, "b3", "b1")).toEqual(["b3", "m1", "b1", "x", "b2", "m2"]);
    expect(moveWithinGroup(all, bosses, "b1", "b2")).toEqual(["b2", "m1", "b1", "x", "b3", "m2"]);
  });
  it("same position or an id outside the group changes nothing (same array)", () => {
    expect(moveWithinGroup(all, bosses, "b2", "b2")).toBe(all);
    expect(moveWithinGroup(all, bosses, "b1", "m1")).toBe(all);
    expect(moveWithinGroup(all, bosses, "x", "b1")).toBe(all);
  });
  it("missions move independently of bosses", () => {
    expect(moveWithinGroup(all, ["m1", "m2"], "m2", "m1")).toEqual(["b1", "m2", "b2", "x", "b3", "m1"]);
  });
});

describe("hidden missions in the edit model", () => {
  const hreg = { ...reg, hidden: [{ ...entry("h1", "숨김"), tags: ["mission"] }] } as unknown as RegistrationData;
  it("lists saved hidden missions as hidden, a draft wish flips them, and hidden ones do not count in problems", () => {
    const list = entriesOf(hreg, emptyDraft(), "c1");
    expect(list.find((e) => e.id === "h1")).toMatchObject({ hidden: true, edited: false });
    const d = { ...emptyDraft(), entries: { ...emptyDraft().entries, hide: { h1: false, e2: true } } };
    const next = entriesOf(hreg, d, "c1");
    expect(next.find((e) => e.id === "h1")).toMatchObject({ hidden: false, edited: true });
    expect(next.find((e) => e.id === "e2")).toMatchObject({ hidden: true, edited: true });
    const dup = { ...hreg, hidden: [{ ...entry("h2", "하드 스우"), tags: ["mission"] }] } as unknown as RegistrationData;
    expect(ownerProblem(entriesOf(dup, emptyDraft(), "c1"), [])).toBeNull();
    expect(ownerProblem(entriesOf(dup, { ...emptyDraft(), entries: { ...emptyDraft().entries, hide: { h2: false } } }, "c1"), [])).toMatch("이미");
  });
});
