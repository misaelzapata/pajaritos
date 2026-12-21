// Motion is only an overlay hint. Every crop must preserve the detector's view of possible blockers.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "./app_modules.mjs";

const { createVisitTrack, sameCrop } = await import("../../app/js/detection/visit-tracker.js");
const box = { x: 540, y: 405, w: 120, h: 90 };
function grid(columnOffset = 0, rowOffset = 0) {
  const pixels = new Uint8ClampedArray(64 * 48 * 4).fill(100);
  for (let row = 18; row < 22; row++) {
    const offset = 4 * ((row + rowOffset) * 64 + 18 + columnOffset);
    pixels.fill(220, offset, offset + 16);
  }
  return pixels;
}
const anchor = () => createVisitTrack(box, grid(), 1920, 1080, 5000);

test("a single-cell translation follows the bird without changing the confirmed position or score", () => {
  const track = anchor();
  for (const [x, y] of [
    [0, 0],
    [1, 0],
    [-1, 1],
    [1, -1],
  ]) {
    const current = grid(x, y);
    current[0] += 2;
    assert.deepEqual(track.follow(current, 5250), { x: 540 + x * 30, y: 405 + y * 22.5, w: 120, h: 90 });
  }
  assert.deepEqual(box, { x: 540, y: 405, w: 120, h: 90 });
});

test("a new region, departure, ambiguous template or stale clock loses the track", () => {
  const track = anchor();
  const outside = grid();
  outside[outside.length - 2] += 23;
  for (const picture of [outside, grid(2), grid().fill(100), null]) assert.equal(track.follow(picture, 5500), null);
  const flat = grid().fill(110);
  assert.equal(createVisitTrack(box, flat, 1920, 1080, 0).follow(flat, 500), null);
  assert.equal(track.follow(grid(), 4999), null);
  assert.equal(track.follow(grid(), 7251), null);
});

test("a tiny or clipped bird or unavailable motion picture stays with the finder", () => {
  for (const override of [{ x: 2 }, { w: 30 }, { w: 960, h: 540 }, { y: NaN }])
    assert.equal(createVisitTrack({ ...box, ...override }, grid(), 1920, 1080, 0), null);
  assert.equal(createVisitTrack(box, null, 1920, 1080, 0), null);
});

test("identical means every input byte, including a change in the last pixel", () => {
  const source = new Uint32Array(480 * 480).fill(0xff009933);
  assert.ok(sameCrop(source, source.slice()));
  assert(!sameCrop(source, source.subarray(1)));
  assert(!sameCrop(new Uint32Array(), new Uint32Array()));
  for (const index of [0, 1, 413, source.length - 1]) {
    const modified = source.slice();
    modified[index] ^= 1;
    assert(!sameCrop(source, modified));
  }
});

function replay(scene, ms = 220, platform = "iPhone", overrides = {}) {
  const file = fileURLToPath(new URL("../perf/visit_tracking.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [file, scene, String(ms)], {
    encoding: "utf8",
    env: {
      ...process.env,
      PHONE_USER_AGENT: platform,
      VISIT_TRACE: "1",
      VISIT_TIMES: "",
      VISIT_EVENT_AT: "14000",
      VISIT_POSTROLL: "4",
      VISIT_BATTERY: "",
      VISIT_THREADS: "1",
      ...overrides,
    },
  });
  assert.equal(result.status, 0, result.stderr.slice(-1500));
  return JSON.parse(result.stdout);
}

// An iPhone or iPad recording looks only every 2.25 s, past the two-second window a reused crop must fall in, so the
// crop reuse is measured on Android.
test("the watch loop saves identical crops without changing arrival or any whole-picture check", () => {
  const original = replay("noise", 220, "Android");
  const tracked = replay("perched", 220, "Android");
  assert.equal(original.calls, 53);
  assert.equal(tracked.firstBird, 470);
  assert.deepEqual(tracked.decisions, [["start", 690]]);
  assert.deepEqual(
    tracked.wholeAt,
    Array.from({ length: 26 }, (_, i) => 1810 + i * 2250),
  );
  assert.deepEqual(tracked.wholeAt, original.wholeAt);
  assert.equal(tracked.birds, 1);
  assert(tracked.predictions > 120);
  assert(tracked.calls < 35 && tracked.busy < original.busy);
});

test("an iPhone recording looks every 2.25 s with its whole-picture check and keeps the same arrival", () => {
  const light = replay("noise");
  assert.equal(light.firstBird, 470);
  assert.deepEqual(light.decisions, [["start", 690]]);
  // Each look is a crop followed by the whole-picture check that is due every two seconds while recording.
  const looksAt = light.callsAt.filter((at) => !light.wholeAt.includes(at));
  assert.deepEqual(
    looksAt,
    Array.from({ length: 26 }, (_, i) => 1810 + i * 2250),
  );
  assert.deepEqual(
    light.wholeAt,
    looksAt.map((at) => at + 220),
  );
  assert.equal(light.calls, 52);
});

for (const scene of ["crop-person", "crop-dog"]) {
  test(scene + " changes one byte outside the motion signal and still discards the recording", () => {
    const result = replay(scene, 220, "Android");
    assert(result.blocked);
    assert.deepEqual(result.decisions, [
      ["start", 690],
      ["discard", 15220],
    ]);
  });
}

test("a full-only slow visit keeps every required look and detects a person", () => {
  const slow = replay("perched", 925);
  assert.equal(slow.whole, 27);
  assert.equal(slow.calls, slow.whole);
  assert.equal(slow.firstBird, 1425);
  assert(replay("person", 925).blocked);
});

test("a second bird, a departure and a still object keep their detection and recording decisions", () => {
  assert.equal(replay("second", 220, "Desktop").birds, 2);
  assert.deepEqual(replay("departure", 220, "Android").decisions, [
    ["start", 690],
    ["finish", 21190],
  ]);
  // Both end after the first look that starts past the post-roll. The iPhone's looks fall on a 2.25 s grid, where
  // that look starts at 20500 instead of 20750, so the visit ends one tick sooner.
  assert.deepEqual(replay("departure").decisions, [
    ["start", 690],
    ["finish", 20940],
  ]);
  assert.deepEqual(replay("quiet-object", 220, "Android").decisions, [
    ["start", 440],
    ["still", 6970],
  ]);
  // The six-second still rule fires on the same look, the one that starts at 6750; on an iPhone that look also
  // carries the whole-picture check, so its verdict comes one inference (220 ms) later.
  assert.deepEqual(replay("quiet-object").decisions, [
    ["start", 440],
    ["still", 7190],
  ]);
});

for (const threads of ["1", "2"]) {
  test("a bird visible only in a crop stays in one clip at 17 percent battery on " + threads + " threads", () => {
    const result = replay("distant", 600, "Android", { VISIT_THREADS: threads, VISIT_BATTERY: "0.17" });
    assert.equal(result.decisions.length, 1);
    assert.equal(result.decisions[0][0], "start");
    assert.ok(result.whole >= 18);
    assert.ok(result.calls > result.whole);
    assert.ok(result.callsAt.some((at) => result.wholeAt.includes(at - 600)));
  });
}
