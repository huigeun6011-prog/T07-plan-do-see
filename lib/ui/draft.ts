import type { Change, EntryFields } from "../changes";

// The browser-side draft: nothing is sent until `반영`. Pure helpers, no React.
// startedAt/endedAt: run times typed with the start/stop buttons (null = clear); they are sent only together with the check.
export type TodoDraft = { done?: boolean; units?: number; minutes?: number | null; seconds?: number; startedAt?: string | null; endedAt?: string | null };
export type NewChar = { tempId: string; name: string; color: string | null };
export type NewEntry = { tempId: string; ownerId: string; fields: EntryFields };

export type Draft = {
  v: 1;
  todos: Record<string, TodoDraft>;
  chars: { added: NewChar[]; rename: Record<string, string>; color: Record<string, string | null>; hidden: string[]; order: string[] | null };
  entries: { added: NewEntry[]; edit: Record<string, Partial<EntryFields>>; deleted: string[]; order: Record<string, string[]>; hide?: Record<string, boolean> }; // hide: root id -> wanted hidden state (missions)
  // What each change was made against (set on the first change; older drafts have none and fall back to the current base):
  editVer?: Record<string, string>; // entry root id -> the entry version it was edited against
  todoDate?: Record<string, string>; // todo id -> the Seoul date its check was made on
  pickMiss?: Record<string, { planId: string; reason: string | null }>; // todo id -> the reason a planned pick was not done
};

export const DRAFT_KEY = "pd-draft-v1";
export const emptyDraft = (): Draft => ({
  v: 1, todos: {}, chars: { added: [], rename: {}, color: {}, hidden: [], order: null }, entries: { added: [], edit: {}, deleted: [], order: {} },
});

// What the server last told us; the draft is compared against it.
export type BaseTodo = { is_done: boolean; target_count: number; today_units: number; minutes: number | null };
export type BaseEntry = { rootId: string; version: string; ownerId: string; fields: EntryFields; hidden?: boolean }; // hidden ones come last
export type Baseline = {
  today: string;
  chars: { id: string; name: string; color: string | null }[]; // in server order
  entries: BaseEntry[]; // in server order
  todos: Record<string, BaseTodo>;
  day?: { planId: string; miss: Record<string, string | null> }; // today's stored plan (root id) and its saved reasons, once loaded
};

export type Keyed = { change: Change; key: string };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Draft -> Change[]. Characters first, then registrations, then checks; a change equal to the baseline produces nothing.
export function toChanges(draft: Draft, base: Baseline): Keyed[] {
  const out: Keyed[] = [];
  const push = (key: string, change: Change) => out.push({ key, change });
  const hidden = new Set(draft.chars.hidden);
  const known = new Map(base.chars.map((c) => [c.id, c]));

  for (const c of draft.chars.added) if (!hidden.has(c.tempId)) push(`char.add:${c.tempId}`, { op: "character.add", tempId: c.tempId, name: c.name, color: c.color });
  for (const [id, name] of Object.entries(draft.chars.rename)) if (known.has(id) && !hidden.has(id) && known.get(id)!.name !== name) push(`char.rename:${id}`, { op: "character.rename", characterId: id, name });
  for (const [id, color] of Object.entries(draft.chars.color)) if (known.has(id) && !hidden.has(id) && known.get(id)!.color !== color) push(`char.color:${id}`, { op: "character.color", characterId: id, color });
  for (const id of draft.chars.hidden) if (known.has(id)) push(`char.hide:${id}`, { op: "character.hide", characterId: id });
  if (draft.chars.order) {
    const ids = draft.chars.order.filter((id) => !hidden.has(id));
    const before = base.chars.map((c) => c.id).filter((id) => !hidden.has(id));
    if (!same(ids, before)) push("chars.order", { op: "characters.order", ids });
  }

  // Order matters on the server: deletes first (they free weekly boss slots), then edits, then adds, then orders.
  const gone = new Set(draft.entries.deleted);
  const baseEntry = new Map(base.entries.map((e) => [e.rootId, e]));
  const hide = draft.entries.hide ?? {};
  const nowHidden = hiddenNow(draft, base); // restores come before edits, hides after them
  for (const rootId of draft.entries.deleted) if (baseEntry.has(rootId)) push(`entry.delete:${rootId}`, { op: "entry.delete", rootId });
  for (const [rootId, want] of Object.entries(hide)) if (!want && baseEntry.get(rootId)?.hidden && !gone.has(rootId)) push(`entry.restore:${rootId}`, { op: "entry.restore", rootId });
  for (const [rootId, patch] of Object.entries(draft.entries.edit)) {
    const b = baseEntry.get(rootId);
    if (!b || gone.has(rootId) || (b.hidden && nowHidden.has(rootId))) continue;
    const diff = Object.fromEntries(Object.entries(patch).filter(([k, v]) => !same(v, b.fields[k as keyof EntryFields])));
    if (Object.keys(diff).length) push(`entry.edit:${rootId}`, { op: "entry.edit", rootId, expectedVersion: draft.editVer?.[rootId] ?? b.version, fields: diff });
  }
  for (const [rootId, want] of Object.entries(hide)) if (want && baseEntry.has(rootId) && !baseEntry.get(rootId)!.hidden && !gone.has(rootId)) push(`entry.hide:${rootId}`, { op: "entry.hide", rootId });
  for (const e of draft.entries.added) {
    if (hidden.has(e.ownerId)) continue;
    push(`entry.add:${e.tempId}`, { op: "entry.add", tempId: e.tempId, characterId: e.ownerId, fields: e.fields });
  }
  for (const [owner, ids] of Object.entries(draft.entries.order)) {
    if (hidden.has(owner)) continue;
    const final = ids.filter((id) => !gone.has(id) && !nowHidden.has(id));
    // The saved order, then what this batch appends (the server appends new entries): that is the default, nothing to send.
    const before = [...base.entries.filter((e) => e.ownerId === owner && !gone.has(e.rootId) && !nowHidden.has(e.rootId)).map((e) => e.rootId), ...draft.entries.added.filter((e) => e.ownerId === owner).map((e) => e.tempId)];
    if (!same(final, before)) push(`entries.order:${owner}`, { op: "entries.order", characterId: owner, rootIds: final });
  }

  for (const [todoId, t] of Object.entries(draft.todos)) {
    const b = base.todos[todoId];
    if (!b || isStaleTodo(draft, todoId, base.today)) continue;
    const runDate = draft.todoDate?.[todoId] ?? base.today;
    if (t.done !== undefined && t.done !== b.is_done) push(`todo.done:${todoId}`, { op: "todo.done", todoId, done: t.done, runDate });
    if (t.units !== undefined && t.units !== b.today_units) push(`todo.units:${todoId}`, { op: "todo.units", todoId, units: t.units, runDate });
    // Times and typed minutes need a run record: they go out only when the todo is (being) recorded today.
    const recorded = t.done === true || (t.units ?? b.today_units) > 0 || (t.done === undefined && b.is_done);
    if (recorded && (t.startedAt !== undefined || t.endedAt !== undefined)) {
      push(`run.times:${todoId}`, { op: "run.times", todoId, runDate, startedAt: t.startedAt ?? null, endedAt: t.endedAt ?? null, ...(t.seconds !== undefined && { seconds: t.seconds }) });
    }
    if (recorded && t.seconds === undefined && t.minutes !== undefined && t.minutes !== b.minutes) push(`todo.minutes:${todoId}`, { op: "todo.minutes", todoId, runDate, minutes: t.minutes });
  }
  // Reasons for planned picks that were not done (only against today's stored plan, and only when the text changed).
  for (const [todoId, m] of Object.entries(draft.pickMiss ?? {})) {
    if (!base.day || m.planId !== base.day.planId || (m.reason ?? null) === (base.day.miss[todoId] ?? null)) continue;
    push(`pick.miss:${todoId}`, { op: "pick.miss", planId: m.planId, todoId, reason: m.reason });
  }
  return out;
}

// Root ids of the missions that are hidden once the draft is applied (the saved state, then the draft's wish).
export const hiddenNow = (draft: Draft, base: Baseline): Set<string> => {
  const out = new Set(base.entries.filter((e) => e.hidden).map((e) => e.rootId));
  for (const [id, want] of Object.entries(draft.entries.hide ?? {})) { if (want) out.add(id); else out.delete(id); }
  return out;
};

export const changeCount = (draft: Draft, base: Baseline): number => toChanges(draft, base).length;

// A todo change made on an earlier Seoul day cannot be recorded today (00:00 KST lock): it is not counted and not sent.
export const isStaleTodo = (draft: Draft, todoId: string, today: string): boolean => {
  const day = draft.todoDate?.[todoId];
  return day !== undefined && day !== today;
};

// The draft without its stale todo changes, and how many there were. Entry and character changes are kept.
export function dropStaleTodos(draft: Draft, today: string): { draft: Draft; dropped: number } {
  const stale = Object.keys(draft.todos).filter((id) => isStaleTodo(draft, id, today));
  if (!stale.length) return { draft, dropped: 0 };
  const d: Draft = JSON.parse(JSON.stringify(draft));
  for (const id of stale) { delete d.todos[id]; delete d.todoDate?.[id]; }
  pruneStamps(d);
  return { draft: d, dropped: stale.length };
}

// Drop the stamps of changes that are gone.
function pruneStamps(d: Draft): void {
  if (d.editVer) {
    for (const id of Object.keys(d.editVer)) if (!d.entries.edit[id]) delete d.editVer[id];
    if (!Object.keys(d.editVer).length) delete d.editVer;
  }
  if (d.todoDate) {
    for (const id of Object.keys(d.todoDate)) if (!d.todos[id]) delete d.todoDate[id];
    if (!Object.keys(d.todoDate).length) delete d.todoDate;
  }
}

// Remove what the server accepted, but only where the draft STILL holds the value that was sent: anything edited while
// the request was in flight stays as a pending change. Temp ids are swapped for real ones everywhere that is left.
export function afterApply(draft: Draft, applied: Keyed[], ids: Record<string, string>, base?: Baseline): Draft {
  const d: Draft = JSON.parse(JSON.stringify(draft));
  const hidden = new Set(draft.chars.hidden);
  const gone = new Set(draft.entries.deleted);
  for (const { change: c } of applied) {
    switch (c.op) {
      case "character.add": {
        const cur = d.chars.added.find((x) => x.tempId === c.tempId);
        d.chars.added = d.chars.added.filter((x) => x.tempId !== c.tempId);
        if (cur && cur.name !== c.name) d.chars.rename[c.tempId] = cur.name; // edited meanwhile: becomes a rename of the real one
        if (cur && cur.color !== c.color) d.chars.color[c.tempId] = cur.color;
        break;
      }
      case "character.rename": if (d.chars.rename[c.characterId] === c.name) delete d.chars.rename[c.characterId]; break;
      case "character.color": if (same(d.chars.color[c.characterId], c.color) && c.characterId in d.chars.color) delete d.chars.color[c.characterId]; break;
      case "character.hide": d.chars.hidden = d.chars.hidden.filter((x) => x !== c.characterId); break;
      case "characters.order": if (d.chars.order && same(d.chars.order.filter((x) => !hidden.has(x)), c.ids)) d.chars.order = null; break;
      case "entry.add": {
        const cur = d.entries.added.find((x) => x.tempId === c.tempId);
        d.entries.added = d.entries.added.filter((x) => x.tempId !== c.tempId);
        if (cur && !same(cur.fields, c.fields)) d.entries.edit[c.tempId] = { ...cur.fields }; // edited meanwhile: an edit of the real entry
        break;
      }
      case "entry.edit": {
        const patch = d.entries.edit[c.rootId];
        if (!patch) break;
        for (const k of Object.keys(c.fields) as (keyof EntryFields)[]) if (same(patch[k], c.fields[k])) delete patch[k];
        if (!Object.keys(patch).length) delete d.entries.edit[c.rootId];
        break;
      }
      case "entry.delete": d.entries.deleted = d.entries.deleted.filter((x) => x !== c.rootId); break;
      case "entry.hide": case "entry.restore":
        if (d.entries.hide?.[c.rootId] === (c.op === "entry.hide")) delete d.entries.hide[c.rootId];
        if (d.entries.hide && !Object.keys(d.entries.hide).length) delete d.entries.hide;
        break;
      case "entries.order": {
        const cur = d.entries.order[c.characterId];
        if (cur && same(cur.filter((x) => !gone.has(x)), c.rootIds)) delete d.entries.order[c.characterId];
        break;
      }
      case "run.times": {
        const t = d.todos[c.todoId];
        if (!t) break;
        if ((t.startedAt ?? null) === c.startedAt && (t.endedAt ?? null) === c.endedAt
          && t.seconds === c.seconds) {
          delete t.startedAt;
          delete t.endedAt;
          delete t.seconds;
        }
        if (!Object.keys(t).length) delete d.todos[c.todoId];
        break;
      }
      case "pick.miss":
        if (d.pickMiss?.[c.todoId] && (d.pickMiss[c.todoId].reason ?? null) === c.reason) delete d.pickMiss[c.todoId];
        break;
      case "todo.done": case "todo.units": case "todo.minutes": {
        const t = d.todos[c.todoId];
        if (!t) break;
        const k = c.op.slice(5) as keyof TodoDraft;
        const sent = c.op === "todo.done" ? c.done : c.op === "todo.units" ? c.units : c.minutes;
        if (t[k] === sent) delete t[k];
        if (!Object.keys(t).length) delete d.todos[c.todoId];
        break;
      }
    }
  }
  pruneStamps(d);
  if (d.pickMiss && !Object.keys(d.pickMiss).length) delete d.pickMiss;
  let json = JSON.stringify(d);
  for (const [temp, real] of Object.entries(ids)) json = json.replaceAll(`"${temp}"`, `"${real}"`);
  const out: Draft = JSON.parse(json);
  // An order that was not sent because it was the default (saved order, then the new entries) must not stay behind.
  if (base) {
    for (const [owner, order] of Object.entries(out.entries.order)) {
      const saved = base.entries.filter((e) => e.ownerId === owner).map((e) => e.rootId);
      const okAdds = applied.flatMap(({ change: c }) => (c.op === "entry.add" && (ids[c.characterId] ?? c.characterId) === owner ? [ids[c.tempId] ?? c.tempId] : []));
      const pending = out.entries.added.filter((e) => e.ownerId === owner).map((e) => e.tempId);
      if (same(order, [...saved, ...okAdds, ...pending])) delete out.entries.order[owner];
    }
  }
  return out;
}

// A value equal to the baseline removes its key, so the draft stays minimal.
export function setTodo(draft: Draft, base: Baseline, todoId: string, patch: TodoDraft): Draft {
  const b = base.todos[todoId];
  const stale = isStaleTodo(draft, todoId, base.today); // an earlier day's check is replaced by today's click
  const t: TodoDraft = { ...(stale ? {} : draft.todos[todoId]), ...patch };
  if (patch.seconds === undefined && ("minutes" in patch || "startedAt" in patch || "endedAt" in patch)) delete t.seconds;
  for (const k of Object.keys(t) as (keyof TodoDraft)[]) if (t[k] === undefined) delete t[k]; // an undefined value removes the key
  if (b) {
    if (t.done === b.is_done) delete t.done;
    if (t.units === b.today_units) delete t.units;
    if (t.minutes === b.minutes) delete t.minutes;
  }
  const todos = { ...draft.todos };
  if (Object.keys(t).length) todos[todoId] = t;
  else delete todos[todoId];
  if (stale && draft.todoDate) {
    const { [todoId]: _old, ...rest } = draft.todoDate;
    void _old;
    return { ...draft, todos, todoDate: rest };
  }
  return { ...draft, todos };
}

export function setTodoProgress(
  draft: Draft, base: Baseline, todoId: string, progress: { done: boolean } | { units: number }, timing?: TodoDraft,
): Draft {
  // Undo drops pending measurements. The existing saved run is handled by the regular progress change.
  const pending = draft.todos[todoId];
  const undo = "done" in progress ? !progress.done : progress.units === 0
    || (pending?.seconds !== undefined && progress.units < (pending.units ?? 0));
  const times = undo
    ? { startedAt: undefined, endedAt: undefined, minutes: undefined, seconds: undefined }
    : timing?.seconds !== undefined ? { minutes: undefined, ...timing } : timing;
  return setTodo(draft, base, todoId, { ...times, ...progress });
}

// The draft without any trace of no-ops: a value equal to what is saved, an order equal to the saved order, and
// references to things that no longer exist (an added then deleted entry or character) are removed.
export function normalizeDraft(draft: Draft, base: Baseline): Draft {
  const d: Draft = JSON.parse(JSON.stringify(dropStaleTodos(draft, base.today).draft));
  const baseChar = new Map(base.chars.map((c) => [c.id, c]));
  const baseEntry = new Map(base.entries.map((e) => [e.rootId, e]));

  for (const [id, t] of Object.entries(d.todos)) {
    const b = base.todos[id];
    if (b) {
      if (t.done === b.is_done) delete t.done;
      if (t.units === b.today_units) delete t.units;
      if (t.minutes === b.minutes) delete t.minutes;
    }
    if (!Object.keys(t).length) delete d.todos[id];
  }

  for (const id of Object.keys(d.chars.rename)) if (!baseChar.has(id) || d.chars.rename[id] === baseChar.get(id)!.name) delete d.chars.rename[id];
  for (const id of Object.keys(d.chars.color)) if (!baseChar.has(id) || d.chars.color[id] === baseChar.get(id)!.color) delete d.chars.color[id];
  d.chars.hidden = d.chars.hidden.filter((id) => baseChar.has(id));
  const knownChars = new Set([...baseChar.keys(), ...d.chars.added.map((c) => c.tempId)]);
  if (d.chars.order) {
    const ids = d.chars.order.filter((id) => knownChars.has(id));
    d.chars.order = same(ids, base.chars.map((c) => c.id)) ? null : ids;
  }

  for (const [id, patch] of Object.entries(d.entries.edit)) {
    const b = baseEntry.get(id);
    if (!b) { delete d.entries.edit[id]; continue; }
    for (const k of Object.keys(patch) as (keyof EntryFields)[]) if (same(patch[k], b.fields[k])) delete patch[k];
    if (!Object.keys(patch).length) delete d.entries.edit[id];
  }
  d.entries.deleted = d.entries.deleted.filter((id) => baseEntry.has(id));
  if (d.entries.hide) {
    for (const [id, want] of Object.entries(d.entries.hide)) if (!baseEntry.has(id) || want === !!baseEntry.get(id)!.hidden) delete d.entries.hide[id];
    if (!Object.keys(d.entries.hide).length) delete d.entries.hide;
  }
  for (const [owner, order] of Object.entries(d.entries.order)) {
    const known = new Set([...base.entries.filter((e) => e.ownerId === owner).map((e) => e.rootId), ...d.entries.added.filter((e) => e.ownerId === owner).map((e) => e.tempId)]);
    const ids = order.filter((id) => known.has(id));
    const saved = base.entries.filter((e) => e.ownerId === owner).map((e) => e.rootId);
    const appended = [...saved, ...d.entries.added.filter((e) => e.ownerId === owner).map((e) => e.tempId)]; // the default: new ones at the end
    if (!knownChars.has(owner) || same(ids, saved) || same(ids, appended)) delete d.entries.order[owner];
    else d.entries.order[owner] = ids;
  }
  if (d.pickMiss) {
    for (const [id, m] of Object.entries(d.pickMiss)) {
      // Against a loaded plan: a different plan (another day) or an unchanged text is no change. Not loaded yet: keep.
      if (base.day && (m.planId !== base.day.planId || (m.reason ?? null) === (base.day.miss[id] ?? null))) delete d.pickMiss[id];
    }
    if (!Object.keys(d.pickMiss).length) delete d.pickMiss;
  }
  // Remember what the surviving changes were made against (first change wins).
  for (const id of Object.keys(d.entries.edit)) {
    const v = baseEntry.get(id)?.version;
    if (v !== undefined) (d.editVer ??= {})[id] ??= v;
  }
  for (const id of Object.keys(d.todos)) (d.todoDate ??= {})[id] ??= base.today;
  pruneStamps(d);
  return d;
}

// A new entry is edited in place; a registered one through `edit`.
export function editEntry(draft: Draft, rootId: string, patch: Partial<EntryFields>): Draft {
  const added = draft.entries.added.find((e) => e.tempId === rootId);
  if (added) return { ...draft, entries: { ...draft.entries, added: draft.entries.added.map((e) => (e === added ? { ...e, fields: { ...e.fields, ...patch } } : e)) } };
  return { ...draft, entries: { ...draft.entries, edit: { ...draft.entries.edit, [rootId]: { ...draft.entries.edit[rootId], ...patch } } } };
}

// Hide or restore a registered mission (the server applies it with the other changes).
export function hideEntry(draft: Draft, rootId: string, on: boolean): Draft {
  return { ...draft, entries: { ...draft.entries, hide: { ...draft.entries.hide, [rootId]: on } } };
}

// Delete: a new entry just disappears; a registered one is marked (undo = unmark).
export function deleteEntry(draft: Draft, rootId: string, on: boolean): Draft {
  if (draft.entries.added.some((e) => e.tempId === rootId)) {
    return on ? { ...draft, entries: { ...draft.entries, added: draft.entries.added.filter((e) => e.tempId !== rootId) } } : draft;
  }
  const deleted = draft.entries.deleted.filter((x) => x !== rootId);
  return { ...draft, entries: { ...draft.entries, deleted: on ? [...deleted, rootId] : deleted } };
}

export function moveInList<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const out = [...list];
  out.splice(to, 0, out.splice(from, 1)[0]);
  return out;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isStr = (x: unknown): x is string => typeof x === "string";
const strArray = (x: unknown): x is string[] => Array.isArray(x) && x.every(isStr);
const mapOf = (x: unknown, ok: (v: unknown) => boolean): boolean => isObj(x) && Object.values(x).every(ok);
const strOrNull = (x: unknown) => x === null || isStr(x);
const num = (x: unknown) => typeof x === "number" && Number.isFinite(x);

const FIELD_CHECKS: Record<keyof EntryFields, (v: unknown) => boolean> = {
  kind: (v) => v === "boss" || v === "mission", title: isStr, minutes: (v) => v === null || num(v), partySize: num, rewardMeso: num,
  doping: isStr, memo: isStr, targetCount: num, cycle: (v) => v === "weekly" || v === "monthly",
};
const keysOk = (o: Record<string, unknown>) => Object.entries(o).every(([k, v]) => Object.hasOwn(FIELD_CHECKS, k) && FIELD_CHECKS[k as keyof EntryFields](v));
const fieldsOk = (x: unknown) => isObj(x) && Object.keys(FIELD_CHECKS).every((k) => k in x) && keysOk(x);
const patchOk = (x: unknown) => isObj(x) && keysOk(x);
const todoOk = (x: unknown) => isObj(x) && (x.done === undefined || typeof x.done === "boolean") && (x.units === undefined || num(x.units)) && (x.minutes === undefined || x.minutes === null || num(x.minutes))
  && (x.startedAt === undefined || strOrNull(x.startedAt)) && (x.endedAt === undefined || strOrNull(x.endedAt))
  && (x.seconds === undefined || (typeof x.seconds === "number" && Number.isSafeInteger(x.seconds) && x.seconds >= 0
    && x.minutes === undefined && typeof x.startedAt === "string" && typeof x.endedAt === "string"));
const missOk = (x: unknown) => isObj(x) && isStr(x.planId) && strOrNull(x.reason);

// Strict shape check for a draft read back from storage: anything off and the whole draft is dropped.
export function isDraft(x: unknown): x is Draft {
  if (!isObj(x) || x.v !== 1 || !isObj(x.todos) || !isObj(x.chars) || !isObj(x.entries)) return false;
  const { chars, entries } = x;
  return mapOf(x.todos, todoOk)
    && Array.isArray(chars.added) && chars.added.every((c) => isObj(c) && isStr(c.tempId) && isStr(c.name) && strOrNull(c.color))
    && mapOf(chars.rename, isStr) && mapOf(chars.color, strOrNull) && strArray(chars.hidden) && (chars.order === null || strArray(chars.order))
    && Array.isArray(entries.added) && entries.added.every((e) => isObj(e) && isStr(e.tempId) && isStr(e.ownerId) && fieldsOk(e.fields))
    && mapOf(entries.edit, patchOk) && (entries.hide === undefined || mapOf(entries.hide, (v) => typeof v === "boolean")) && strArray(entries.deleted) && mapOf(entries.order, strArray)
    && (x.editVer === undefined || mapOf(x.editVer, isStr)) && (x.todoDate === undefined || mapOf(x.todoDate, isStr)) && (x.pickMiss === undefined || mapOf(x.pickMiss, missOk));
}

export function parseDraft(text: string | null): Draft | null {
  if (!text) return null;
  try {
    const d: unknown = JSON.parse(text);
    return isDraft(d) ? d : null;
  } catch {
    return null;
  }
}
