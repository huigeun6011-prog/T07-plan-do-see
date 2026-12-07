import { connectDatabase } from "../../../../db/client";
import { commitEntryLines } from "../../../../db/register";
import { type EntryLineDefaults, parseEntryLines } from "../../../../lib/entry-lines";
import { ValidationError } from "../../../../lib/validate";
import { json, jsonBody, withOwner } from "../../_lib/handler";

export function POST(request: Request): Promise<Response> {
  return withOwner(request, async (owner) => {
    const { text, defaults } = await jsonBody<{ text: string; defaults: EntryLineDefaults }>(request);
    const { rows, errors } = parseEntryLines(text, defaults);
    if (errors.length) return json({ field: "text", message: errors[0].message, errors }, { status: 400 });
    if (!rows.length) throw new ValidationError("text", "등록할 줄을 입력하세요.");

    const { entries, conflictingLines } = await commitEntryLines(connectDatabase(), owner, rows, new Date());
    if (conflictingLines.length) {
      return json({ field: "title", message: "이미 등록된 제목이 있습니다.", conflictingLines }, { status: 409 });
    }
    return json({ ok: true, entries }, { revalidate: "/register" });
  });
}
