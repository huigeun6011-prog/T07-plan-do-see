import type { Change, EntryFields } from "../changes";
import { validateFields } from "./week-draft";

export type Failure = { key: string; label: string; reason: string };
export type FailureCtx = {
  charName: (id: string) => string;
  entry: (id: string) => { owner: string; fields: EntryFields } | undefined; // saved id or temp id
};

// Infer a field hint when the server only returns a generic fallback.
const GENERIC = /입력값을 확인하세요|입력을 확인하세요/;
export const MAX_NAME = 30;

function fieldReason(f: EntryFields): string | null {
  const own = validateFields(f, null);
  if (own) return own;
  if ([...f.title].length > 100) return "이름은 100자 이하";
  if (f.minutes !== null && f.minutes > 10000) return "시간은 10000분 이하";
  if (f.kind === "boss" && [...f.doping].length > 100) return "도핑은 100자 이하";
  if ([...f.memo].length > 500) return "메모는 500자 이하";
  if (f.targetCount > 1000) return "횟수는 1000 이하";
  return null;
}

// "<who> · <what> (<action>)" and the most specific Korean reason we can give.
export function describeFailure(key: string, change: Change, serverMessage: string, ctx: FailureCtx): Failure {
  let label: string;
  let own: string | null = null;
  switch (change.op) {
    case "character.add": label = `${change.name} (캐릭터 추가)`; own = !change.name.trim() ? "이름을 입력하세요" : [...change.name.trim()].length > MAX_NAME ? "이름은 30자 이하" : null; break;
    case "character.rename": label = `${ctx.charName(change.characterId)} (이름 바꾸기)`; own = !change.name.trim() ? "이름을 입력하세요" : [...change.name.trim()].length > MAX_NAME ? "이름은 30자 이하" : null; break;
    case "character.color": label = `${ctx.charName(change.characterId)} (색)`; break;
    case "character.hide": label = `${ctx.charName(change.characterId)} (삭제)`; break;
    case "characters.order": label = "캐릭터 순서"; break;
    case "entry.add": label = `${ctx.charName(change.characterId)} · ${change.fields.title} (추가)`; own = fieldReason(change.fields); break;
    case "entry.edit": {
      const e = ctx.entry(change.rootId);
      label = `${e?.owner ?? "?"} · ${e?.fields.title ?? "?"} (수정)`;
      own = e ? fieldReason({ ...e.fields, ...change.fields }) : null;
      break;
    }
    case "entry.delete": { const e = ctx.entry(change.rootId); label = `${e?.owner ?? "?"} · ${e?.fields.title ?? "?"} (삭제)`; break; }
    case "entry.hide": case "entry.restore": {
      const e = ctx.entry(change.rootId);
      label = `${e?.owner ?? "?"} · ${e?.fields.title ?? "?"} (${change.op === "entry.hide" ? "숨기기" : "숨김 해제"})`;
      break;
    }
    case "entries.order": label = `${ctx.charName(change.characterId)} (순서)`; break;
    case "run.times": label = "시간 기록"; break;
    case "pick.miss": label = "사유"; break;
    case "retro.decide": label = "주간 회고"; break;
    default: label = "체크";
  }
  const specific = !GENERIC.test(serverMessage);
  return { key, label, reason: specific ? serverMessage : own ?? serverMessage };
}
