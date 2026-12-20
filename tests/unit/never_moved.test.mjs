// app/js/detection/never-moved.js: a visit whose box stays at the same place in a still picture for six seconds and
// three looks is a still thing; motion, a moved box, fewer looks or less time keep the visit.
//
//   node --test tests/unit/*.test.mjs
import "./app_modules.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const {
  NEVER_MOVED_AFTER_MS,
  NEVER_MOVED_MIN_LOOKS,
  QUIET_MOTION_RATIO,
  STILL_BOX_AFTER_MS,
  createNeverMovedWatch,
  createStillBoxWatch,
  hasQuickBoxMovement,
  hasVisitNeverMoved,
  hasVisitStayedPut,
  isQuietLook,
  isSamePlace,
  isWithinStillBox,
  resetNeverMoved,
} = await import("../../app/js/detection/never-moved.js");

const leaf = { x: 1365, y: 947, w: 107, h: 53 };
const shifted = (x, y = 0) => ({ ...leaf, x: leaf.x + x, y: leaf.y + y });

test("a still leaf fires after three box looks and six seconds despite motion on arrival", () => {
  assert.equal(NEVER_MOVED_AFTER_MS, 6000);
  assert.equal(NEVER_MOVED_MIN_LOOKS, 3);
  const watch = createNeverMovedWatch();
  assert.equal(watch.noteLook(leaf, false, 1000), "watching");
  assert.equal(watch.noteLook(shifted(4, -4), true, 4000), "watching");
  assert.equal(watch.noteLook(shifted(-4, 4), true, 7000), "never-moved");
});

test("a box that moves beyond tolerance ends the watch without re-anchoring", () => {
  const watch = createNeverMovedWatch();
  watch.noteLook(leaf, true, 0);
  assert.equal(watch.noteLook(shifted(8), true, 1000), "moved");
  for (const at of [4000, 6000, 12000]) {
    assert.equal(watch.noteLook(leaf, true, at), "moved");
  }
});

test("position and size tolerances are measured against the anchor", () => {
  const anchor = { x: 0, y: 0, w: 100, h: 50 };
  assert.equal(isSamePlace(anchor, { ...anchor, x: 7.5, y: -7.5 }), true);
  assert.equal(isSamePlace(anchor, { ...anchor, y: 7.51 }), false);
  assert.equal(isSamePlace(anchor, { x: -10, y: -5, w: 120, h: 60 }), true);
  assert.equal(isSamePlace(anchor, { x: -10.5, y: 0, w: 121, h: 50 }), false);
  assert.equal(isSamePlace(anchor, { x: 0, y: -5.5, w: 100, h: 61 }), false);
  const tiny = { x: 0, y: 0, w: 10, h: 10 };
  assert.equal(isSamePlace(tiny, { ...tiny, x: 4 }), true);
  assert.equal(isSamePlace(tiny, { ...tiny, x: 4.01 }), false);
});

test("gradual drift cannot replace the original anchor", () => {
  const watch = createNeverMovedWatch();
  watch.noteLook(leaf, true, 0);
  assert.equal(watch.noteLook(shifted(4), true, 3000), "watching");
  assert.equal(watch.noteLook(shifted(8), true, 6000), "moved");
});

test("the anchor geometry is copied instead of retaining a mutable box", () => {
  const watch = createNeverMovedWatch();
  const box = { ...leaf };
  watch.noteLook(box, true, 0);
  box.x += 100;
  assert.equal(watch.noteLook(box, true, 3000), "moved");
});

test("quiet looks exclude the ratio boundary and any small motion", () => {
  assert.equal(QUIET_MOTION_RATIO, 0.0015);
  assert.equal(isQuietLook(0, false), true);
  assert.equal(isQuietLook(0.00149, false), true);
  assert.equal(isQuietLook(0.0015, false), false);
  assert.equal(isQuietLook(0.002, false), false);
  assert.equal(isQuietLook(0, true), false);
});

test("motion after the anchor ends the watch with or without a box", () => {
  for (const box of [leaf, null]) {
    for (const quiet of [isQuietLook(0.002, false), isQuietLook(0, true)]) {
      const watch = createNeverMovedWatch();
      watch.noteLook(leaf, true, 0);
      assert.equal(watch.noteLook(box, quiet, 1000), "moved");
      assert.equal(watch.noteLook(leaf, true, 4000), "moved");
      assert.equal(watch.noteLook(leaf, true, 9000), "moved");
    }
  }
});

test("fewer than three box looks cannot fire even after six seconds", () => {
  const watch = createNeverMovedWatch();
  watch.noteLook(leaf, true, 0);
  watch.noteLook(null, true, 3000);
  assert.equal(watch.noteLook(leaf, true, 7000), "watching");
});

test("three box looks at 5.9 seconds cannot fire", () => {
  const watch = createNeverMovedWatch();
  watch.noteLook(leaf, true, 0);
  watch.noteLook(leaf, true, 3000);
  assert.equal(watch.noteLook(leaf, true, 5900), "watching");
});

test("a watch fires only once", () => {
  const watch = createNeverMovedWatch();
  watch.noteLook(leaf, true, 0);
  watch.noteLook(leaf, true, 3000);
  assert.equal(watch.noteLook(leaf, true, 6000), "never-moved");
  assert.equal(watch.noteLook(leaf, true, 7000), "watching");
  assert.equal(watch.noteLook(leaf, true, 14000), "watching");
});

test("quiet box-less looks preserve the watch but cannot fire it", () => {
  const watch = createNeverMovedWatch();
  assert.equal(watch.noteLook(null, false, 0), "watching");
  watch.noteLook(leaf, false, 1000);
  watch.noteLook(leaf, true, 2000);
  watch.noteLook(leaf, true, 3000);
  assert.equal(watch.noteLook(null, true, 7000), "watching");
  assert.equal(watch.noteLook(leaf, true, 8000), "never-moved");
});

test("measurement can use a different interval and minimum box count", () => {
  const watch = createNeverMovedWatch({ afterMs: 4000, minLooks: 2 });
  watch.noteLook(leaf, false, 1000);
  assert.equal(watch.noteLook(leaf, true, 5000), "never-moved");
});

test("a new visit key starts over after movement or a fired watch", () => {
  resetNeverMoved();
  assert.equal(hasVisitNeverMoved(11, leaf, true, 0), false);
  assert.equal(hasVisitNeverMoved(11, shifted(50), true, 1000), false);
  assert.equal(hasVisitNeverMoved(12, leaf, false, 2000), false);
  assert.equal(hasVisitNeverMoved(12, leaf, true, 5000), false);
  assert.equal(hasVisitNeverMoved(12, leaf, true, 8000), true);
  assert.equal(hasVisitNeverMoved(12, leaf, true, 9000), false);
  assert.equal(hasVisitNeverMoved(13, leaf, false, 10000), false);
  assert.equal(hasVisitNeverMoved(13, leaf, true, 13000), false);
  assert.equal(hasVisitNeverMoved(13, leaf, true, 16000), true);
  resetNeverMoved();
});

test("reset clears the watch even when the visit key is unchanged", () => {
  resetNeverMoved();
  hasVisitNeverMoved(21, leaf, true, 0);
  hasVisitNeverMoved(21, shifted(50), true, 1000);
  resetNeverMoved();
  hasVisitNeverMoved(21, leaf, true, 2000);
  hasVisitNeverMoved(21, leaf, true, 5000);
  assert.equal(hasVisitNeverMoved(21, leaf, true, 8000), true);
  resetNeverMoved();
});

const frame = { width: 1920, height: 1080 };
const weakBox = { x: 800, y: 500, w: 22, h: 16, score: 0.45 };
const weakShift = (x = 0, y = 0) => ({ ...weakBox, x: weakBox.x + x, y: weakBox.y + y });

function stationaryLooks(watch, firstAt = 0, lastAt = 60000, box = weakBox, step = 5000) {
  const answers = [];
  for (let at = firstAt; at <= lastAt; at += step) answers.push(watch.noteLook(box, frame, at));
  return answers;
}

test("geometric matching uses frame-scaled center bounds and independently limits size jitter", () => {
  assert.equal(isWithinStillBox(weakBox, weakShift(28, 16), frame), true);
  assert.equal(isWithinStillBox(weakBox, weakShift(29), frame), false);
  assert.equal(isWithinStillBox(weakBox, weakShift(0, 17), frame), false);
  assert.equal(isWithinStillBox(weakBox, { ...weakBox, x: weakBox.x - 2.5, w: 27 }, frame), true);
  assert.equal(isWithinStillBox(weakBox, { ...weakBox, x: weakBox.x - 3, w: 28 }, frame), false);
  assert.equal(hasQuickBoxMovement(weakBox, weakShift(3.99)), false);
  assert.equal(hasQuickBoxMovement(weakBox, weakShift(4)), true);
});

test("weak geometry times out at sixty seconds despite changing pixels and slow shadow drift", () => {
  assert.equal(STILL_BOX_AFTER_MS, 60000);
  const watch = createStillBoxWatch();
  const answers = [];
  for (let index = 0; index <= 12; index++) {
    const box = {
      ...weakShift(index * 0.25, index * 0.8),
      w: 22 + (index % 3),
      h: 16 + (index % 2),
      score: 0.27 + (index % 5) * 0.05,
      pixelMotion: true,
    };
    answers.push(watch.noteLook(box, frame, index * 5000));
  }
  assert.equal(
    answers.slice(0, -1).every((answer) => answer === "watching"),
    true,
  );
  assert.equal(answers.at(-1), "stayed-put");
  assert.equal(watch.noteLook(weakBox, frame, 65000), "watching", "the verdict is emitted once");
});

test("weak geometry cannot fire before the deadline or without enough independent box looks", () => {
  const watch = createStillBoxWatch();
  stationaryLooks(watch, 0, 55000);
  assert.equal(watch.noteLook(weakBox, frame, 59999), "watching");
  assert.equal(watch.noteLook(weakBox, frame, 60000), "stayed-put");
  const fewLooks = createStillBoxWatch({ afterMs: 6000 });
  assert.equal(fewLooks.noteLook(weakBox, frame, 0), "watching");
  assert.equal(fewLooks.noteLook(weakBox, frame, 6000), "watching");
  assert.equal(fewLooks.noteLook(weakBox, frame, 6000), "watching", "a retry cannot add another look");
  assert.equal(fewLooks.noteLook(null, frame, 6001), "watching");
  assert.equal(fewLooks.noteLook(weakBox, frame, 6002), "stayed-put");
});

test("a fixed anchor prevents gradual center drift from creeping through the stationary window", () => {
  const watch = createStillBoxWatch();
  for (let index = 0; index <= 12; index++) {
    assert.equal(watch.noteLook(weakShift(index * 3), frame, index * 5000), "watching");
  }
  assert.equal(
    watch.noteLook(weakShift(36), frame, 65000),
    "watching",
    "crossing the anchor envelope restarted the window",
  );
});

test("a strong sighting permanently protects earlier real bird footage from a later stationary guess", () => {
  for (const score of [0.7, 0.95]) {
    const watch = createStillBoxWatch();
    stationaryLooks(watch, 0, 50000);
    assert.equal(watch.noteLook({ ...weakBox, score }, frame, 55000), "protected");
    assert.equal(
      stationaryLooks(watch, 60000, 180000).every((answer) => answer === "protected"),
      true,
    );
    assert.equal(watch.noteLook(null, frame, 200000), "protected");
  }
  const weak = createStillBoxWatch();
  assert.equal(stationaryLooks(weak, 0, 60000, { ...weakBox, score: 0.6999 }).at(-1), "stayed-put");
});

test("a hopping or pose-changing weak bird protects the whole visit before a stationary tail", () => {
  const poses = [weakShift(4), { ...weakBox, x: weakBox.x - 3, w: 28 }, { ...weakBox, y: weakBox.y - 2, h: 20 }];
  for (const pose of poses) {
    const watch = createStillBoxWatch();
    watch.noteLook(weakBox, frame, 0);
    assert.equal(watch.noteLook(pose, frame, 1000), "protected");
    assert.equal(
      stationaryLooks(watch, 5000, 120000).every((answer) => answer === "protected"),
      true,
    );
  }
});

test("rapid center movement scales to a larger bird instead of treating four pixels as decisive", () => {
  const large = { ...weakBox, w: 100, h: 80 };
  const watch = createStillBoxWatch();
  watch.noteLook(large, frame, 0);
  assert.equal(watch.noteLook({ ...large, x: large.x + 4 }, frame, 1000), "watching");
  assert.equal(watch.noteLook({ ...large, x: large.x + 16 }, frame, 2000), "protected");
});

test("expired box gaps reset the window while short missing looks preserve its timer", () => {
  const watch = createStillBoxWatch();
  stationaryLooks(watch, 0, 50000);
  assert.equal(watch.noteLook(null, frame, 60001), "watching");
  assert.equal(watch.noteLook(weakShift(10), frame, 65000), "watching", "a new box after the gap is not rapid motion");
  assert.equal(stationaryLooks(watch, 70000, 120000, weakShift(10)).at(-1), "watching");
  assert.equal(watch.noteLook(weakShift(10), frame, 125000), "stayed-put");
  const briefMiss = createStillBoxWatch({ afterMs: 10000 });
  briefMiss.noteLook(weakBox, frame, 0);
  briefMiss.noteLook(null, frame, 5000);
  assert.equal(briefMiss.noteLook(weakBox, frame, 10000), "watching");
  assert.equal(briefMiss.noteLook(weakBox, frame, 10001), "stayed-put");
});

test("invalid geometry, changed frame dimensions and a backward clock cannot supply elapsed evidence", () => {
  for (const invalid of [{ ...weakBox, w: 0 }, { ...weakBox, score: NaN }, null]) {
    const watch = createStillBoxWatch({ afterMs: 10000 });
    watch.noteLook(weakBox, frame, 0);
    watch.noteLook(invalid, frame, 11000);
    assert.equal(watch.noteLook(weakBox, frame, 12000), "watching");
  }
  const resized = createStillBoxWatch({ afterMs: 10000 });
  resized.noteLook(weakBox, frame, 0);
  resized.noteLook(weakBox, frame, 5000);
  assert.equal(resized.noteLook(weakBox, { width: 1280, height: 720 }, 10000), "watching");
  const rewound = createStillBoxWatch({ afterMs: 10000 });
  rewound.noteLook(weakBox, frame, 5000);
  rewound.noteLook(weakBox, frame, 10000);
  assert.equal(rewound.noteLook(weakBox, frame, 0), "watching");
  assert.equal(rewound.noteLook(weakBox, frame, 5000), "watching");
});

test("the geometric watch copies boxes so later mutation cannot move its anchor", () => {
  const watch = createStillBoxWatch();
  const box = { ...weakBox };
  watch.noteLook(box, frame, 0);
  box.x += 100;
  assert.equal(watch.noteLook(box, frame, 1000), "protected");
});

test("visit identity and reset isolate both independent watches without changing the six-second rule", () => {
  resetNeverMoved();
  assert.equal(hasVisitNeverMoved("shared", leaf, true, 0), false);
  assert.equal(hasVisitStayedPut("shared", { ...weakBox, score: 0.9 }, frame, 0), false);
  assert.equal(hasVisitNeverMoved("shared", leaf, true, 3000), false);
  assert.equal(hasVisitNeverMoved("shared", leaf, true, 6000), true);
  for (let at = 5000; at <= 70000; at += 5000) assert.equal(hasVisitStayedPut("shared", weakBox, frame, at), false);
  for (let at = 0; at <= 60000; at += 5000) {
    assert.equal(hasVisitStayedPut("new", weakBox, frame, at), at === 60000);
  }
  resetNeverMoved();
  for (let at = 0; at <= 60000; at += 5000) {
    assert.equal(hasVisitStayedPut("new", weakBox, frame, at), at === 60000);
  }
  resetNeverMoved();
});

test("recorder continuations retain the sixty-second deadline and earlier real bird protection", () => {
  resetNeverMoved();
  for (let at = 0; at <= 55000; at += 5000) {
    assert.equal(hasVisitStayedPut("arrival", weakBox, frame, at), false);
  }
  assert.equal(hasVisitStayedPut(null, weakBox, frame, 60000), true, "a split cannot restart the deadline");
  resetNeverMoved();
  hasVisitStayedPut("bird", { ...weakBox, score: 0.9 }, frame, 0);
  for (let at = 5000; at <= 120000; at += 5000) {
    assert.equal(hasVisitStayedPut(null, weakBox, frame, at), false, "the previous part already proved a real bird");
  }
  resetNeverMoved();
});
