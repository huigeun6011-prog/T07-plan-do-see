import { validateId, ValidationError } from "../../../lib/validate";
import { jsonBody } from "./handler";

export async function orderIds(request: Request, field: string): Promise<string[]> {
  const { ids } = await jsonBody<{ ids: unknown }>(request);
  if (!Array.isArray(ids)) throw new ValidationError(field, "Send an ordered list of IDs.");
  const clean = ids.map((id: unknown) => validateId(id, field));
  if (new Set(clean).size !== clean.length) throw new ValidationError(field, "Include each ID once.");
  return clean;
}
