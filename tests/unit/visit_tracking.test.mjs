// Confirmed routes can contain weak detections, gaps and simultaneous birds.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

function tracking() {
  const scope = vm.createContext({});
  for (const file of ["app/multivista/js/visit-tracking.js", "tools/multivista/viewer/js/track-path.js"])
    vm.runInContext(fs.readFileSync(new URL("../../" + file, import.meta.url), "utf8"), scope);
  return scope;
}

const look = (t, x = 0) => ({ t, kind: "faint", box: { x, y: 0, w: 0.1, h: 0.1 } });

test("all confirmed boxes extend a path, split only across gaps over 1.5 seconds", () => {
  const s = tracking();
  const track = { source: "video", looks: [look(4), look(0), { t: 1 }, look(1.5, 0.6)] };
  const [bird] = s.prepareVideoBirds(track);
  assert.deepEqual(
    Array.from(bird.segments, (part) => part.length),
    [2, 1],
  );
  assert.equal(s.buildTrackPath(bird.segments[0], 640, 360, true).looks.length, 2);
  assert.equal(s.buildTrackPath(bird.looks, 640, 360).looks.length, 0);
  const at = (t) => s.playbackTrackLook(bird.looks, t, true);
  assert.equal(at(-0.1), null);
  assert.equal(at(0.75).box.x, 0.3);
  assert.equal(at(2).t, 1.5);
  assert.equal(at(2.01), null);
  assert.equal(at(3.9), null);
  assert.equal(at(4.5).t, 4);
  assert.equal(at(4.51), null);
  assert.equal(at(0).t, 0);
});

test("the lane starts with the earliest bird, combines simultaneous ticks and respects a pick", () => {
  const s = tracking();
  const track = { birds: [{ looks: [look(10), look(11)] }, { looks: [look(0.5), look(10)] }] };
  const lane = () => Array.from(s.visitLane(track).ticks, (box) => box.t);
  assert.deepEqual(lane(), [0.5, 10, 11]);
  assert.equal(s.visitLane(track).count, 4);
  vm.runInContext("selectedBird = 0", s);
  assert.deepEqual(lane(), [10, 11]);
  vm.runInContext("selectedBird = null", s);
  assert.deepEqual(lane(), [0.5, 10, 11]);
  const log = { looks: [{ t: 1, kind: "nothing" }, look(3)] };
  assert.equal(s.visitLane(log).ticks, log.looks);
});
