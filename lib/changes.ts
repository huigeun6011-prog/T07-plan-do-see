export type EntryFields = {
  kind: "boss" | "mission";
  title: string;
  minutes: number | null;
  partySize: number;
  rewardMeso: number;
  doping: string;
  memo: string;
  targetCount: number;
  cycle: "weekly" | "monthly";
};

export type Change =
  | { op: "character.add"; tempId: string; name: string; color: string | null }
  | { op: "character.rename"; characterId: string; name: string }
  | { op: "character.color"; characterId: string; color: string | null }
  | { op: "character.hide"; characterId: string }
  | { op: "characters.order"; ids: string[] }
  | { op: "entry.add"; tempId: string; characterId: string; fields: EntryFields }
  | { op: "entry.edit"; rootId: string; expectedVersion: string; fields: Partial<EntryFields> }
  | { op: "entry.delete"; rootId: string }
  | { op: "entry.hide"; rootId: string }
  | { op: "entry.restore"; rootId: string }
  | { op: "entries.order"; characterId: string; rootIds: string[] }
  | { op: "todo.done"; todoId: string; done: boolean; runDate: string }
  | { op: "todo.units"; todoId: string; units: number; runDate: string }
  | { op: "todo.minutes"; todoId: string; runDate: string; minutes: number | null }
  | { op: "run.times"; todoId: string; runDate: string; startedAt: string | null; endedAt: string | null; seconds?: number }
  | { op: "pick.miss"; planId: string; todoId: string; reason: string | null }
  | { op: "todo.miss"; todoId: string; reason: string | null }
  | { op: "retro.decide"; planId: string; changes: { entryId: string; entryVersionId: string; minutes: number }[] };

export type ChangeResult = { index: number; ok: true; id?: string } | { index: number; ok: false; message: string };
export type ApplyResult = { results: ChangeResult[] };
