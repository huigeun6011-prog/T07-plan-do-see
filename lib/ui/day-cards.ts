import type { DayPlanDetail, DayPlanPick } from "../../db/day-plan";
import type { WeekPeriod, WeekTodo } from "../../db/week";
import { segmentParts, type Segment } from "../day-planner";
import { groupUnits, pickDone, unitsDoneToday, type RunGroup } from "./day";

// How much of the completed card before the first pending one stays visible after the pre-scroll (px).
export const PRE_SCROLL_PEEK_PX = 28;

export type PlanGroup = RunGroup & { id: string };
export type ExtraCard = { todoId: string; characterId: string };
// One character's box in the plan strip: earlier-version completions, this version's picks, then the off-plan completions.
export type CardSection = { characterId: string; segment?: Segment; groups: PlanGroup[]; earlier: DayPlanPick[]; extras: string[] };

// Consecutive units of one todo make one card; the same todo twice in a segment merges.
export function segmentGroups(segment: Segment): PlanGroup[] {
  const byId = new Map<string, PlanGroup>();
  for (const group of groupUnits(segmentParts(segment).flatMap((part) => part.runs))) {
    const id = group.run.todoId;
    const previous = byId.get(id);
    if (previous) previous.count += group.count;
    else byId.set(id, { ...group, id });
  }
  return [...byId.values()];
}

// A-type: picks of EARLIER versions of today's plan that are not in the current version and are done today.
// A later version's pick of the same todo wins; the order is the order of the versions, then of the positions.
export function earlierPicks(
  history: readonly DayPlanDetail[], currentId: string, currentPickIds: ReadonlySet<string>,
  todoOf: (todoId: string) => WeekTodo | undefined,
): DayPlanPick[] {
  const byTodo = new Map<string, DayPlanPick>();
  for (const version of history) {
    if (version.plan.id === currentId) continue;
    for (const pick of [...version.picks].sort((a, b) => a.position - b.position)) {
      if (!currentPickIds.has(pick.todo_id)) byTodo.set(pick.todo_id, pick);
    }
  }
  return [...byTodo.values()].filter((pick) => pickDone(pick, todoOf(pick.todo_id)));
}

// C-type: bosses (not missions) of the weekly and monthly plan that count as done today and are in NO version's picks.
export function outsideBosses(periods: readonly WeekPeriod[], planned: ReadonlySet<string>): ExtraCard[] {
  const out: ExtraCard[] = [];
  for (const period of periods) {
    for (const group of period.groups) {
      for (const todo of group.bosses) {
        if (planned.has(todo.id) || unitsDoneToday(todo) < 1) continue;
        if (!out.some((card) => card.todoId === todo.id)) out.push({ todoId: todo.id, characterId: group.character.id });
      }
    }
  }
  return out;
}

export const plannedTodoIds = (versions: readonly DayPlanDetail[], current?: DayPlanDetail | null): Set<string> =>
  new Set([...versions, ...(current ? [current] : [])].flatMap((version) => version.picks.map((pick) => pick.todo_id)));

const characterOfPick = (pick: DayPlanPick): string => pick.character_id ?? "";

// The strip's boxes, left to right: characters that only have earlier completions (earlier versions' order),
// then the current version's segments, then characters that only have off-plan completions.
// Earlier cards go into a character's first box, off-plan cards into its last box.
export function buildSections(segments: readonly Segment[], earlier: readonly DayPlanPick[] = [], extras: readonly ExtraCard[] = []): CardSection[] {
  const planned = new Set(segments.map((segment) => segment.characterId));
  const earlierOnly = [...new Set(earlier.map(characterOfPick))].filter((id) => !planned.has(id));
  const sections: CardSection[] = [
    ...earlierOnly.map((characterId): CardSection => ({ characterId, groups: [], earlier: [], extras: [] })),
    ...segments.map((segment): CardSection => ({ characterId: segment.characterId, segment, groups: segmentGroups(segment), earlier: [], extras: [] })),
  ];
  for (const characterId of new Set(extras.map((card) => card.characterId))) {
    if (!sections.some((section) => section.characterId === characterId)) sections.push({ characterId, groups: [], earlier: [], extras: [] });
  }
  const first = new Map<string, CardSection>();
  const last = new Map<string, CardSection>();
  for (const section of sections) {
    if (!first.has(section.characterId)) first.set(section.characterId, section);
    last.set(section.characterId, section);
  }
  for (const pick of earlier) first.get(characterOfPick(pick))!.earlier.push(pick);
  for (const { todoId, characterId } of extras) last.get(characterId)!.extras.push(todoId);
  return sections;
}

// Completion flags of the plan-side cards (earlier ones, then this version's), left to right. The `+` side is not part of it.
export function planSideDone(sections: readonly CardSection[], picks: ReadonlyMap<string, DayPlanPick>, done: (pick: DayPlanPick) => boolean): boolean[] {
  return sections.flatMap((section) => [
    ...section.earlier.map(done),
    ...section.groups.map((group) => { const pick = picks.get(group.id); return !!pick && done(pick); }),
  ]);
}

export const firstPendingIndex = (flags: readonly boolean[]): number => flags.indexOf(false);

// How many completed cards come before the first pending one; 0 when there is nothing to skip (no pending card, or it is first).
export function leadingDoneCount(flags: readonly boolean[]): number {
  const first = firstPendingIndex(flags);
  return first > 0 ? first : 0;
}

// scrollLeft that puts the first pending card near the left edge and leaves a peek of the completed card before it.
export const preScrollLeft = (previousCardRight: number, peek = PRE_SCROLL_PEEK_PX): number => Math.max(0, Math.round(previousCardRight - peek));
