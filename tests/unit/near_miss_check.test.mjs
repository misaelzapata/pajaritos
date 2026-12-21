// The beta near-miss check: which COCO-SSD boxes get a look by the tuned finder, and what that look decides.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const { document } = installBrowserFixture();
document.createElement = () => ({ getContext: () => ({ drawImage() {} }) });
const near = (globalThis.nearMiss = {
  on: true,
  recording: false,
  batteryPaused: false,
  inZone: true,
  tuned: null,
  loads: 0,
  looks: 0,
  retired: 0,
  tuning: {},
});
const mocks = {
  "../core/timing.js": `export const withTimeout = (promise) => promise;`,
  "../camera/frame.js": `export const frameWidth = () => 1920, frameHeight = () => 1080,
    squareAround = (box) => ({ x: box.x, y: box.y, w: box.w, h: box.h });`,
  "../camera/look-frames.js": "export const frameOf = () => ({});",
  "../camera/zone.js": "export const inZone = () => globalThis.nearMiss.inZone;",
  "../state/activity.js": "export const recording = false;",
  "./battery-pause.js": "export const checksPausedForBattery = () => globalThis.nearMiss.batteryPaused;",
  "../state/settings.js": `export const isNearMissCheckOn = () => globalThis.nearMiss.on, minScore = () => 0.5;`,
  "../state/tuning.js": `export const tunedFraction = (key) => globalThis.nearMiss.tuning[key] ?? null,
    tunedMs = (key) => globalThis.nearMiss.tuning[key] ?? null;`,
  "../finder/finder.js": `export const CONFIRMATION_BIRD_SCORE = 0.4, IS_TWO_STEP_ENABLED = true;
    export const currentConfirmationFinder = () => globalThis.nearMiss.tuned;
    export const loadConfirmationFinder = () => { globalThis.nearMiss.loads++; return new Promise(() => {}); };
    export const noteConfirmationLook = () => {};
    export const retireConfirmationFinder = () => { globalThis.nearMiss.retired++; };
    export function rescaleBirdScore(score, birdThresholdScore) {
      return score >= birdThresholdScore
        ? 0.5 + (0.5 * (score - birdThresholdScore)) / (1 - birdThresholdScore)
        : (0.5 * score) / birdThresholdScore;
    }`,
};
const url = new URL("../../app/js/watch/near-miss-check.js", import.meta.url);
const source = readFileSync(url, "utf8").replace(/(from\s+")([^"]+)"/g, (_, prefix, path) => {
  assert.ok(mocks[path], "every import of the module is mocked: " + path);
  return prefix + "data:text/javascript," + encodeURIComponent(mocks[path]) + '"';
});
const check = await import("data:text/javascript," + encodeURIComponent(source));

// A tuned finder (the catalog's 0.85 bird threshold) that answers with one box of this raw score and class.
function tunedFinder(rawScore, className = "bird") {
  return {
    inputSize: 480,
    birdThreshold: 0.85,
    async detect() {
      near.looks++;
      return [{ class: className, score: rawScore, bbox: [10, 10, 50, 50] }];
    },
  };
}
const box = (score) => ({ score, x: 800, y: 600, w: 280, h: 280 });
// Each call runs well after the previous one, so the rate limit only matters where a test says so.
let clock = 1800000000000;
function at(t, ms) {
  clock += ms;
  t.mock.method(Date, "now", () => clock);
}
const due = {
  on: true,
  twoStep: true,
  watcherId: "basic",
  isRecording: false,
  score: 0.29,
  threshold: 0.5,
  isInZone: true,
  now: 10000,
  lastAt: 0,
  ready: true,
};

test("off, the setting's default, skips every box and never loads the tuned finder", async (t) => {
  assert.equal(check.nearMissSkip({ ...due, on: false }), "off");
  assert.equal(check.nearMissSkip({ ...due, twoStep: false }), "off");
  Object.assign(near, { on: false, tuned: null, loads: 0, looks: 0 });
  at(t, 60000);
  assert.equal(await check.checkNearMiss(box(0.29), "basic"), null);
  near.tuned = tunedFinder(0.95);
  at(t, 60000);
  assert.equal(await check.checkNearMiss(box(0.29), "basic"), null);
  assert.deepEqual([near.loads, near.looks], [0, 0]);
  near.on = true;
});

test("only COCO-SSD boxes from 10 % up to the recording threshold are checked", () => {
  assert.equal(check.nearMissSkip(due), "");
  assert.equal(check.nearMissSkip({ ...due, watcherId: undefined }), "", "the built-in finder may carry no id");
  assert.equal(check.nearMissSkip({ ...due, score: 0.1 }), "");
  assert.equal(check.nearMissSkip({ ...due, score: 0.09 }), "out of range");
  assert.equal(check.nearMissSkip({ ...due, score: 0.49 }), "");
  assert.equal(check.nearMissSkip({ ...due, score: 0.5 }), "out of range", "COCO-SSD records it by itself");
  assert.equal(check.nearMissSkip({ ...due, score: 0.3, threshold: 0.3 }), "out of range", "the bar is a setting");
  assert.equal(check.nearMissSkip({ ...due, watcherId: "tuned" }), "not COCO-SSD");
  assert.equal(check.nearMissSkip({ ...due, watcherId: "lightweight" }), "not COCO-SSD");
});

test("a box outside the zone is not checked", () => {
  assert.equal(check.nearMissSkip({ ...due, isInZone: false }), "outside the zone");
});

test("nothing is checked while a visit records", () => {
  assert.equal(check.nearMissSkip({ ...due, isRecording: true }), "recording");
});

test("while the battery runs down, no box gets a look and the tuned finder is not loaded", async (t) => {
  assert.equal(check.nearMissSkip({ ...due, batteryPaused: true }), "battery falling");
  assert.equal(check.nearMissSkip({ ...due, batteryPaused: true, ready: false }), "battery falling");
  Object.assign(near, { batteryPaused: true, tuned: null, loads: 0, looks: 0 });
  at(t, 60000);
  assert.equal(await check.checkNearMiss(box(0.29), "basic"), null);
  near.tuned = tunedFinder(0.95);
  at(t, 60000);
  assert.equal(await check.checkNearMiss(box(0.29), "basic"), null);
  assert.deepEqual([near.loads, near.looks], [0, 0]);
  near.batteryPaused = false;
  at(t, 60000);
  assert.equal((await check.checkNearMiss(box(0.29), "basic")).confirmed, true, "it looks again once resumed");
  assert.equal(near.looks, 1);
});

test("at most one check every 3 s", async (t) => {
  assert.equal(check.nearMissSkip({ ...due, now: 2999, lastAt: 0 }), "too soon");
  assert.equal(check.nearMissSkip({ ...due, now: 3000, lastAt: 0 }), "");
  Object.assign(near, { tuned: tunedFinder(0.3), looks: 0 });
  at(t, 60000);
  assert.ok(await check.checkNearMiss(box(0.29), "basic"));
  at(t, check.NEAR_MISS_INTERVAL_MS - 1);
  assert.equal(await check.checkNearMiss(box(0.29), "basic"), null);
  at(t, 1);
  assert.ok(await check.checkNearMiss(box(0.29), "basic"));
  assert.equal(near.looks, 2);
});

test("a debug tuning moves the floor, the interval and the tuned finder's bar", async (t) => {
  assert.deepEqual([check.nearMissFloor(), check.nearMissIntervalMs(), check.nearMissBar()], [0.1, 3000, 0.4]);
  assert.equal(check.nearMissSkip({ ...due, score: 0.12, floor: 0.15 }), "out of range");
  assert.equal(check.nearMissSkip({ ...due, now: 1500, lastAt: 0, intervalMs: 1000 }), "");
  near.tuning = { nearMissFloorPercent: 0.15, nearMissEverySeconds: 1000, tunedBarPercent: 0.3 };
  assert.deepEqual([check.nearMissFloor(), check.nearMissIntervalMs(), check.nearMissBar()], [0.15, 1000, 0.3]);
  // Raw 0.6 at the 0.85 threshold is 35 % on the app's scale: under the app's 40 % bar, over the tuned 30 %.
  near.tuned = tunedFinder(0.6);
  at(t, 60000);
  assert.equal((await check.checkNearMiss(box(0.29), "basic")).confirmed, true);
  at(t, 60000);
  assert.equal(await check.checkNearMiss(box(0.12), "basic"), null, "under the tuned floor");
  near.tuning = {};
  at(t, 60000);
  assert.equal((await check.checkNearMiss(box(0.29), "basic")).confirmed, false);
});

test("while the tuned finder is not loaded, its load starts and the box goes without a look", async (t) => {
  assert.equal(check.nearMissSkip({ ...due, ready: false }), "not ready");
  Object.assign(near, { tuned: null, loads: 0, looks: 0 });
  at(t, 60000);
  // The load never resolves here: the check must still answer at once.
  const verdict = await check.checkNearMiss(box(0.24), "basic");
  assert.deepEqual(verdict, { cocoScore: 0.24, tunedScore: null, confirmed: false, failure: "not loaded yet" });
  assert.equal(near.loads, 1);
  assert.equal(check.nearMissLine(verdict, "STARTS recording"), "near miss 24 % → tuned finder not loaded yet · no");
});

test("a bird at the tuned finder's confirmation bar starts the visit; below it, or a person, does not", async (t) => {
  near.on = true;
  // Raw 0.95 at the 0.85 threshold is 83 % on the app's scale; raw 0.68 is exactly the 40 % bar.
  for (const [raw, className, confirmed, line] of [
    [0.95, "bird", true, "near miss 29 % → tuned finder 83 % · STARTS recording"],
    [0.68, "bird", true, "near miss 29 % → tuned finder 40 % · STARTS recording"],
    [0.67, "bird", false, "near miss 29 % → tuned finder 39 % · no"],
    [0.204, "bird", false, "near miss 29 % → tuned finder 12 % · no"],
    [0.99, "person", false, "near miss 29 % → tuned finder 0 % · no"],
  ]) {
    near.tuned = tunedFinder(raw, className);
    at(t, 60000);
    const verdict = await check.checkNearMiss(box(0.29), "basic");
    assert.equal(verdict.confirmed, confirmed, `${className} ${raw}`);
    assert.equal(check.nearMissLine(verdict, "STARTS recording"), line);
  }
});

test("a failing tuned finder is retired; a slow one, or a frame that cannot be drawn, is not", async (t) => {
  near.retired = 0;
  near.tuned = { inputSize: 480, detect: async () => Promise.reject(new Error("worker stopped")) };
  at(t, 60000);
  const failed = await check.checkNearMiss(box(0.3), "basic");
  assert.equal(failed.confirmed, false);
  assert.equal(check.nearMissLine(failed, "STARTS recording"), "near miss 30 % → tuned finder failed · no");
  const late = Object.assign(new Error("late"), { code: "timeout" });
  near.tuned = { inputSize: 480, detect: async () => Promise.reject(late) };
  at(t, 60000);
  const slow = await check.checkNearMiss(box(0.3), "basic");
  assert.match(check.nearMissLine(slow, ""), /tuned finder no answer in 5 s · no$/);
  assert.equal(near.retired, 1);
  // A picture that cannot be drawn says nothing about the finder.
  const createElement = document.createElement;
  document.createElement = () => ({ getContext: () => ({ drawImage: () => { throw new Error("no frame"); } }) });
  near.tuned = tunedFinder(0.95);
  at(t, 60000);
  assert.equal((await check.checkNearMiss(box(0.3), "basic")).failure, "failed");
  document.createElement = createElement;
  assert.equal(near.retired, 1);
});
