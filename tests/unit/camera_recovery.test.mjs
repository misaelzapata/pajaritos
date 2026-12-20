// A replacement camera must deliver frames before a watch session can resume.
import assert from "node:assert/strict";
import { test } from "node:test";
import "./app_modules.mjs";
const { cameraRecovery } = await import("../../app/js/watch/camera-recovery.js");

function monitor() {
  const recovery = cameraRecovery();
  const source = { readyState: "live" };
  const sample = (now, changes = {}) => recovery.sample({ now, source, position: 1, playing: true, ...changes });
  sample(0);
  return { sample, recovery, source };
}

test("mute pauses immediately and unmute waits for a frame without reopening", () => {
  const { sample } = monitor();
  assert.deepEqual(sample(1, { muted: true }), { issue: "muted", reopen: false });
  assert.equal(sample(1000).issue, "muted");
  assert.deepEqual(sample(1500, { position: 2 }), { issue: "", reopen: false });
});

test("a live but frozen camera gets a grace period and is retried", () => {
  const { sample } = monitor();
  assert.equal(sample(5999).issue, "");
  assert.equal(sample(6000).issue, "stalled");
  assert.equal(sample(8000).reopen, true);
});

test("a hidden tab cannot reopen a dead camera until it returns", () => {
  const { sample, source } = monitor();
  source.readyState = "ended";
  assert.deepEqual(sample(30000, { hidden: true }), { issue: "hidden", reopen: false });
  assert.deepEqual(sample(30001), { issue: "ended", reopen: true });
});

test("busy retries stay bounded until the new stream actually moves", () => {
  const { recovery, sample, source } = monitor();
  source.readyState = "ended";
  assert.equal(sample(1).reopen, true);
  for (let now = 10; now < 20000; now += 2000) {
    recovery.busy(now);
    assert.deepEqual(sample(now + 1999), { issue: "busy", reopen: false });
    assert.equal(sample(now + 2000).reopen, true);
  }
  recovery.opened(21000);
  const replacement = { readyState: "live" };
  assert.deepEqual(sample(22000, { source: replacement }), { issue: "busy", reopen: false });
  assert.equal(sample(23000, { source: replacement, position: 2 }).issue, "");
});

test("a browser stall is reported before the timer and transient stalls can clear", () => {
  const { sample } = monitor();
  assert.deepEqual(sample(100, { stalled: true }), { issue: "stalled", reopen: false });
  assert.deepEqual(sample(900, { position: 3 }), { issue: "", reopen: false });
});
