import type { DopingLevel } from "../doping";
import type { DopingItem } from "../doping-items";

export type Level = 1 | 2 | 3;
export type BlockLevel = Exclude<Level, 1>;

export type Run = {
  todoId: string;
  characterId: string;
  title?: string;
  unitMinutes: number;
  units: number; // Remaining units only. Pass zero for an already completed todo.
  mesoPerUnit: number;
  level: Level | DopingLevel | "base";
  kind?: "boss" | "mission";
  batchUnits?: number; // A saved todo has one position and block, so counted bosses share one stretch.
};

export type UnitRun = Omit<Run, "level" | "units"> & { level: Level; units: 1 };

export type Block = {
  level: BlockLevel;
  runs: UnitRun[];
  minutes: number;
  transitionMinutes: number;
  slackMinutes: number;
  capacityMinutes: number;
  blockCount: number;
  fill: number;
  underfilled: boolean;
};

export type Segment = {
  characterId: string;
  startMinute: number;
  minutes: number;
  transitionMinutes: number;
  slackMinutes: number;
  meso: number;
  blocks: Block[];
  freeRuns: UnitRun[];
  parts?: SegmentPart[];
};

export type SegmentPart = { runs: UnitRun[]; block?: Block };

export type Plan = {
  minutes: number;
  transitionMinutes: number;
  meso: number;
  segments: Segment[];
  mustDos?: MustDos;
  warnings: (
    | { kind: "shortest-run"; title: string; minutes: number }
    | { kind: "underfilled-block"; characterId: string; fill: number }
  )[];
};

export type MustDoPosition = "first" | "any" | "last";
export type MustDos = Readonly<Record<string, MustDoPosition>>;
export type MustDoPlanResult =
  | { ok: true; plan: Plan }
  | { ok: false; requiredMinutes: number }
  | { ok: false; unavailableTodoIds: string[] }
  | { ok: false; pinConflict: { characterIds: string[] }; unavailableTodoIds: string[] };

export type DrinkStep = { minute: number; item: DopingItem };

export type CharacterRuns = { characterId: string; runs: UnitRun[] };
export type Packing = { blocks: UnitRun[][]; freeRuns: UnitRun[] };
