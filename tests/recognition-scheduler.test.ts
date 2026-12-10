import { existsSync, readFileSync } from "node:fs";
import { PNG } from "pngjs";
import { expect, it, vi } from "vitest";
import { parseCatalog } from "../lib/catalog";
import { badgeFiles, recognizeScheduler, recognizeSchedulerPixels, type RGBA } from "../lib/recognition/scheduler";
import { catalogPortraitNames } from "../lib/recognition/scheduler-pixels";
import type { Difficulty } from "../lib/recognition/types";

const portraitFolder = "public/maple/boss-icons";
const index = readFileSync(`${portraitFolder}/index.csv`, "utf8").trim().split(/\r?\n/).slice(1)
  .map((line) => line.split(","));
const portraits = new Map(index.map(([, name, file]) => [name, png(`${portraitFolder}/${file}`)]));
const badges = new Map((Object.entries(badgeFiles) as [Difficulty, string][]).map(([level, file]) =>
  [level, png(`public/maple/difficulty-badges/${file}`)],
));
const refs = { portraits, badges };

function png(path: string): RGBA {
  const { width, height, data } = PNG.sync.read(readFileSync(path));
  return { width, height, data: new Uint8ClampedArray(data) };
}

function screen(width = 2560, height = 1440): RGBA {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

function composite(image: RGBA, ref: RGBA, x: number, y: number, width: number, height: number) {
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const source = 4 * (Math.floor(row * ref.height / height) * ref.width + Math.floor(col * ref.width / width));
      const target = 4 * ((y + row) * image.width + x + col);
      const alpha = ref.data[source + 3] / 255;
      for (let channel = 0; channel < 3; channel++) {
        image.data[target + channel] = ref.data[source + channel] * alpha + image.data[target + channel] * (1 - alpha);
      }
    }
  }
}

const expected = [
  ["스우", "익스트림"], ["루시드", "하드"], ["더스크", "카오스"], ["진 힐라", "하드"],
  ["듄켈", "하드"], ["선택받은 세렌", "하드"], ["감시자 칼로스", "노멀"], ["최초의 대적자", "노멀"],
  ["카링", "노멀"], ["찬란한 흉성", "노멀"], ["벨로나", "이지"], ["림보", "노멀"],
] as const;

const qhdFixture = "tests/private-fixtures/maple/Maple_261201_203620.png";
const movedQhdFixture = "tests/private-fixtures/maple/Maple_261129_184059.png";

it.skipIf(!existsSync(qhdFixture))("recognizes all 12 rows of the QHD screenshot", () => {
  expectPairs(png(qhdFixture), expected);
});

it.skipIf(!existsSync(movedQhdFixture))("recognizes the scheduler at a different position in a real QHD screenshot", () => {
  expectPairs(png(movedQhdFixture), expected);
});

function framedRows(
  left: number, top: number, height: number, rows: readonly (readonly [string, Difficulty] | null)[],
) {
  const image = screen();
  const size = (ratio: number) => Math.round(ratio * height);
  const portraitSize = size(0.802);
  const badgeWidth = size(1.958);
  const badgeHeight = size(0.542);
  rows.forEach((pair, index) => {
    const rowTop = top + Math.round(index * 1.27 * height);
    const y = Math.round(rowTop + (height - 1) / 2);
    for (let i = rowTop; i < rowTop + height; i++) {
      for (let x = left; x < left + Math.round(11.5 * height); x++) paint(image, x, i, [209, 212, 214]);
    }
    if (!pair) return;
    const portrait = left + Math.round(height * 0.87);
    const badge = left + Math.round(height * 2.64);
    composite(image, portraits.get(pair[0])!, portrait - Math.floor(portraitSize / 2), y - Math.floor(portraitSize / 2),
      portraitSize, portraitSize);
    composite(image, badges.get(pair[1])!, badge - Math.floor(badgeWidth / 2), y - Math.floor(badgeHeight / 2),
      badgeWidth, badgeHeight);
  });
  return image;
}

it.each([[320, 590, 42], [1160, 180, 68]])("finds synthetic rows at x=%i, y=%i, fill height=%i", (left, top, height) => {
  const pairs = [expected[0], expected[1], expected[2], expected[8], expected[10]];
  expectPairs(framedRows(left, top, height, pairs), pairs);
});

it("retains an unreadable framed row between readable rows", () => {
  const result = recognizeSchedulerPixels(framedRows(480, 300, 50, [expected[0], null, expected[2]]), refs);
  expect(result).toEqual({
    kind: "scheduler", status: "partial", coverage: "visible-only",
    bosses: [
      { row: 1, name: "스우", difficulty: "익스트림" },
      { row: 2, name: null, difficulty: null },
      { row: 3, name: "더스크", difficulty: "카오스" },
    ],
    issues: [
      { row: 2, field: "bossName", reason: "unreadable" },
      { row: 2, field: "difficulty", reason: "unreadable" },
    ],
  });
});

it("leaves unrelated portrait and badge patterns unresolved", () => {
  const left = 480;
  const top = 300;
  const height = 56;
  const image = framedRows(left, top, height, [expected[0], null, expected[2]]);
  const middleY = top + Math.round(1.27 * height) + Math.round((height - 1) / 2);
  const portrait = left + Math.round(height * 0.87);
  const badge = left + Math.round(height * 2.64);
  for (const [x, halfWidth, halfHeight] of [[portrait, 23, 23], [badge, 54, 15]]) {
    for (let y = middleY - halfHeight; y < middleY + halfHeight; y++) {
      for (let col = x - halfWidth; col < x + halfWidth; col++) {
        paint(image, col, y, (col + Math.floor(y / 5)) % 8 < 4 ? [255, 30, 220] : [20, 240, 10]);
      }
    }
  }
  const result = recognizeSchedulerPixels(image, refs);
  expect(result).toMatchObject({
    status: "partial",
    bosses: [
      { row: 1, name: "스우", difficulty: "익스트림" },
      { row: 2, name: null, difficulty: null },
      { row: 3, name: "더스크", difficulty: "카오스" },
    ],
  });
});

it("flags order contradictions in framed rows while preserving their recognized values", () => {
  const pairs = [expected[1], expected[0], expected[2]];
  expect(recognizeSchedulerPixels(framedRows(520, 410, 56, pairs), refs)).toEqual({
    kind: "scheduler", status: "partial", coverage: "visible-only",
    bosses: pairs.map(([name, difficulty], i) => ({ row: i + 1, name, difficulty })),
    issues: [
      { row: 1, field: "bossName", reason: "ambiguous" },
      { row: 2, field: "bossName", reason: "ambiguous" },
    ],
  });
});

function expectPairs(image: RGBA, pairs: readonly (readonly [string, Difficulty])[]) {
  expect(recognizeSchedulerPixels(image, refs)).toEqual({
    kind: "scheduler", status: "ok", coverage: "visible-only", issues: [],
    bosses: pairs.map(([name, difficulty], i) => ({ row: i + 1, name, difficulty })),
  });
}

it.each([[1920, 1080], [1280, 720]])("rejects unsupported %ix%i pixels", (width, height) => {
  expect(recognizeSchedulerPixels(screen(width, height), refs)).toEqual({
    kind: "scheduler", status: "error", reason: "unsupported-layout",
  });
});

it("does not find a panel in an all-black or blank row-colored frame", () => {
  for (const image of [screen(), framedRows(500, 360, 56, [null, null, null])]) {
    expect(recognizeSchedulerPixels(image, refs)).toEqual({
      kind: "scheduler", status: "error", reason: "panel-not-found",
    });
  }
});

function pngHead(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

it("returns invalid-image for a non-PNG file without decoding it", async () => {
  const decode = vi.fn();
  vi.stubGlobal("createImageBitmap", decode);
  try {
    const file = new File(["plain text"], "scheduler.png", { type: "image/png" });
    expect(await recognizeScheduler(file)).toEqual({ kind: "scheduler", status: "error", reason: "invalid-image" });
    expect(decode).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each([[1920, 1080], [1280, 720]])("rejects unsupported %ix%i PNGs before decoding", async (width, height) => {
  const decode = vi.fn();
  vi.stubGlobal("createImageBitmap", decode);
  try {
    const file = new File([pngHead(width, height) as BlobPart], "scheduler.png", { type: "image/png" });
    expect(await recognizeScheduler(file)).toEqual({ kind: "scheduler", status: "error", reason: "unsupported-layout" });
    expect(decode).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("decodes PNG-looking QHD files and handles decode failures", async () => {
  const decode = vi.fn().mockRejectedValue(new DOMException("Invalid image", "InvalidStateError"));
  vi.stubGlobal("createImageBitmap", decode);
  try {
    const file = new File([pngHead(2560, 1440) as BlobPart], "scheduler.png", { type: "image/png" });
    expect(await recognizeScheduler(file)).toEqual({ kind: "scheduler", status: "error", reason: "invalid-image" });
    expect(decode).toHaveBeenCalledTimes(1);
    expect(decode).toHaveBeenCalledWith(file);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps the browser catalog allowlist in sync with the index and full catalog", () => {
  const catalog = new Set(parseCatalog(readFileSync("data/boss-catalog.csv", "utf8")).map((entry) => entry.boss));
  expect(catalogPortraitNames).toEqual(new Set([...portraits.keys()].filter((name) => catalog.has(name))));
});

function paint(image: RGBA, x: number, y: number, color: readonly [number, number, number]) {
  image.data.set([...color, 255], 4 * (y * image.width + x));
}
