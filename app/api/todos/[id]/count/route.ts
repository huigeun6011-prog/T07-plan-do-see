import { validateUnitsToday } from "../../../../../lib/validate";
import { jsonBody, withOwner } from "../../../_lib/handler";
import { setProgress } from "../../_lib/progress";

export function PUT(request: Request, { params }: RouteContext<"/api/todos/[id]/count">): Promise<Response> {
  return withOwner(request, async (owner) => {
    const { unitsToday } = await jsonBody<{ unitsToday: unknown }>(request);
    const units = validateUnitsToday(unitsToday);
    const { id } = await params;
    return setProgress(owner, id, "cumulative", units > 0, units);
  });
}
