import { ValidationError } from "../../../../../lib/validate";
import { jsonBody, withOwner } from "../../../_lib/handler";
import { setProgress } from "../../_lib/progress";

export function PUT(request: Request, { params }: RouteContext<"/api/todos/[id]/done">): Promise<Response> {
  return withOwner(request, async (owner) => {
    const { done } = await jsonBody<{ done: unknown }>(request);
    if (typeof done !== "boolean") throw new ValidationError("done", "완료 여부를 선택하세요.");
    const { id } = await params;
    return setProgress(owner, id, "plain", done);
  });
}
