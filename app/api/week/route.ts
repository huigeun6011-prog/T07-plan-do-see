import { connectDatabase } from "../../../db/client";
import { loadRegistration } from "../../../db/register";
import { loadWeek } from "../../../db/week";
import { json, withOwner } from "../_lib/handler";

export function GET(request: Request): Promise<Response> {
  return withOwner(request, async (owner) => {
    const sql = connectDatabase();
    const [data, reg] = await Promise.all([loadWeek(sql, owner, new Date()), loadRegistration(sql, owner)]);
    return json({ ok: true, owner, data, reg });
  });
}
