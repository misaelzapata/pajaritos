// Geometric still spots survive changing light and yield only to current bird evidence.
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

installBrowserFixture();
const spots = await import("../../app/js/detection/still-spots.js");
const { addStillSpot, checkStillSpots, inStillSpot, resetStillSpots } = spots;
const { initMotionChangeTimes, initMotionCellBuffers, measureMotion, resetMotionBackground } =
  await import("../../app/js/motion/motion.js");
const crumb = { className: "bird", score: 0.45, x: 1000, y: 600, w: 24, h: 18 };
let now, bright;
function flicker() {
  const pixels = new Uint8ClampedArray(64 * 48 * 4);
  pixels.fill(bright ? 255 : 0);
  bright = !bright;
  measureMotion(pixels);
}
function look(box, elapsed = 1000) {
  now += elapsed;
  flicker();
  checkStillSpots(box ? [box] : []);
}
beforeEach(() => {
  now = 100000;
  bright = false;
  mock.method(Date, "now", () => now);
  resetStillSpots();
  initMotionChangeTimes();
  initMotionCellBuffers();
  resetMotionBackground();
  flicker();
});
afterEach(() => mock.restoreAll());

test("a weak geometric spot stays ignored for minutes of changing light and slow shadow drift", () => {
  addStillSpot(crumb, now, { geometric: true });
  for (let index = 1; index <= 120; index++) {
    const box = { ...crumb, x: crumb.x + index * 0.1, y: crumb.y - index * 0.2 };
    look(box);
    assert.equal(inStillSpot(box), true, `ignored after ${index} seconds`);
  }
  assert.equal(spots.stillSpots.length, 1);
});

test("pixel changes and missed detections alone never rearm a geometric spot", () => {
  addStillSpot(crumb, now, { geometric: true });
  look(null);
  look(null, 60000);
  assert.equal(inStillSpot(crumb), true);
});

test("a strong perched bird is eligible immediately even without moving its box", () => {
  addStillSpot(crumb, now, { geometric: true });
  const bird = { ...crumb, score: 0.8 };
  look(bird);
  assert.equal(inStillSpot(bird), false);
  assert.equal(spots.stillSpots.length, 0);
});

test("one translated weak outlier cannot rearm but two independent moved bird looks can", () => {
  addStillSpot(crumb, now, { geometric: true });
  const moved = { ...crumb, x: crumb.x + 8 };
  look(moved);
  assert.equal(inStillSpot(moved), true);
  look(crumb);
  assert.equal(inStillSpot(crumb), true);
  look(moved);
  look(moved, 0);
  assert.equal(inStillSpot(moved), true, "retries of the same frame are not independent movement");
  look(moved);
  assert.equal(inStillSpot(moved), false);
});

test("sustained posture changes rearm a weak real bird while size jitter stays ignored", () => {
  addStillSpot(crumb, now, { geometric: true });
  look({ ...crumb, w: 25, h: 19 });
  assert.equal(inStillSpot(crumb), true);
  const pecking = { ...crumb, w: 36, h: 26 };
  look(pecking);
  look(pecking);
  assert.equal(inStillSpot(pecking), false);
});

test("historical cover checks remain pure and cannot release a current geometric spot", () => {
  addStillSpot(crumb, now, { geometric: true });
  inStillSpot({ ...crumb, score: 0.99 });
  inStillSpot({ ...crumb, x: crumb.x + 15 });
  assert.equal(inStillSpot(crumb), true);
  assert.equal(spots.stillSpots.length, 1);
});

test("a weak moving bird can rearm beside the original crumb which is still detected", () => {
  addStillSpot(crumb, now, { geometric: true });
  const bird = { ...crumb, x: crumb.x + 8, score: 0.6 };
  for (let index = 0; index < 2; index++) {
    now += 1000;
    flicker();
    checkStillSpots([crumb, bird]);
  }
  assert.equal(inStillSpot(bird), false);
});

test("outliers separated by a long missing interval cannot count as sustained movement", () => {
  addStillSpot(crumb, now, { geometric: true });
  const moved = { ...crumb, x: crumb.x + 8 };
  look(moved);
  look(null, 60000);
  look(moved);
  assert.equal(inStillSpot(moved), true);
  look(moved);
  assert.equal(inStillSpot(moved), false);
});

test("ordinary quiet-picture spots retain their existing pixel-motion rearm behavior", () => {
  addStillSpot(crumb, now);
  look(crumb);
  assert.equal(inStillSpot(crumb), false);
});
