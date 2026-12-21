// A phone with no battery reading that works too hard pauses the idle photo re-check for half an hour.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import "./app_modules.mjs";

const lines = (globalThis.heatLines = []);
// The module reads live bindings: globalThis.heatPhone sets them between calls.
const mocks = {
  "../core/device.js": `export let battery = null, IS_MOBILE = true;
    Object.defineProperty(globalThis, "heatPhone", { set(phone) { ({ battery, isPhone: IS_MOBILE } = phone); } });`,
  "../core/log.js": "export const log = (line) => globalThis.heatLines.push(line);",
  "../state/activity.js": "export const watching = true;",
};
const url = new URL("../../app/js/watch/heat-guard.js", import.meta.url);
const source = readFileSync(url, "utf8").replace(/(from\s+")([^"]+)"/g, (_, prefix, path) => {
  assert.ok(mocks[path], "every import of the module is mocked: " + path);
  return prefix + "data:text/javascript," + encodeURIComponent(mocks[path]) + '"';
});
let copies = 0;
const freshGuard = () => import("data:text/javascript," + encodeURIComponent(source + "\n// copy " + ++copies));
const MINUTE = 60e3;

test("looks at more than twice their usual time pause the re-check for half an hour, then it resumes", async () => {
  globalThis.heatPhone = { battery: null, isPhone: true };
  const guard = await freshGuard();
  lines.length = 0;
  let now = 1800000000000;
  for (const ms of [150, 160, 140, 155, 145, 300]) guard.noteWatchLookMs(ms, (now += MINUTE));
  assert.equal(guard.recheckPausedForHeat(now), false, "300 ms is twice 150 ms, not more");
  guard.noteWatchLookMs(900, (now += 10e3));
  assert.equal(guard.recheckPausedForHeat(now), false, "one reading a minute");
  guard.noteWatchLookMs(320, (now += MINUTE));
  assert.equal(guard.recheckPausedForHeat(now), true);
  assert.deepEqual(lines, ["photo re-check paused: phone working hard (looks 320 ms, usually 155 ms) · 30 min"]);
  assert.equal(guard.recheckPausedForHeat(now + guard.STRAIN_PAUSE_MS - 1), true);
  assert.equal(guard.recheckPausedForHeat(now + guard.STRAIN_PAUSE_MS), false);
  assert.equal(lines.at(-1), "photo re-check resumed: the phone rested");
  assert.equal(lines.length, 2, "one line each way");
});

test("the first minutes give the usual time and never pause", async () => {
  globalThis.heatPhone = { battery: null, isPhone: true };
  const guard = await freshGuard();
  let now = 1800000000000;
  for (const ms of [100, 900, 120, 110]) guard.noteWatchLookMs(ms, (now += MINUTE));
  assert.equal(guard.recheckPausedForHeat(now), false);
});

test("a confirming finder look of 4 s or more pauses it", async () => {
  globalThis.heatPhone = { battery: null, isPhone: true };
  const guard = await freshGuard();
  lines.length = 0;
  guard.noteConfirmationLookMs(3999, 1000);
  assert.equal(guard.recheckPausedForHeat(1000), false);
  guard.noteConfirmationLookMs(4507, 2000);
  assert.equal(guard.recheckPausedForHeat(2000), true);
  guard.noteConfirmationLookMs(6000, 3000);
  assert.deepEqual(lines, ["photo re-check paused: phone working hard (confirming finder 4507 ms/look) · 30 min"]);
});

test("a phone with a battery reading, or a computer, is left to the battery pause", async () => {
  globalThis.heatPhone = { battery: { level: 0.5, charging: true }, isPhone: true };
  const withBattery = await freshGuard();
  withBattery.noteConfirmationLookMs(9000, 1000);
  assert.equal(withBattery.recheckPausedForHeat(1000), false);
  globalThis.heatPhone = { battery: null, isPhone: false };
  const computer = await freshGuard();
  computer.noteConfirmationLookMs(9000, 1000);
  assert.equal(computer.recheckPausedForHeat(1000), false);
});
