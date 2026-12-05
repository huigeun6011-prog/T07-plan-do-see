import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { BossTimer, isCombatMap, isRewardMap, readTimer, REGIONS } from "./boss-timer.ts";

function observe(tracker, seconds, remaining, reward = false, combatMap = false) {
  tracker.observe({ time: seconds * 1000, remaining, reward, combatMap });
}

function started() {
  const tracker = new BossTimer();
  observe(tracker, 5, 1195);
  assert.equal(tracker.phase, "waiting");
  observe(tracker, 6, 1194);
  assert.equal(tracker.phase, "combat");
  return tracker;
}

test("skips lobby, outro, and isolated near-opening readings", () => {
  const tracker = new BossTimer();
  observe(tracker, 0, 599);
  observe(tracker, 1, 1195);
  observe(tracker, 2, 298, true);
  assert.equal(tracker.phase, "waiting");
  assert.equal(tracker.result, null);
});

test("backdates a late opening from a verified and ticking combat map, with the lobby omitted", () => {
  const tracker = new BossTimer();
  observe(tracker, 40, 1160, false, true);
  observe(tracker, 41, 1160, false, true);
  assert.equal(tracker.phase, "waiting");
  observe(tracker, 42, 1158, false, true);
  assert.equal(tracker.phase, "combat");
  observe(tracker, 100, null);
  observe(tracker, 109, 1091);
  assert.equal(tracker.phase, "combat");
  observe(tracker, 125, 291, true);
  observe(tracker, 126, 290, true);
  assert.deepEqual(tracker.result, { seconds: 116, source: "reward" });
});

test("late starts reject unknown and lobby maps, frozen clocks, and 5:00 or less", () => {
  const tracker = new BossTimer();
  observe(tracker, 1, 599);
  observe(tracker, 2, 598);
  observe(tracker, 3, 597, false, true);
  observe(tracker, 4, null);
  observe(tracker, 5, 595);
  observe(tracker, 6, 594, false, true);
  observe(tracker, 7, 594, false, true);
  observe(tracker, 8, 580, false, true);
  assert.equal(tracker.phase, "waiting");
  observe(tracker, 9, 300, false, true);
  observe(tracker, 10, 299, false, true);
  observe(tracker, 11, 298, true);
  observe(tracker, 12, 297, true);
  assert.equal(tracker.phase, "waiting");
  assert.equal(tracker.result, null);
});

test("a verified first reading above 5:00 can be confirmed as the clock crosses 5:00", () => {
  const tracker = new BossTimer();
  observe(tracker, 899, 301, false, true);
  observe(tracker, 900, 300, false, true);
  assert.equal(tracker.phase, "combat");
  observe(tracker, 911, 289, true);
  observe(tracker, 912, 288, true);
  assert.deepEqual(tracker.result, { seconds: 900, source: "reward" });
});

test("keeps running through missing frames and normal 5:00 crossing", () => {
  const tracker = started();
  observe(tracker, 300, null);
  assert.equal(tracker.phase, "unreadable");
  observe(tracker, 308, 892);
  assert.equal(tracker.phase, "combat");
  observe(tracker, 900, 300);
  observe(tracker, 901, 299);
  assert.equal(tracker.phase, "combat");
  assert.equal(tracker.result, null);
});

test("waits for the reward room after a reset and keeps its latest result visible", () => {
  const tracker = started();
  observe(tracker, 31, 299);
  assert.equal(tracker.phase, "provisional");
  assert.equal(tracker.result, null);
  observe(tracker, 39, 291, true);
  assert.equal(tracker.phase, "reward");
  observe(tracker, 40, 290, true);
  assert.deepEqual(tracker.result, { seconds: 30, source: "reset" });
  observe(tracker, 42, 288, true);
  assert.equal(tracker.phase, "finished");
  observe(tracker, 100, 1198);
  observe(tracker, 101, 1197);
  assert.equal(tracker.phase, "combat");
  assert.equal(tracker.result, null);
});

test("backdates the reward countdown even when the reset matches the combat clock", () => {
  const tracker = started();
  observe(tracker, 899, 301);
  observe(tracker, 900, 300);
  observe(tracker, 906, null);
  observe(tracker, 912, 288, true);
  observe(tracker, 913, 287, true);
  assert.equal(tracker.phase, "finished");
  assert.deepEqual(tracker.result, { seconds: 900, source: "reward" });
});

test("ignores an unconfirmed jump when the combat clock returns", () => {
  const tracker = started();
  observe(tracker, 7, 299);
  observe(tracker, 8, 1192);
  assert.equal(tracker.phase, "combat");
  assert.equal(tracker.result, null);
});

const fixtureDirectory = process.env.MAPLE_TIMER_FIXTURES;
test("recognizes supplied timers and distinguishes selected combat maps from lobbies and rewards", {
  skip: fixtureDirectory ? false : "Set MAPLE_TIMER_FIXTURES to replay the private JPGs.",
}, () => {
  const directory = resolve(fixtureDirectory);
  const script = fileURLToPath(new URL("./calibrate.py", import.meta.url));
  const extract = (...args) => JSON.parse(execFileSync("python", [script, directory, ...args], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  }));
  const calibration = extract();
  const fixtures = extract("--fixtures");
  const expected = [
    1194, 944, 622, 235, 284, 597, 298, 719, 867, 1191, 1051,
    492, 35, 298, 287, 597, 295, 227, 290, 1193, 596,
  ];
  const rewards = { 4: "limbo", 14: "karing", 18: "hyungseong" };
  const combatMaps = {
    limbo: [0, 1, 2, 3, 6],
    karing: [7, 8, 9, 10, 11, 12, 13],
    hyungseong: [16, 17, 19],
  };

  assert.equal(fixtures.length, expected.length);
  for (const [index, fixture] of fixtures.entries()) {
    assert.equal(readTimer(Buffer.from(fixture.timer, "base64"), calibration), expected[index], fixture.name);
    for (const boss of ["limbo", "karing", "hyungseong"]) {
      const map = Buffer.from(fixture.map, "base64");
      assert.equal(isRewardMap(map, calibration, boss), rewards[index] === boss, fixture.name);
      assert.equal(isCombatMap(map, calibration, boss), combatMaps[boss].includes(index), fixture.name);
    }
  }

  const black = ({ width, height }) => new Uint8Array(width * height * 4);
  assert.equal(readTimer(black(REGIONS.timer), calibration), null);
  assert.equal(isRewardMap(black(REGIONS.map), calibration, "limbo"), false);
  assert.equal(isCombatMap(black(REGIONS.map), calibration, "limbo"), false);
});
