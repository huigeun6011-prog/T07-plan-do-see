import { DOPING_LEVELS } from "../doping";
import { byTodo } from "./metrics";
import type { CharacterRuns, Level, Run, UnitRun } from "./types";

export function groupRuns(runs: readonly Run[]): CharacterRuns[] {
  const byCharacter = new Map<string, UnitRun[]>();
  for (const run of runs) {
    if (run.units <= 0) continue;
    const level = run.level === "base"
      ? 1
      : typeof run.level === "number" ? run.level : DOPING_LEVELS.indexOf(run.level) + 1 as Level;
    const units = byCharacter.get(run.characterId) ?? [];
    for (let unit = 0; unit < run.units; unit++) units.push({ ...run, level, units: 1 });
    byCharacter.set(run.characterId, units);
  }
  return Array.from(byCharacter, ([characterId, units]) => ({ characterId, runs: units.sort(byTodo) }));
}

export function batchBoss(run: Run): Run {
  if (run.kind === "mission" || run.units <= 1) return run;
  return { ...run, units: 1, batchUnits: run.units, unitMinutes: run.unitMinutes * run.units, mesoPerUnit: run.mesoPerUnit * run.units };
}
