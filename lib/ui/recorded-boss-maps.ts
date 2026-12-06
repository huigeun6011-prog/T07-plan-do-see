import { matchesLabel, REGIONS, type Pixels, type Shape } from "../../scripts/maple-boss-timer/boss-timer";
import type { Boss, BossDifficulty } from "./auto-boss-measurement";
import masks from "./recorded-boss-masks.json";

type Stage = "combat" | "reward" | "lucid-opening" | "lucid-tower" | "same-map"
  | "will-one" | "will-two" | "will-three";
type PackedShape = [x: number, y: number, columns: number, data: string];
type MapMask = {
  boss: Boss;
  stage: Stage;
  name: PackedShape;
  difficulty: BossDifficulty;
  suffix: PackedShape;
};

function unpack([x, y, columns, data]: PackedShape): Shape {
  // Four two-bit cells per byte on a two-pixel grid: ignored, lit or dark.
  const shape: Shape = { lit: [], dark: [] };
  const bytes = atob(data);
  for (let i = 0; i < bytes.length * 4; i++) {
    const value = (bytes.charCodeAt(i >> 2) >> (2 * (i % 4))) & 3;
    if (value === 1 || value === 2) {
      const points = value === 1 ? shape.lit : shape.dark;
      points.push([x + 2 * (i % columns), y + 2 * Math.floor(i / columns)]);
    }
  }
  return shape;
}

const mapMasks = (masks as unknown as MapMask[]).map((entry) => ({
  ...entry, name: unpack(entry.name), suffix: unpack(entry.suffix),
}));

export function readRecordedMap(pixels: Pixels) {
  const matches = mapMasks.filter(({ name }) => matchesLabel(pixels, REGIONS.map, name, 0, 0.92));
  const first = matches[0];
  if (!first || matches.some(({ boss, stage }) => boss !== first.boss || stage !== first.stage)) return undefined;
  const difficulties = new Set(matches.filter(({ suffix }) => matchesLabel(pixels, REGIONS.map, suffix, 0, 0.96))
    .map(({ difficulty }) => difficulty));
  return {
    boss: first.boss,
    stage: first.stage,
    difficulty: difficulties.size === 1 ? [...difficulties][0] : undefined,
  };
}
