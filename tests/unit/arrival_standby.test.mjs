// Exercise the actual standby rotation, adoption and privacy checks with no hardware or diagnostic delivery.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const boundary = {
  "../core/log.js": "export const log = line => globalThis.recordingLines.push(line);",
  "../camera/camera.js": "export const cameraStream = globalThis.testStream, isCameraRunning = () => true;",
  "../photos/visit-photos.js": "export const MAX_CANDIDATE_PHOTOS = 4, takePhoto = () => false;",
  "../multivista/visit-stream.js": "export const beginVisitStream = () => null;",
};
register("data:text/javascript," + encodeURIComponent(`
  const boundaries = ${JSON.stringify(boundary)};
  export function resolve(name, context, next) {
    const stub = context.parentURL?.endsWith("/recording/recorder.js") && boundaries[name];
    return stub ? {url:"data:text/javascript," + encodeURIComponent(stub), shortCircuit:true} : next(name, context);
  }`));

// The pattern the engine applies to the start report, taken from its source so both sides stay together.
const engineStartLine = new RegExp(
  readFileSync(new URL("../../multivista/internal/logline/events.go", import.meta.url), "utf8").match(
    /videoStart\s*=\s*regexp\.MustCompile\(`([^`]+)`\)/,
  )[1],
  "u",
);

const { document } = installBrowserFixture();
document.getElementById("camera-badge").classList = { add() {}, remove() {} };
document.getElementById("setting-skip-pets").checked = true;
const track = { id: "private-track", label: "private-camera", getSettings: () => ({}) };
globalThis.testStream = { id: "private-stream", getVideoTracks: () => [track], getAudioTracks: () => [] };
globalThis.MediaRecorder = window.MediaRecorder = class {
  constructor(stream) { this.stream = stream; }
  start() { this.state = "recording"; }
  stop() { this.state = "inactive"; }
};
const recorder = await import("../../app/js/recording/recorder.js");
const finder = await import("../../app/js/finder/finder.js");
const activity = await import("../../app/js/state/activity.js");
const guard = await import("../../app/js/privacy/people-guard.js");
const signs = await import("../../app/js/detection/bird-track.js");
const env = await import("../../app/js/core/env.js");
const rotationChange = await import("../../app/js/camera/rotation-change.js");

let epoch = 1800000000000;
function scene(t, trial = false) {
  let now = (epoch += 60000);
  t.mock.method(Date, "now", () => now);
  location.hostname = trial ? "pajaritos.local" : "pajaritos.app";
  location.search = trial ? "?diag" : "";
  env.initPrivateHost();
  env.initMultivistaMode();
  assert.equal(env.IS_MULTIVISTA, trial);
  guard.setGuardOffUntil(trial ? now + 30000 : 0);
  guard.noteBlockersUntil(0);
  guard.resetBlockers();
  guard.trimOutsideMotionTimes([]);
  guard.trimNobodySeenTimes([]);
  guard.noteLastNobodySeenAt(now);
  globalThis.recordingLines = [];
  activity.setWatching(true);
  t.after(() => {
    recorder.visitRecorder?.stop();
    activity.setRecording(false);
    activity.setWatching(false);
    recorder.resetRecorders();
  });
  return {
    tick(ms) { now += ms; },
    standby() {
      const before = recorder.prerollRecorders.length;
      recorder.maintainPrerolls();
      assert.equal(recorder.prerollRecorders.length, before + 1);
      const standby = recorder.prerollRecorders.at(-1);
      standby.clip.id = "private-clip";
      standby.clip.chunks.push("private-bytes");
      return standby;
    },
    start(expected) {
      recorder.startVisit({ x: 300, y: 200, w: 70, h: 40, score: 0.95 });
      assert.equal(activity.recording, true);
      assert.equal(recorder.prerollRecorders.length, 0);
      const lines = globalThis.recordingLines.filter(line => /video starts|^standby:/.test(line));
      // The engine's pattern ends at the end of the line, so the reason has a line of its own.
      assert.deepEqual(lines, expected.startsWith("standby ")
        ? ["▶ video starts", "standby: none adopted · " + expected.slice("standby ".length)]
        : [expected === "preroll 0.0 s" ? "▶ video starts" : "▶ video starts · " + expected]);
      assert.match(lines[0], engineStartLine);
      return recorder.visitRecorder;
    },
  };
}

test("the start line stays in the format the home engine reads", () => {
  assert.match("▶ video starts", engineStartLine);
  assert.equal("▶ video starts · preroll 1.2 s".match(engineStartLine)[1], "1.2");
  assert.doesNotMatch("▶ video starts · standby 2 · unverified, age", engineStartLine);
  assert.doesNotMatch("standby: none adopted · 2 · unverified, age", /video starts/);
});

test("a cold start reports zero standbys", (t) => {
  const f = scene(t);
  assert.equal(f.start("standby 0").clip.started, Date.now());
});

function timedScene(t, lookMs, largePicture = false) {
  const f = scene(t);
  const sharp = document.getElementById("setting-sharp-photos");
  const previousLook = finder.lookMs, previousSharp = sharp.checked;
  finder.noteLookMs(lookMs);
  sharp.checked = largePicture;
  t.after(() => {
    finder.noteLookMs(previousLook);
    sharp.checked = previousSharp;
  });
  return f;
}

for (const [mode, lookMs, largePicture, lifetime, handoff] of [
  ["single, slow finder", 600, false, 9000, 7500],
  ["single, large picture", 60, true, 9000, 7500],
  ["single, longer decision", 1300, false, 10000, 8500],
  ["two overlapping recorders", 60, false, 8000, 4000],
]) {
  test("standby rotation preserves the arrival window for " + mode, (t) => {
    const f = timedScene(t, lookMs, largePicture);
    const original = f.standby();
    f.tick(handoff - 1);
    recorder.maintainPrerolls();
    assert.equal(recorder.prerollRecorders.length, 1);
    assert.equal(recorder.prerollRecorders[0], original);
    f.tick(1);
    const next = f.standby();
    f.tick(lifetime - handoff);
    recorder.maintainPrerolls();
    assert.equal(original.state, "recording");
    f.tick(1);
    recorder.maintainPrerolls();
    assert.equal(original.state, "inactive");
    assert.deepEqual(original.clip.chunks, []);
    assert.equal(recorder.prerollRecorders[0], next);
  });
}

test("a late bird decision keeps the previous eight seconds in single standby mode", (t) => {
  const f = timedScene(t, 600);
  const original = f.standby();
  f.tick(5000);
  recorder.maintainPrerolls();
  f.tick(3000);
  recorder.maintainPrerolls();
  assert.equal(f.start("preroll 8.0 s"), original);
});

test("a turn of the picture and its flip back release the standbys once and start none until it settles", (t) => {
  const f = timedScene(t, 60);
  t.after(() => rotationChange.forgetRotationChange());
  const original = f.standby();
  const created = [];
  const RealRecorder = globalThis.MediaRecorder;
  globalThis.MediaRecorder = window.MediaRecorder = class extends RealRecorder {
    constructor(stream) { super(stream); created.push(this); }
  };
  t.after(() => { globalThis.MediaRecorder = window.MediaRecorder = RealRecorder; });
  rotationChange.noteRotationChange();
  recorder.maintainPrerolls();
  assert.equal(original.state, "inactive");
  assert.deepEqual(original.clip.chunks, []);
  f.tick(2000);
  rotationChange.noteRotationChange();
  for (let ms = 0; ms < rotationChange.ROTATION_SETTLE_MS; ms += 250) {
    recorder.maintainPrerolls();
    assert.equal(recorder.prerollRecorders.length, 0);
    f.tick(250);
  }
  assert.equal(created.length, 0, "no encoder starts while the picture settles");
  f.standby();
  assert.equal(created.length, 1);
});

test("with two standbys a bird decided five seconds after landing keeps its landing in the video", (t) => {
  const f = timedScene(t, 60);
  f.standby();
  const landedAt = Date.now() + 3000;
  for (let ms = 250; ms <= 8000; ms += 250) {
    f.tick(250);
    if (Date.now() === landedAt) signs.noteSign(landedAt);
    recorder.maintainPrerolls();
    assert.ok(recorder.prerollRecorders.length <= 2, "never more than two encoders");
  }
  t.after(() => signs.resetSigns());
  const lines = globalThis.recordingLines;
  recorder.startVisit({ x: 300, y: 200, w: 70, h: 40, score: 0.95 });
  assert.ok(recorder.visitRecorder.clip.started < landedAt, "the adopted standby began before the landing");
  assert.match(lines.at(-1), /^▶ video starts · preroll [4-8]\.\d s$/);
});

test("the longer standby and its successor still require verified motion during handoff", (t) => {
  const f = timedScene(t, 600);
  const original = f.standby();
  f.tick(7500);
  const next = f.standby();
  f.tick(250);
  guard.noteMotionOutsideZone(Date.now());
  f.tick(250);
  recorder.maintainPrerolls();
  f.start("standby 2 · unverified, unverified");
  for (const discarded of [original, next]) {
    assert.equal(discarded.state, "inactive");
    assert.deepEqual(discarded.clip.chunks, []);
  }
});

for (const age of [0, 3000, 12000]) {
  test("a verified standby is kept at age " + age + " ms", (t) => {
    const f = scene(t);
    const kept = f.standby();
    f.tick(age);
    assert.equal(f.start("preroll " + (age / 1000).toFixed(1) + " s"), kept);
    assert.deepEqual(kept.clip.chunks, ["private-bytes"]);
  });
}

const rejections = [
  ["inactive recorder", "state", (s) => s.stop()],
  ["other stream", "stream", (s) => { s.stream = { id: "another-private-stream" }; }],
  ["replaced video track", "stream", (s) => { s.videoTrack = { id: "another-private-track" }; }],
  ["changed rotation", "rotation", (s) => { s.clip.rotationDegrees = 90; }],
  ["privacy blocker", "blocker", (s) => recorder.markVisitHasBlocker(s)],
  ["discarded clip", "blocker", (s) => recorder.markVisitForDiscard(s.clip)],
  ["outside motion without a clean full-frame look", "unverified", () => guard.noteMotionOutsideZone(Date.now())],
  ["age beyond the limit before the next maintenance pass", "age", (_, f) => f.tick(9001)],
];

for (const trial of [false, true]) {
  for (const [reason, code, invalidate] of rejections) {
    test((trial ? "home trial" : "public") + " rejects " + reason, (t) => {
      const f = scene(t, trial);
      const rejected = f.standby();
      f.tick(3000);
      invalidate(rejected, f);
      const visit = f.start("standby 1 · " + code);
      assert.notEqual(visit, rejected);
      assert.equal(visit.clip.started, Date.now());
      assert.deepEqual(visit.clip.chunks, []);
      assert.equal(rejected.state, "inactive");
      assert.deepEqual(rejected.clip.chunks, []);
    });
  }

  for (const kind of ["person", "pet"]) {
    test((trial ? "home trial" : "public") + " requires a fresh clear look after a " + kind, (t) => {
      const f = scene(t, trial);
      const prior = f.standby();
      f.tick(1000);
      // Even a future trial deadline must not disable the public guard.
      guard.setGuardOffUntil(Date.now() + 30000);
      guard.noteBlockersUntil(guard.noteGuardEndsAt(kind === "person"));
      if (!trial) assert.equal(guard.isGuardActive(), true);
      recorder.maintainPrerolls();
      assert.equal(prior.state, "inactive");
      assert.deepEqual(prior.clip.chunks, []);
      assert.equal(recorder.prerollRecorders.length, 0);
      f.tick(3000);
      guard.noteLastNobodySeenAt(guard.guardEndsAt - 1);
      recorder.maintainPrerolls();
      assert.equal(recorder.prerollRecorders.length, 0);
      guard.noteLastNobodySeenAt(Date.now());
      const clean = f.standby();
      f.tick(1000);
      assert.equal(f.start("preroll 1.0 s"), clean);
    });
  }
}

for (const lateMs of [0, 1]) {
  const outcome = lateMs ? "fails one millisecond late" : "succeeds at the deadline";
  test("full-frame coverage of outside motion " + outcome, (t) => {
    const f = scene(t);
    const standby = f.standby();
    f.tick(1000);
    guard.noteMotionOutsideZone(Date.now());
    f.tick(recorder.privacyCoverageWindowMs() + lateMs);
    guard.noteNobodySeenAt(Date.now());
    if (lateMs) {
      assert.notEqual(f.start("standby 1 · unverified"), standby);
      assert.deepEqual(standby.clip.chunks, []);
    } else {
      assert.equal(f.start("preroll 3.0 s"), standby);
    }
  });
}

test("the line lists each rejected recorder in order without stream or clip data", (t) => {
  const f = scene(t);
  const first = f.standby();
  f.tick(4200);
  const second = f.standby();
  first.videoTrack = { id: "private-track" };
  recorder.markVisitHasBlocker(second);
  f.tick(800);
  f.start("standby 2 · stream, blocker");
  assert.deepEqual(first.clip.chunks, []);
  assert.deepEqual(second.clip.chunks, []);
});

test("a clean successor can be adopted after uncovered motion in an earlier standby", (t) => {
  const f = scene(t);
  const first = f.standby();
  f.tick(3900);
  guard.noteMotionOutsideZone(Date.now());
  f.tick(300);
  const next = f.standby();
  f.tick(800);
  assert.equal(f.start("preroll 0.8 s"), next);
  assert.deepEqual(first.clip.chunks, []);
});

for (const kind of ["person", "pet"]) {
  for (const mode of ["public", "active", "expired", "cancelled", "blocked again", "late trial"]) {
    test("arrival 3 s after a " + kind + " uses only a fresh, checked standby under an active home trial: " + mode, (t) => {
      const f = scene(t, mode !== "public");
      const before = f.standby();
      f.tick(1000);
      const blockedAt = Date.now();
      guard.setGuardOffUntil(mode === "late trial" ? 0 : blockedAt + (mode === "expired" ? 2200 : 30000));
      guard.noteBlockersUntil(guard.noteGuardEndsAt(kind === "person"));
      recorder.markVisitHasBlocker(before);
      recorder.maintainPrerolls();
      assert.equal(before.state, "inactive");
      assert.deepEqual(before.clip.chunks, []);
      if (mode === "late trial") guard.setGuardOffUntil(blockedAt + 30000);
      // A clear check that began at or before the blocker cannot admit a standby.
      f.tick(250);
      guard.noteNobodySeenAt(blockedAt);
      guard.noteLastNobodySeenAt(blockedAt);
      recorder.maintainPrerolls();
      assert.equal(recorder.prerollRecorders.length, 0);
      f.tick(750);
      guard.noteNobodySeenAt(Date.now());
      guard.noteLastNobodySeenAt(Date.now());
      if (mode === "public" || mode === "late trial") {
        recorder.maintainPrerolls();
        assert.equal(recorder.prerollRecorders.length, 0);
        return;
      }
      const fresh = f.standby();
      assert.notEqual(fresh, before);
      assert.equal(fresh.clip.started, blockedAt + 1000);
      f.tick(2000);
      if (mode === "cancelled") guard.setGuardOffUntil(0);
      if (mode === "blocked again") guard.noteBlockersUntil(guard.noteGuardEndsAt(kind === "person"));
      if (mode === "active") assert.equal(f.start("preroll 2.0 s"), fresh);
      else {
        assert.equal(recorder.isPrerollUsable(fresh), false);
        recorder.maintainPrerolls();
        assert.equal(fresh.state, "inactive");
        assert.deepEqual(fresh.clip.chunks, []);
      }
    });
  }
}
