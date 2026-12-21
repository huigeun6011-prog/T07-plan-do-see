import type { EntryFields } from "../changes";
import type { CatalogRow } from "../catalog";
import { findCatalogRow } from "../catalog";
import type { RegistrationData } from "../../db/register";
import { MAX_WEEKLY_BOSSES_PER_CHARACTER } from "../limits";
import { moveInList, type Draft } from "./draft";
import { bossLimitReached, entryFields, validateFields } from "./week-draft";

// The edit screen's view of "registered data + draft". Pure, so it is testable without React.
export type EOwner = { id: string; name: string; color: string | null; isNew: boolean; hidden: boolean };
export type EEntry = { id: string; ownerId: string; fields: EntryFields; isNew: boolean; deleted: boolean; edited: boolean; hidden: boolean };

export function ownersOf(reg: RegistrationData, d: Draft): EOwner[] {
  const real = reg.characters.map((g) => g.character);
  const all = [...real.map((c) => c.id), ...d.chars.added.map((c) => c.tempId)];
  const order = d.chars.order ? [...d.chars.order.filter((id) => all.includes(id)), ...all.filter((id) => !d.chars.order!.includes(id))] : all;
  const hidden = new Set(d.chars.hidden);
  return order.map((id) => {
    const c = real.find((x) => x.id === id);
    const n = d.chars.added.find((x) => x.tempId === id);
    return {
      id, isNew: !c, hidden: hidden.has(id),
      name: d.chars.rename[id] ?? c?.name ?? n!.name,
      color: id in d.chars.color ? d.chars.color[id] : (c ? c.color : n!.color),
    };
  });
}

export function entriesOf(reg: RegistrationData, d: Draft, ownerId: string): EEntry[] {
  const group = reg.characters.find((g) => g.character.id === ownerId);
  const hid = reg.hidden.filter((e) => String(e.character_id) === ownerId);
  const base = [...(group?.entries ?? []).map((e) => ({ id: e.root_id, fields: entryFields(e) })), ...hid.map((e) => ({ id: e.root_id, fields: entryFields({ ...e, version_id: e.id }) }))];
  const wasHidden = new Set(hid.map((e) => e.root_id));
  const added = d.entries.added.filter((e) => e.ownerId === ownerId).map((e) => ({ id: e.tempId, fields: e.fields }));
  const all = [...base, ...added];
  const saved = d.entries.order[ownerId];
  const ordered = saved ? [...saved.map((id) => all.find((x) => x.id === id)).filter((x): x is (typeof all)[number] => !!x), ...all.filter((x) => !saved.includes(x.id))] : all;
  const gone = new Set(d.entries.deleted);
  return ordered.map((e) => ({
    id: e.id, ownerId, isNew: added.some((a) => a.id === e.id), deleted: gone.has(e.id), edited: !!d.entries.edit[e.id] || (d.entries.hide?.[e.id] ?? wasHidden.has(e.id)) !== wasHidden.has(e.id),
    hidden: d.entries.hide?.[e.id] ?? wasHidden.has(e.id),
    fields: { ...e.fields, ...d.entries.edit[e.id] },
  }));
}

export const entryOrder = (reg: RegistrationData, d: Draft, ownerId: string): string[] => entriesOf(reg, d, ownerId).map((e) => e.id);

export const liveFields = (entries: EEntry[]): EntryFields[] => entries.filter((e) => !e.deleted && !e.hidden).map((e) => e.fields);

// First problem of one owner's entries, or null: limit of 12 weekly bosses, duplicate names, field rules.
export function ownerProblem(entries: EEntry[], catalog: CatalogRow[]): string | null {
  const live = entries.filter((e) => !e.deleted && !e.hidden);
  const weeklyBosses = live.filter((e) => e.fields.kind === "boss" && e.fields.cycle === "weekly").length;
  if (weeklyBosses > MAX_WEEKLY_BOSSES_PER_CHARACTER) return `주간 보스는 ${MAX_WEEKLY_BOSSES_PER_CHARACTER}개까지`;
  const seen = new Set<string>();
  for (const e of live) {
    const t = e.fields.title.trim();
    if (seen.has(t)) return `이미 있는 이름: ${t}`;
    seen.add(t);
    const max = e.fields.kind === "boss" ? findCatalogRow(catalog, t)?.maxParty ?? null : null;
    const p = validateFields(e.fields, max);
    if (p) return `${t || "이름 없음"}: ${p}`;
  }
  return null;
}

export function draftProblem(d: Draft, reg: RegistrationData, catalog: CatalogRow[]): string | null {
  for (const o of ownersOf(reg, d)) {
    if (o.hidden) continue;
    if (!o.name.trim()) return "캐릭터 이름을 입력하세요";
    const p = ownerProblem(entriesOf(reg, d, o.id), catalog);
    if (p) return `${o.name}: ${p}`;
  }
  return null;
}

export { bossLimitReached };

// Problem with a typed new-character name, or null. `active` = names of the characters that are not scheduled for deletion.
export function newCharProblem(name: string, active: string[]): string | null {
  const n = name.trim();
  if (!n) return "직업명을 입력하세요";
  if ([...n].length > 30) return "직업명은 30자 이하";
  if (active.some((a) => a.trim() === n)) return "이미 있는 이름";
  return null;
}

// Drag and drop inside one row: move `active` to where `over` is, among `group` only. Everything outside the group
// (the other row, deleted cells) keeps its slot. Returns the SAME array when nothing changes.
export function moveWithinGroup(all: string[], group: string[], active: string, over: string): string[] {
  const from = group.indexOf(active), to = group.indexOf(over);
  if (from < 0 || to < 0 || from === to) return all;
  const next = moveInList(group, from, to);
  const slots = new Set(group);
  let k = 0;
  return all.map((id) => (slots.has(id) ? next[k++] : id));
}

// Put `desired` (a permutation of `group`) into the slots the group members occupy in `all`; everything else keeps its slot.
export function fillGroupSlots(all: string[], group: string[], desired: string[]): string[] {
  if (desired.length !== group.length || !desired.every((id) => group.includes(id))) return all;
  const slots = new Set(group);
  let k = 0;
  return all.map((id) => (slots.has(id) ? desired[k++] : id));
}
