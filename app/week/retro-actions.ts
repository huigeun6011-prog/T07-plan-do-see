"use server";

import { connectDatabase } from "../../db/client";
import { listPlans } from "../../db/plans";
import { getLatestClosedWeekRetro, getPendingWeekRetro, getWeeklyRetro } from "../../db/weekly-retro";
import { jobKeyForName } from "../../lib/job-aliases";
import { decisionRows, weekNeighbors, type PendingRetro, type RetroBell, type RetroOverlay, type RetroOverlayGroup } from "../../lib/ui/retro";
import { withRegistrationResult } from "../register/action-result";
import type { WeekActionResult } from "./types";

export async function loadPendingRetroAction(): Promise<WeekActionResult<{ retro: PendingRetro | null }>> {
  return withRegistrationResult(async (owner) => {
    const retro = await getPendingWeekRetro(connectDatabase(), owner, new Date());
    return {
      ok: true,
      retro: retro ? { planId: retro.plan.root_id, title: retro.plan.title, rows: decisionRows(retro.rows) } : null,
    };
  });
}

export async function loadRetroBellAction(): Promise<WeekActionResult<{ bell: RetroBell | null }>> {
  return withRegistrationResult(async (owner) => ({
    ok: true,
    bell: await getLatestClosedWeekRetro(connectDatabase(), owner, new Date()),
  }));
}

export async function loadRetroOverlayAction(planId?: string): Promise<WeekActionResult<{ retro: RetroOverlay | null }>> {
  return withRegistrationResult<{ retro: RetroOverlay | null }>(async (owner) => {
    const sql = connectDatabase();
    const now = new Date();
    const id = planId ?? (await getLatestClosedWeekRetro(sql, owner, now))?.planId;
    const retro = id ? await getWeeklyRetro(sql, owner, id, now) : null;
    if (!retro) return { ok: true, retro: null };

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
    return { ok: true, retro: { plan, decision, canDecide, chips, neighbors, decisionRows: candidates, groups: [...groups.values()] } };
  });
}
