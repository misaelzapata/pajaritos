// What makes the finder look while nothing records: the learned scene's changes, else a rare safety look.
import assert from "node:assert/strict";
import { test } from "node:test";
import "./app_modules.mjs";

const { lookSignals, CHANGE_LOOK_MS, EDGE_LOOK_MS, SAFETY_LOOK_MS } = await import(
  "../../app/js/watch/look-signals.js"
);
const THRESHOLD = 0.1;
const windy = { ratio: 0.05, birdBox: { x: 10, y: 10, w: 90, h: 70 }, borderBox: null, outsideChangedCells: 30 };
const empty = { ready: true, ratio: 0, outsideCells: 0, candidate: null, border: null };
const bird = { x: 600, y: 225, w: 60, h: 45 };

test("wind on the raw grid with nothing new in the scene gets only the safety look", () => {
  const signals = lookSignals(windy, empty, THRESHOLD);
  assert.deepEqual(
    [signals.hasMotion, signals.hasSmallMotion, signals.box, signals.outsideCells, signals.news, signals.intervalMs],
    [false, false, null, 0, false, SAFETY_LOOK_MS],
  );
  assert.ok(SAFETY_LOOK_MS >= 15000);
});

test("a new bird-sized change is news, looked at the motion pace until the scene absorbs it", () => {
  const fresh = lookSignals(windy, { ...empty, ratio: 0.002, candidate: bird, candidateFresh: true }, THRESHOLD);
  assert.deepEqual(
    [fresh.hasMotion, fresh.hasSmallMotion, fresh.box, fresh.news, fresh.intervalMs],
    [false, true, bird, true, CHANGE_LOOK_MS],
  );
  const seen = lookSignals(windy, { ...empty, ratio: 0.002, candidate: bird, candidateFresh: false }, THRESHOLD);
  assert.deepEqual([seen.news, seen.intervalMs], [false, CHANGE_LOOK_MS]);
});

test("a change past the sensitivity is motion; one only around the zone gets the edge pace", () => {
  const large = { x: 0, y: 0, w: 900, h: 600 };
  const big = lookSignals(windy, { ...empty, ratio: 0.3, candidate: large, candidateFresh: true }, THRESHOLD);
  assert.deepEqual([big.hasMotion, big.hasSmallMotion, big.box, big.intervalMs], [true, false, large, CHANGE_LOOK_MS]);
  const edge = lookSignals(windy, { ...empty, border: bird, borderFresh: true }, THRESHOLD, { zone: true });
  assert.deepEqual([edge.border, edge.news, edge.intervalMs], [bird, true, EDGE_LOOK_MS]);
});

test("a recording and a young scene keep the raw grid's signals and the earlier pace", () => {
  const recording = lookSignals(windy, empty, THRESHOLD, { recording: true });
  assert.deepEqual(
    [recording.fromScene, recording.hasSmallMotion, recording.box, recording.outsideCells, recording.intervalMs],
    [false, true, windy.birdBox, 30, CHANGE_LOOK_MS],
  );
  const still = { ratio: 0, birdBox: null, borderBox: null, outsideChangedCells: 0 };
  assert.equal(lookSignals(still, { ready: false }, THRESHOLD, { zone: true }).intervalMs, 1000);
  assert.equal(lookSignals(still, { ready: false }, THRESHOLD).intervalMs, 2000);
  assert.equal(lookSignals({ ...still, ratio: 0.2 }, { ready: false }, THRESHOLD).hasMotion, true);
});
