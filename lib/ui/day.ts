import type { WeekData, WeekTodo } from "../../db/week";
import type { ConfirmDayPlanInput, DayPlanPick, DayPlanSource, ReviseDayPlanInput } from "../../db/day-plan";
import { mustDoRank, segmentParts, segmentTransitionMinutes, sequencePlan, simulate, transitionMinutesFor, type MustDoPosition, type MustDos, type Plan, type Run, type Segment, type SegmentPart } from "../day-planner";
import { DOPING_LEVELS, dopingLevel } from "../doping";
import type { DopingItem } from "../doping-items";
import { DAY_PLAN } from "../limits";
import { samePins, type Pins } from "./day-narrow";
import { classifyWeekTodo, remainingUnits } from "../week-logic";
import { moveInList } from "./draft";

// ---- the runs the planner works on ---------------------------------------------------------------

export const plannedMesoPerUnit = (todo: WeekTodo | undefined, cut: ReadonlySet<string>): number =>
  todo?.kind === "boss" && !(todo.entry_id && cut.has(todo.entry_id)) ? todo.meso / todo.target_count : 0;

// Every UNDONE boss or mission with minutes becomes a run; items without minutes (timer off) are skipped without an error.
// Bosses and missions carry their doping level. Only bosses contribute meso.
export function buildDayRuns(week: WeekData): { runs: Run[]; todos: Map<string, WeekTodo>; monthly: Set<string> } {
  const cut = new Set([...week.summary.weekly.cutEntryIds, ...week.summary.monthly.cutEntryIds]);
  const runs: Run[] = [];
  const todos = new Map<string, WeekTodo>();
  const monthly = new Set<string>(); // todo ids of the monthly plan
  for (const period of [week.weekly, week.monthly]) {
    for (const g of period.groups) {
      for (const t of [...g.bosses, ...g.missions]) {
        todos.set(t.id, t);
        if (period === week.monthly) monthly.add(t.id);
        const units = t.is_done ? 0 : remainingUnits(t);
        const unitMinutes = Math.round((t.expected_minutes ?? 0) / t.target_count);
        if (units < 1 || !(unitMinutes > 0)) continue;
        const boss = t.kind === "boss";
        runs.push({
          todoId: t.id, characterId: g.character.id, title: t.title, unitMinutes, units, kind: boss ? "boss" : "mission",
          mesoPerUnit: plannedMesoPerUnit(t, cut),
          level: dopingLevel(t.doping),
        });
      }
    }
  }
  return { runs, todos, monthly };
}

// The recommendation only plans weekly items: monthly ones (the monthly boss) are done whenever the human likes. A hand pick may still take them.
export const recommendRuns = (runs: readonly Run[], monthly: ReadonlySet<string>): Run[] => runs.filter((r) => !monthly.has(r.todoId));

export function remainingMustDos(picks: readonly DayPlanPick[], runs: readonly Run[]): MustDos {
  const eligible = new Set(runs.filter((run) => run.kind === "boss" && run.units > 0 && run.unitMinutes > 0).map((run) => run.todoId));
  return Object.fromEntries(picks.flatMap((pick): [string, MustDoPosition][] =>
    pick.must_do && eligible.has(pick.todo_id) && pick.units_today - pick.units_before < pick.planned_units
      ? [[pick.todo_id, pick.must_do]] : [],
  ));
}

export function remainingRevisionPicks(saved: readonly DayPlanPick[], runs: readonly Run[]): Picks {
  const available = new Map(runs.map((run) => [run.todoId, run.units]));
  return Object.fromEntries(saved.flatMap((pick): [string, number][] => {
    const remaining = available.get(pick.todo_id) ?? 0;
    const left = Math.min(remaining, pick.planned_units - Math.max(0, pick.units_today - pick.units_before));
    return left > 0 ? [[pick.todo_id, pick.must_do ? remaining : left]] : [];
  }));
}

// ---- pick mode ------------------------------------------------------------------------------------

export type Picks = Record<string, number>; // todo id -> planned units (>= 1)

// One tap: a boss toggles; a counter adds one planned unit and wraps back to 0 after the remaining ones.
export function cyclePick(picks: Picks, todoId: string, remaining: number): Picks {
  const now = picks[todoId] ?? 0;
  const next = now >= remaining ? 0 : now + 1;
  const { [todoId]: _old, ...rest } = picks;
  void _old;
  return next ? { ...rest, [todoId]: next } : rest;
}

export const runsFromPicks = (all: readonly Run[], picks: Picks): Run[] =>
  all.flatMap((r) => (picks[r.todoId] ? [{ ...r, units: Math.min(r.units, picks[r.todoId]) }] : []));

const unitsOf = (plan: Plan) => plan.segments.flatMap((segment) => segmentParts(segment).flatMap((part) => part.runs));

export function picksFromPlan(plan: Plan): Picks {
  const out: Picks = {};
  for (const r of unitsOf(plan)) out[r.todoId] = (out[r.todoId] ?? 0) + (r.batchUnits ?? 1);
  return out;
}

// The todos in execution order (the number badges).
export function planOrder(plan: Plan): string[] {
  return [...new Set(unitsOf(plan).map((r) => r.todoId))];
}

export const samePicks = (a: Picks, b: Picks): boolean => {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
};

// `recommended` only while the picks are exactly what the recommendation gave.
export const pickSource = (picks: Picks, recommended: Picks | null): DayPlanSource => (recommended && samePicks(picks, recommended) ? "recommended" : "own");

// The last recommendation's plan, while picks and pins are still exactly its own. Minutes are only the budget, never part of this test.
export const keepRecommendation = (rec: { plan: Plan; picks: Picks; pins: Pins } | null, picks: Picks, active: Pins): Plan | null =>
  rec && samePicks(picks, rec.picks) && samePins(active, rec.pins) ? rec.plan : null;

// Show the plan whenever there are picks and something to draw; confirm only while it fits the budget (`need` is null).
export const planAvailability = (picks: Picks, plan: Plan, need: number | null): { show: boolean; canConfirm: boolean } => {
  const show = Object.keys(picks).length > 0 && plan.segments.length > 0;
  return { show, canConfirm: show && need === null };
};

// ---- confirm ---------------------------------------------------------------------------------------

// The server takes minutes, doping and title from the database: only ids, units, order and block go over.
export function confirmPayload(plan: Plan, budgetMinutes: number, source: DayPlanSource, today?: string): ConfirmDayPlanInput {
  const picks: ConfirmDayPlanInput["picks"] = [];
  const seen = new Set<string>();
  const counts = picksFromPlan(plan);
  let blockNo = 0;
  for (const [i, seg] of plan.segments.entries()) {
    const place = (run: UnitRun, no: number | null, level: 2 | 3 | null) => {
      const { todoId } = run;
      if (seen.has(todoId)) return;
      seen.add(todoId);
      picks.push({
        todoId, position: picks.length + 1, plannedUnits: counts[todoId], blockNo: no, blockLevel: level,
        mustDo: plan.mustDos && Object.hasOwn(plan.mustDos, todoId) ? plan.mustDos[todoId] : null,
        sequence: {
          segment: i + 1, characterId: run.characterId, unitMinutes: run.unitMinutes / (run.batchUnits ?? 1),
          level: run.level, kind: run.kind === "mission" ? "mission" : "boss",
        },
      });
    };
    for (const { runs, block } of segmentParts(seg)) {
      const no = block ? ++blockNo : null;
      for (const run of runs) place(run, no, block?.level ?? null);
    }
  }
  return { budgetMinutes, pickSource: source, picks, ...(today !== undefined && { today }) };
}

// Shape guard for the server action (values are validated by confirmDayPlan itself).
export function toConfirmInput(raw: unknown): ConfirmDayPlanInput {
  const o = raw as Partial<ConfirmDayPlanInput> | null;
  if (!o || typeof o !== "object" || !Array.isArray(o.picks)) throw new TypeError("bad confirm input");
  return { budgetMinutes: o.budgetMinutes as number, pickSource: o.pickSource as DayPlanSource, picks: o.picks, today: o.today };
}

export function toReviseInput(raw: unknown): ReviseDayPlanInput {
  const input = toConfirmInput(raw);
  const { expectedVersionId } = raw as ReviseDayPlanInput;
  return { ...input, today: input.today as string, expectedVersionId };
}

// ---- timeline display model ------------------------------------------------------------------------

type UnitRun = Segment["freeRuns"][number];
export type RunGroup = { run: UnitRun; count: number };
// One column of the horizontal plan: a 30-minute block (with its level band) or the free runs; the drinks that fall inside it.
export type ColumnView = {
  kind: "block" | "free"; level: 2 | 3 | null; label: string | null; underfilled: boolean;
  startMinute: number; minutes: number; drinks: { minute: number; item: DopingItem }[]; runs: RunGroup[];
};
// The total shown for a sequence: its run minutes plus the transition time (when the planner provides one).
export const segmentTotal = (seg: { minutes: number; transitionMinutes?: number }): number => Math.round(seg.minutes + (seg.transitionMinutes ?? 0));

export type SegmentView = {
  cols: ColumnView[];
  characterId: string; startMinute: number; minutes: number; transitionMinutes: number; slackMinutes: number; meso: number;
  start: DopingItem[]; // drunk when the segment starts
  rail: { minute: number; pct: number; item: DopingItem }[]; // re-drinks later in the segment
  blocks: { level: 2 | 3; label: string; minutes: number; transitionMinutes: number; slackMinutes: number; underfilled: boolean; runs: RunGroup[] }[];
  free: RunGroup[];
};

// Consecutive units of one todo (a counter) show as one tile with a count.
export function groupUnits(runs: readonly UnitRun[]): RunGroup[] {
  const out: RunGroup[] = [];
  for (const run of runs) {
    const last = out[out.length - 1];
    if (last && last.run.todoId === run.todoId) last.count += run.batchUnits ?? 1;
    else out.push({ run, count: run.batchUnits ?? 1 });
  }
  return out;
}

export function segmentView(seg: Segment, items: readonly DopingItem[]): SegmentView {
  const steps = simulate(seg, items);
  const first = steps.filter((s) => s.minute <= seg.startMinute);
  const spans = segmentParts(seg).map(({ runs, block }) => ({
    kind: block ? "block" as const : "free" as const,
    level: block?.level ?? null,
    label: block ? `${Math.round(block.minutes)}/${block.capacityMinutes}` : null,
    underfilled: block?.underfilled ?? false,
    minutes: block?.minutes ?? runs.reduce((n, r) => n + r.unitMinutes, 0),
    runs: groupUnits(runs),
  }));
  let at = seg.startMinute;
  const cols = spans.map((c, i): ColumnView => {
    const startMinute = at;
    at += c.minutes;
    const last = i === spans.length - 1;
    return { ...c, startMinute, drinks: steps.filter((st) => st.minute >= startMinute && (last || st.minute < at)).map((st) => ({ minute: st.minute, item: st.item })) };
  });
  return {
    cols,
    characterId: seg.characterId, startMinute: seg.startMinute, minutes: seg.minutes,
    transitionMinutes: seg.transitionMinutes, slackMinutes: seg.slackMinutes, meso: seg.meso,
    start: [...new Map(first.map((s) => [s.item.name, s.item])).values()],
    rail: steps.filter((s) => s.minute > seg.startMinute).map((s) => ({ minute: s.minute, pct: seg.minutes ? ((s.minute - seg.startMinute) / seg.minutes) * 100 : 0, item: s.item })),
    blocks: seg.blocks.map((b) => ({
      level: b.level, label: `${Math.round(b.minutes)}/${b.capacityMinutes}`,
      minutes: b.minutes, transitionMinutes: b.transitionMinutes, slackMinutes: b.slackMinutes,
      underfilled: b.underfilled, runs: groupUnits(b.runs),
    })),
    free: groupUnits(seg.freeRuns),
  };
}

// The stored plan back into segments (same renderer as a fresh recommendation): consecutive picks of one character make a segment.
export function segmentsFromPicks(picks: readonly DayPlanPick[], mesoOf: (todoId: string) => number): Segment[] {
  const { BLOCK_MINUTES, MIN_BLOCK_FILL } = DAY_PLAN;
  const sorted = [...picks].sort((a, b) => a.position - b.position);
  const segments: Segment[] = [];
  for (const [i, p] of sorted.entries()) {
    const character = p.character_id ?? "";
    let seg = segments[segments.length - 1];
    const sequenced = p.segment_no != null;
    if (!seg || seg.characterId !== character || (sequenced && p.segment_no !== sorted[i - 1]?.segment_no)) {
      seg = { characterId: character, startMinute: 0, minutes: 0, transitionMinutes: 0, slackMinutes: 0, meso: 0, blocks: [], freeRuns: [], parts: [] };
      segments.push(seg);
    }
    const kind = (p.is_boss ?? (classifyWeekTodo(p) === "boss")) ? "boss" : "mission";
    const level = sequenced
      ? (DOPING_LEVELS.indexOf(dopingLevel(p.doping)) + 1) as UnitRun["level"]
      : p.block_level ?? 1;
    const batchUnits = sequenced && (kind === "boss" || p.block_no !== null) ? p.planned_units : 1;
    const unitMinutes = p.planned_units ? p.planned_minutes / p.planned_units * batchUnits : 0;
    const units: UnitRun[] = Array.from({ length: p.planned_units / batchUnits }, () => ({
      todoId: p.todo_id, characterId: character, title: p.title, unitMinutes, units: 1, mesoPerUnit: mesoOf(p.todo_id) * batchUnits, level, kind,
      ...(batchUnits > 1 && { batchUnits }),
    }));
    seg.minutes += p.planned_minutes;
    seg.meso += units.reduce((s, u) => s + u.mesoPerUnit, 0);
    const parts = seg.parts!;
    const previous = parts.at(-1);
    if (p.block_level === null) {
      seg.freeRuns.push(...units);
      if (previous && !previous.block) previous.runs.push(...units);
      else parts.push({ runs: units });
    } else if (previous?.block && sorted[i - 1]?.block_no === p.block_no) {
      previous.runs.push(...units);
    } else {
      const block = { level: p.block_level ?? 2, runs: units, minutes: 0, transitionMinutes: 0, slackMinutes: 0, capacityMinutes: BLOCK_MINUTES, blockCount: 1, fill: 0, underfilled: false } as const;
      seg.blocks.push(block);
      parts.push({ runs: units, block });
    }
  }
  for (const seg of segments) {
    for (const b of seg.blocks) {
      b.minutes = b.runs.reduce((s, r) => s + r.unitMinutes, 0);
      const longest = Math.max(0, ...b.runs.filter((r) => r.kind !== "mission" && r.level > 1).map((r) => r.unitMinutes));
      b.capacityMinutes = Math.max(1, Math.ceil(longest / BLOCK_MINUTES)) * BLOCK_MINUTES;
      b.blockCount = b.capacityMinutes / BLOCK_MINUTES;
      b.fill = b.minutes / b.capacityMinutes;
      b.underfilled = b.fill < MIN_BLOCK_FILL;
      b.transitionMinutes = transitionMinutesFor(b.runs);
      b.slackMinutes = b.transitionMinutes;
    }
    seg.transitionMinutes = segmentTransitionMinutes(segmentParts(seg));
    seg.slackMinutes = seg.transitionMinutes;
  }
  sequencePlan(segments);
  return segments;
}

function runsInOrder(runs: readonly UnitRun[], ids: readonly string[]): UnitRun[] {
  const byId = new Map<string, UnitRun[]>();
  for (const run of runs) {
    const units = byId.get(run.todoId);
    if (units) units.push(run);
    else byId.set(run.todoId, [run]);
  }
  return ids.flatMap((id) => byId.get(id) ?? []);
}

// Keep intact doping blocks. A split block uses each high-level boss's own block
// so its dose still applies at the new position, with no capacity rule on the move.
function movedParts(parts: SegmentPart[], runs: UnitRun[]): SegmentPart[] {
  type Block = NonNullable<SegmentPart["block"]>;
  const sources = new Map<UnitRun, Block>();
  for (const { block } of parts) if (block) {
    for (const run of block.runs) sources.set(run, block);
  }
  const spans: { source?: Block; runs: UnitRun[] }[] = [];
  for (const run of runs) {
    const source = sources.get(run);
    const last = spans.at(-1);
    if (last && last.source === source) last.runs.push(run);
    else spans.push({ source, runs: [run] });
  }
  const result: SegmentPart[] = [];
  const append = (runs: UnitRun[], block?: Block) => {
    const last = result.at(-1);
    if (!block && last && !last.block) last.runs.push(...runs);
    else result.push({ runs, block });
  };
  for (const { source, runs: span } of spans) {
    if (!source) {
      append(span);
    } else if (source.runs.length === span.length && span[0].kind !== "mission"
      && (source.blockCount === 1 || source.runs[0].todoId === span[0].todoId)) {
      const transitionMinutes = transitionMinutesFor(span);
      append(span, { ...source, runs: span, transitionMinutes, slackMinutes: transitionMinutes });
    } else {
      for (const group of groupUnits(span)) {
        const units = span.filter((run) => run.todoId === group.run.todoId);
        const { kind, level } = group.run;
        if (kind === "mission" || level === 1) {
          append(units);
        } else {
          const minutes = units.reduce((sum, run) => sum + run.unitMinutes, 0);
          const blockCount = Math.max(1, Math.ceil(minutes / DAY_PLAN.BLOCK_MINUTES));
          const capacityMinutes = blockCount * DAY_PLAN.BLOCK_MINUTES;
          const fill = minutes / capacityMinutes;
          const transitionMinutes = transitionMinutesFor(units);
          append(units, { level, runs: units, minutes, capacityMinutes, blockCount, fill,
            underfilled: fill < DAY_PLAN.MIN_BLOCK_FILL, transitionMinutes, slackMinutes: transitionMinutes });
        }
      }
    }
  }
  return result;
}

export function keepRevisionOrder(plan: Plan, saved: readonly DayPlanPick[]): Plan {
  const positions = new Map(saved.map((pick) => [pick.todo_id, pick.position]));
  const rank = (id: string) => mustDoRank(plan.mustDos?.[id]);
  const position = (id: string) => positions.get(id) ?? Infinity;
  const ordered = plan.segments.map((segment) => {
    const parts = segmentParts(segment);
    const runs = parts.flatMap((part) => part.runs);
    const ids = [...new Set(runs.map((run) => run.todoId))];
    const sorted = [...ids].sort((a, b) => rank(a) - rank(b) || position(a) - position(b));
    const next = sorted.every((id, i) => id === ids[i]) ? parts : movedParts(parts, runsInOrder(runs, sorted));
    const transitionMinutes = segmentTransitionMinutes(next);
    return {
      first: rank(sorted[0]), last: rank(sorted[sorted.length - 1]), position: Math.min(...ids.map(position)),
      segment: {
        ...segment, parts: next, transitionMinutes, slackMinutes: transitionMinutes,
        blocks: next.flatMap(({ block }) => block ? [block] : []),
        freeRuns: next.flatMap(({ block, runs }) => block ? [] : runs),
      },
    };
  }).sort((a, b) => a.first - b.first || a.last - b.last || a.position - b.position);
  const segments = ordered.map(({ segment }) => segment);
  return { ...plan, segments, ...sequencePlan(segments) };
}

export function moveDaySegments(segments: Segment[], active: string, over: string, mustDos?: MustDos): Segment[] {
  if (active === over) return segments;
  for (const [segmentIndex, segment] of segments.entries()) {
    const parts = segmentParts(segment);
    const runs = parts.flatMap((part) => part.runs);
    const order = [...new Set(runs.map((run) => run.todoId))];
    const from = order.indexOf(active);
    const to = order.indexOf(over);
    if (from === -1 || to === -1) continue;
    const moved = moveInList(order, from, to);
    if (!moved.every((id, i) => i === 0 || mustDoRank(mustDos?.[moved[i - 1]]) <= mustDoRank(mustDos?.[id]))) break;
    const next = movedParts(parts, runsInOrder(runs, moved));
    const transitionMinutes = segmentTransitionMinutes(next);
    const updated = segments.map((s, i) => i === segmentIndex ? {
      ...s, parts: next, transitionMinutes, slackMinutes: transitionMinutes,
      blocks: next.flatMap(({ block }) => block ? [block] : []),
      freeRuns: next.flatMap(({ block, runs }) => block ? [] : runs),
    } : { ...s });
    sequencePlan(updated);
    return updated;
  }
  return segments;
}

export function reorderedDayPicks(picks: readonly DayPlanPick[], order: readonly string[]): DayPlanPick[] | null {
  const byId = new Map(picks.map((pick) => [pick.todo_id, pick]));
  const sorted = [...picks].sort((a, b) => a.position - b.position);
  if (picks.length !== order.length || new Set(order).size !== order.length || order.some((id) => !byId.has(id))) return null;
  const ordered = order.map((id, i) => ({ ...byId.get(id)!, position: i + 1 }));
  if (ordered.some((pick, i) => pick.todo_id !== sorted[i].todo_id && pickDone(sorted[i], undefined))) return null;
  if (ordered.some((pick, i) => i > 0 && mustDoRank(pick.must_do) < mustDoRank(ordered[i - 1].must_do))) return null;
  const byReorderedId = new Map(ordered.map((pick) => [pick.todo_id, pick]));
  let offset = 0;
  let blockNo = 0;
  for (const segment of segmentsFromPicks(sorted, () => 0)) {
    const parts = segmentParts(segment);
    const runs = parts.flatMap((part) => part.runs);
    const ids = new Set(runs.map((run) => run.todoId));
    const moved = order.slice(offset, offset + ids.size);
    if (moved.some((id) => !ids.has(id))) return null;
    offset += ids.size;
    for (const part of movedParts(parts, runsInOrder(runs, moved))) {
      const no = part.block ? ++blockNo : null;
      for (const run of part.runs) {
        const pick = byReorderedId.get(run.todoId)!;
        pick.block_no = no;
        pick.block_level = part.block?.level ?? null;
      }
    }
  }
  return ordered;
}

// ---- the panel on the home ------------------------------------------------------------------------

// A tap on a cell: picks it for the plan only while the panel is open and no plan is stored; otherwise it marks done.
export const tapMeaning = (panelOpen: boolean, hasPlan: boolean): "pick" | "done" => (panelOpen && !hasPlan ? "pick" : "done");

// Units finished today (a plain check counts as one); the draft-applied week data is the source.
export const unitsDoneToday = (t: Pick<WeekTodo, "target_count" | "today_done" | "today_units">): number =>
  t.target_count === 1 ? (t.today_done ? 1 : 0) : t.today_units;

// A pick is done when today's finished units, minus what was done before the plan, reach the planned units.
export function pickDone(p: Pick<DayPlanPick, "todo_id" | "planned_units" | "units_before" | "units_today">, todo: WeekTodo | undefined): boolean {
  const today = todo ? unitsDoneToday(todo) : p.units_today;
  return today - p.units_before >= p.planned_units;
}

export const picksDoneCount = (picks: readonly DayPlanPick[], todos: ReadonlyMap<string, WeekTodo>): number =>
  picks.filter((p) => pickDone(p, todos.get(p.todo_id))).length;

// The collapsed line of the panel: `오늘 90분 · 5/7`, empty without a plan.
export const chipText = (stored: { plan: { budget_minutes: number }; picks: readonly DayPlanPick[] } | null, todos: ReadonlyMap<string, WeekTodo>): string =>
  stored ? `오늘 ${stored.plan.budget_minutes}분 · ${picksDoneCount(stored.picks, todos)}/${stored.picks.length}` : "";

// The stored plan as pick state: planned units and the badge number (the stored position) per todo.
export function storedPickState(picks: readonly DayPlanPick[]): { picks: Picks; order: Map<string, number> } {
  return {
    picks: Object.fromEntries(picks.map((p) => [p.todo_id, p.planned_units])),
    order: new Map(picks.map((p) => [p.todo_id, p.position] as const)),
  };
}

// Only picked cells carry a number badge.
export const badgeFor = (todoId: string, state: { picks: Picks; order: ReadonlyMap<string, number> }): number | undefined =>
  state.picks[todoId] > 0 ? state.order.get(todoId) : undefined;

// History tabs open on the latest PREVIOUS version when there are several (the current one is already on screen); else the only one.
export const historyDefaultId = (ids: readonly string[]): string | null => ids.length === 0 ? null : ids[ids.length > 1 ? ids.length - 2 : 0];

// Minutes of one character's visit: the picks' minutes, the same numbers the plan's total (plan.minutes) adds up. The doping slack (`transitionMinutes`) is not part of it.
export const segmentTotalMinutes = (seg: Pick<Segment, "minutes">): number => Math.round(seg.minutes);
