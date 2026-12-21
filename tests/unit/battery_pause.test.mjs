// While a watching phone's battery runs down, the confirming finder's extra checks wait until it clearly recovers.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import "./app_modules.mjs";

const lines = (globalThis.batteryLines = []);
// The module reads live bindings: globalThis.batteryNow and globalThis.watchingNow set them between calls.
const mocks = {
  "../core/device.js": `export let battery = null;
    Object.defineProperty(globalThis, "batteryNow", { set(value) { battery = value; } });`,
  "../core/log.js": "export const log = (line) => globalThis.batteryLines.push(line);",
  "../state/activity.js": `export let watching = true;
    Object.defineProperty(globalThis, "watchingNow", { set(value) { watching = value; } });`,
};
const url = new URL("../../app/js/watch/battery-pause.js", import.meta.url);
const source = readFileSync(url, "utf8").replace(/(from\s+")([^"]+)"/g, (_, prefix, path) => {
  assert.ok(mocks[path], "every import of the module is mocked: " + path);
  return prefix + "data:text/javascript," + encodeURIComponent(mocks[path]) + '"';
});
const pause = await import("data:text/javascript," + encodeURIComponent(source));

// Readings one minute apart, as [percent, charging]; the trend after each.
function follow(readings, start = null) {
  let state = start,
    now = 0;
  return readings.map(([percent, charging]) => {
    now += 60e3;
    state = pause.nextBatteryTrend(state, { percent, charging, now });
    return state.paused;
  });
}

test("a level that falls two points while charging pauses the checks", () => {
  assert.deepEqual(
    follow([
      [77, true],
      [76, true],
      [76, true],
      [75, true],
    ]),
    [false, false, false, true],
  );
});

test("a one-point waver on a charger, or a level that holds, never pauses", () => {
  assert.deepEqual(
    follow([
      [98, true],
      [97, true],
      [98, true],
      [97, true],
      [97, true],
      [98, true],
    ]),
    [false, false, false, false, false, false],
  );
});

test("the fall counts from the highest level since the checks ran, so a slow drain is caught", () => {
  assert.deepEqual(
    follow([
      [60, true],
      [62, true],
      [61, true],
      [60, true],
    ]),
    [false, false, false, true],
  );
});

test("off the charger the checks wait at once", () => {
  assert.deepEqual(follow([[90, false]]), [true]);
  assert.deepEqual(
    follow([
      [90, true],
      [90, false],
    ]),
    [false, true],
  );
});

test("they resume only charging and three points over the lowest level since they stopped", () => {
  assert.deepEqual(
    follow([
      [43, true],
      [41, true],
      [40, true],
      [41, true],
      [42, true],
      [43, false],
      [43, true],
    ]),
    [false, true, true, true, true, true, false],
    "a rise of two points, or a rise off the charger, is not a recovery",
  );
  assert.deepEqual(
    follow([
      [43, true],
      [41, true],
      [40, true],
      [43, true],
      [42, true],
      [41, true],
    ]),
    [false, true, true, false, false, true],
    "after resuming, a new fall of two points pauses again",
  );
  assert.deepEqual(
    follow([
      [30, false],
      [29, false],
      [30, true],
      [31, true],
      [32, true],
    ]),
    [true, true, true, true, false],
    "plugged in at 29 %, they resume at 32 %",
  );
});

test("a trend not looked at for ten minutes starts again from the current level", () => {
  const paused = { paused: true, high: 50, low: 40, at: 0 };
  const now = pause.BATTERY_TREND_STALE_MS + 1;
  assert.equal(pause.nextBatteryTrend(paused, { percent: 41, charging: true, now }).paused, false);
  assert.equal(pause.nextBatteryTrend(paused, { percent: 41, charging: true, now: now - 1 }).paused, true);
});

test("the gate logs one line when the checks pause and one when they resume", (t) => {
  let clock = 1800000000000;
  t.mock.method(Date, "now", () => clock);
  const reading = (percent, charging) => {
    clock += 60e3;
    globalThis.batteryNow = { level: percent / 100, charging };
    return pause.checksPausedForBattery();
  };
  globalThis.watchingNow = true;
  lines.length = 0;
  assert.deepEqual(
    [reading(43, true), reading(42, true), reading(41, true), reading(41, true), reading(43, true), reading(44, true)],
    [false, false, true, true, true, false],
  );
  assert.deepEqual(lines, [
    "photo re-check and near-miss check paused: battery falling (41%, charging)",
    "photo re-check and near-miss check resumed (44%, charging)",
  ]);
});

test("a phone that is not watching, or that gives no battery reading, never waits", (t) => {
  let clock = 1900000000000;
  t.mock.method(Date, "now", () => clock);
  lines.length = 0;
  globalThis.watchingNow = false;
  globalThis.batteryNow = { level: 0.2, charging: false };
  assert.equal(pause.checksPausedForBattery(), false);
  globalThis.watchingNow = true;
  globalThis.batteryNow = null;
  assert.equal(pause.checksPausedForBattery(), false);
  assert.deepEqual(lines, []);
  clock += pause.BATTERY_TREND_STALE_MS + 1;
  globalThis.batteryNow = { level: 0.2, charging: false };
  assert.equal(pause.checksPausedForBattery(), true, "watching on battery");
  assert.deepEqual(lines, ["photo re-check and near-miss check paused: battery falling (20%, not charging)"]);
});
