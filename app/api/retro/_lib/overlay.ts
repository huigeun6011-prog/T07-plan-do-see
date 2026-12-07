import type { SqlClient } from "../../../../db/client";
import type { OwnerId } from "../../../../db/owner";
import { listPlans } from "../../../../db/plans";
import { getLatestClosedWeekRetro, getWeeklyRetro } from "../../../../db/weekly-retro";
import { jobKeyForName } from "../../../../lib/job-aliases";
import { decisionRows, weekNeighbors, type RetroOverlay, type RetroOverlayGroup } from "../../../../lib/ui/retro";

export async function loadRetroOverlay(sql: SqlClient, owner: OwnerId, now: Date, planId?: string): Promise<RetroOverlay | null> {
  const id = planId ?? (await getLatestClosedWeekRetro(sql, owner, now))?.planId;
  const retro = id ? await getWeeklyRetro(sql, owner, id, now) : null;
  if (!retro) return null;

  const groups = new Map<string | null, RetroOverlayGroup>();
  for (const row of retro.allRows) {
    const { characterId, characterName, characterColor } = row;
    let group = groups.get(characterId);
    if (!group) {
      group = { characterId, characterName, characterColor, jobKey: jobKeyForName(characterName ?? ""), rows: [] };
      groups.set(characterId, group);
    }
    group.rows.push(row);
  }
  const { plan, decision, chips } = retro;
  // listPlans uses an exclusive cutoff. Include weeks closing at this millisecond.
  const closedWeeks = await listPlans(sql, owner, { kind: "weekly", endedBefore: new Date(now.getTime() + 1) });
  const neighbors = weekNeighbors(closedWeeks.map((p) => p.root_id), plan.root_id);
  const canDecide = !decision && new Date(plan.ends_at) <= now;
  const candidates = canDecide
    ? decisionRows(retro.rows).map(({ suggestedMinutes: _legacy, ...row }) => row)
    : [];
  return { plan, decision, canDecide, chips, neighbors, decisionRows: candidates, groups: [...groups.values()] };
}
