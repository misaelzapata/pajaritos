// The never-moved rule judged on the real 64x48 motion grid: a still twig in front of swaying plants is discarded six
// seconds after it starts a visit and its spot stays ignored, while a bird that shifts, changes its box or moves in
// place keeps recording. The looks replay a logged iPhone visit (1920x1080, one look a second); the plants keep the
// whole-picture motion between 0.4 % and 1.3 %, above the 0.15 % the rule used to require of the whole picture.
//
//   node --test tests/unit/*.test.mjs
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

installBrowserFixture();
const { NEVER_MOVED_AFTER_MS, hasVisitNeverMoved, resetNeverMoved } =
  await import("../../app/js/detection/never-moved.js");
const { addStillSpot, checkStillSpots, inStillSpot, resetStillSpots } =
  await import("../../app/js/detection/still-spots.js");
const { changedShareIn, initMotionCellBuffers, initMotionChangeTimes, measureMotion, resetMotionBackground } =
  await import("../../app/js/motion/motion.js");

const TICK_MS = 250;
const START_AT = 1_000_000;
// Looks of the logged visit: seconds after the look that started it, score and box in frame pixels.
const TWIG_LOOKS = [
  [0, 0.58, 579, 400, 127, 125],
  [1, 0.62, 581, 399, 128, 122],
  [2, 0.6, 582, 399, 122, 121],
  [3, 0.5, 582, 400, 128, 120],
  [4, 0.61, 582, 399, 121, 124],
  [5, 0.51, 582, 400, 128, 122],
  [6, 0.57, 582, 399, 124, 125],
  [7, 0.46, 581, 399, 126, 123],
  [9, 0.84, 579, 399, 125, 122],
  [10, 0.21, 585, 396, 126, 124],
  [13, 0.75, 581, 400, 122, 123],
];
const lookOf = ([seconds, score, x, y, w, h]) => ({ at: START_AT + seconds * 1000, box: { score, x, y, w, h } });

// A grey yard whose hedge, in the top right corner far from the box, sways: 13 to 41 cells flip every tick.
// leafCells are grid cells near the box (as [column, row]) that flicker once a second, like leaves seen through twigs;
// birdCells(at) are the cells a bird changes at that moment.
let now, tickIndex;
function frameAt(at, { leafCells = [], birdCells = () => [] } = {}) {
  const pixels = new Uint8ClampedArray(64 * 48 * 4).fill(100);
  const paint = (column, row, value) => pixels.fill(value, (row * 64 + column) * 4, (row * 64 + column) * 4 + 3);
  const swaying = 13 + ((tickIndex * 7) % 29);
  for (let cell = 0; cell < swaying; cell++) paint(44 + (cell % 20), cell % 12, tickIndex % 2 ? 160 : 40);
  if (tickIndex % 4 === 0) for (const [column, row] of leafCells) paint(column, row, 170);
  for (const [column, row] of birdCells(at)) paint(column, row, 200);
  return pixels;
}
// Run the motion grid every tick up to each look and feed the look to the rule as the watch loop does: the motion
// around the box since the previous look. Returns each look's verdict and whole-picture motion.
function replay(looks, scene = {}, visitKey = "visit") {
  const verdicts = [];
  let previousLookAt = 0;
  for (const look of looks) {
    let ratio = 0;
    while (now < look.at) {
      now += TICK_MS;
      tickIndex++;
      ratio = measureMotion(frameAt(now, scene)).ratio;
    }
    const neverMoved = hasVisitNeverMoved(
      visitKey,
      look.box,
      (region) => changedShareIn(region, previousLookAt),
      look.at,
    );
    previousLookAt = look.at;
    verdicts.push({ seconds: (look.at - START_AT) / 1000, neverMoved, ratio });
  }
  return verdicts;
}
const firedAt = (verdicts) => verdicts.filter((verdict) => verdict.neverMoved).map((verdict) => verdict.seconds);
// Columns 19 to 23 and rows 17 to 23 hold the logged box, 18 to 24 and 16 to 24 the box with its margin (63 cells):
// two cells inside the box flicker.
const leavesThroughTwigs = {
  leafCells: [
    [20, 18],
    [22, 22],
  ],
};

beforeEach(() => {
  now = START_AT - 4000;
  tickIndex = 0;
  mock.method(Date, "now", () => now);
  resetNeverMoved();
  resetStillSpots();
  initMotionChangeTimes();
  initMotionCellBuffers();
  resetMotionBackground();
  measureMotion(frameAt(now));
});
afterEach(() => mock.restoreAll());

test("the logged still twig is discarded six seconds after it started the visit despite the swaying hedge", () => {
  const verdicts = replay(TWIG_LOOKS.map(lookOf), leavesThroughTwigs);
  assert.ok(
    verdicts.slice(1).every((verdict) => verdict.ratio > 0.004 && verdict.ratio < 0.014),
    "the whole picture is never quiet",
  );
  assert.deepEqual(firedAt(verdicts), [NEVER_MOVED_AFTER_MS / 1000]);
});

test("the twig's spot stays ignored while plants keep moving, and a bird landing there frees it", () => {
  const verdicts = replay(TWIG_LOOKS.slice(0, 7).map(lookOf), leavesThroughTwigs);
  assert.equal(verdicts.at(-1).neverMoved, true);
  const twig = { className: "bird", ...lookOf(TWIG_LOOKS[6]).box };
  addStillSpot(twig, now);
  for (let second = 1; second <= 120; second++) {
    for (let tick = 0; tick < 1000 / TICK_MS; tick++) {
      now += TICK_MS;
      tickIndex++;
      measureMotion(frameAt(now, leavesThroughTwigs));
    }
    checkStillSpots([twig]);
    assert.equal(inStillSpot(twig), true, `still ignored after ${second} s`);
  }
  const landing = { birdCells: () => [19, 20, 21].flatMap((column) => [18, 19, 20].map((row) => [column, row])) };
  now += TICK_MS;
  tickIndex++;
  measureMotion(frameAt(now, landing));
  checkStillSpots([twig]);
  assert.equal(inStillSpot(twig), false, "nine of the spot's cells changing is a bird");
});

test("a bird that hops to the side within six seconds keeps recording", () => {
  const looks = TWIG_LOOKS.slice(0, 8).map(lookOf);
  for (const look of looks.slice(3)) look.box = { ...look.box, x: look.box.x + 40 };
  assert.deepEqual(firedAt(replay(looks)), []);
});

test("a bird that changes its posture within six seconds keeps recording", () => {
  const looks = TWIG_LOOKS.slice(0, 8).map(lookOf);
  for (const look of looks.slice(4)) look.box = { ...look.box, h: look.box.h * 1.4 };
  assert.deepEqual(firedAt(replay(looks)), []);
});

test("a bird that moves in place once within six seconds keeps recording", () => {
  const movedAt = START_AT + 3500;
  const headAndShoulders = [20, 21, 22].flatMap((column) => [18, 19, 20].map((row) => [column, row]));
  const pecking = { birdCells: (at) => (at === movedAt ? headAndShoulders : []) };
  const verdicts = replay(TWIG_LOOKS.slice(0, 8).map(lookOf), { ...leavesThroughTwigs, ...pecking });
  assert.deepEqual(firedAt(verdicts), []);
});
