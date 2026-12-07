import { connectDatabase } from "../../../../db/client";
import { validateId } from "../../../../lib/validate";
import { json, notFound, withOwner } from "../../_lib/handler";
import { loadRetroOverlay } from "../_lib/overlay";

export function GET(request: Request): Promise<Response> {
  return withOwner(request, async (owner) => {
    const selected = new URL(request.url).searchParams.get("planId");
    const planId = selected === null ? undefined : validateId(selected, "plan_id");
    const retro = await loadRetroOverlay(connectDatabase(), owner, new Date(), planId);
    if (planId && !retro) return notFound("plan_id", "회고할 주간 계획을 확인하세요.");
    return json({ ok: true, retro });
  });
}
