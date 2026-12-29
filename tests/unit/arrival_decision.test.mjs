// Simulate the live watch loop, including its real finder budget, privacy passes and standby adoption.
import assert from "node:assert/strict";
import { register } from "node:module";
import { test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const finder = `
  export const finder = { id: "basic", inputSize: 480 }, lookMs = 600;
  export const noteLookMs = () => {}, lookWithTimeout = input => globalThis.arrival.infer(input);
`;
const camera = `
  export let cameraStream = globalThis.arrivalStream;
  export const isCameraRunning = () => true;
  globalThis.switchArrivalStream = stream => { cameraStream = stream; };
`;
const timing = "export const yieldToPage = async () => {};";
const boundaries = {
  "detect.js": { "../finder/finder.js": finder, "../core/timing.js": timing },
  "recorder.js": {
    "../camera/camera.js": camera,
    "../finder/finder.js": finder,
    "../core/log.js": "export const log = line => globalThis.arrival.lines.push(line);",
    "../photos/visit-photos.js": "export const takePhoto = () => false;",
    "../multivista/visit-stream.js": "export const beginVisitStream = () => null;",
    "./sound-stream.js": "export const streamForRecording = stream => stream;",
  },
  "watch-loop.js": {
    "../camera/camera.js": camera,
    "../camera/zone.js": "export const syncZoneWithOrientation = () => {};",
    "../finder/finder.js": finder,
    "../core/timing.js": timing,
    "../motion/motion.js": "export const measureMotion = () => globalThis.arrival.motion;",
    "../motion/scene-changes.js": `
      export const measureSceneChanges = () => globalThis.arrival.scene;
      export const hadSceneChangeIn = () => globalThis.arrival.sceneChange ?? true, noteSceneLook = () => {};
    `,
    "./look-region.js": "export const chooseLookRegion = () => ({ x: 80, y: 30, w: 480, h: 300 });",
    "../ui/status.js": "export const showBadge = () => {}, showStatus = () => {};",
    "../screens/watch-overlay.js": "export const drawOverlay = () => {};",
    "../screens/watch-eyes.js": "export const gazeAtBox = () => {};",
    "../recording/freeze-monitor.js": "export const watchFrames = () => {};",
    "../recording/segment-policy.js": "export const continueRecording = () => {};",
    "./recording-status.js": "export const watchStatusFor = () => null;",
    "../visits/free-space.js": "export const makeSpaceForRecording = () => {};",
  },
  // The beta near-miss check asks a fake tuned finder. Its load never ends, as a slow first load on a phone.
  "near-miss-check.js": {
    "../finder/finder.js": `
      export const IS_TWO_STEP_ENABLED = true, noteConfirmationLook = () => {}, retireConfirmationFinder = () => {};
      export const currentConfirmationFinder = () => globalThis.arrival.tuned;
      export const loadConfirmationFinder = () => {
        globalThis.arrival.tunedLoads++;
        return new Promise(() => {});
      };
    `,
  },
};

// Override only at the listed callers. The detector and recorder share the real live guard and tracking state.
const hook = `
  const modules = ${JSON.stringify(boundaries)};
  export function resolve(name, context, next) {
    const caller = context.parentURL?.split("#")[0].split("/").pop();
    const code = modules[caller]?.[name];
    if (!code) return next(name, context);
    const source = 'export * from "' + new URL(name, context.parentURL).href + '";\\n' + code;
    return { url: "data:text/javascript," + encodeURIComponent(source), shortCircuit: true };
  }
  export function load(url, context, next) {
    return next(url.includes("watch-loop.js#arrival") ? url.split("#")[0] : url, context);
  }
`;
register("data:text/javascript," + encodeURIComponent(hook));

const { document } = installBrowserFixture();
const create = document.createElement;
document.createElement = (name) => {
  const element = create(name);
  if (name === "canvas") {
    const context = {
      canvas: element,
      drawImage(source, x, y, width, height) { element.whole = width === 640 && height === 360; },
      setTransform() {},
    };
    element.getContext = () => context;
  }
  return element;
};
const get = document.getElementById;
Object.assign(get("camera-video"), { readyState: 2, videoWidth: 640, videoHeight: 360 });
get("camera-badge").classList = { add() {}, remove() {} };
get("setting-min-score").value = "50";
get("setting-skip-pets").checked = true;
get("setting-zone-only").checked = true;
get("setting-motion-sensitivity").value = "60";
get("setting-postroll-seconds").value = "8";
get("setting-start-delay-seconds").value = "0";
const video = { getSettings: () => ({ width: 640, height: 360, frameRate: 30 }) };
globalThis.arrivalStream = { getVideoTracks: () => [video], getAudioTracks: () => [] };
globalThis.MediaRecorder = window.MediaRecorder = class {
  constructor(stream) { this.stream = stream; }
  start() { this.state = "recording"; }
  stop() { this.state = "inactive"; }
};

const activity = await import("../../app/js/state/activity.js");
const device = await import("../../app/js/core/device.js");
const guard = await import("../../app/js/privacy/people-guard.js");
const lock = await import("../../app/js/detection/look-lock.js");
const track = await import("../../app/js/detection/bird-track.js");
const still = await import("../../app/js/detection/still-spots.js");
const recorder = await import("../../app/js/recording/recorder.js");
const { waitForPrivacyLooks } = await import("../../app/js/recording/privacy-review.js");
const { initMotionChangeTimes, initMotionCellBuffers } = await import("../../app/js/motion/motion.js");
const { initMotionFrameReaderState } = await import("../../app/js/motion/frame-reader.js");
const { currentFinderDuty } = await import("../../app/js/watch/finder-duty.js");
const { setZone } = await import("../../app/js/camera/zone.js");
const { noteSpeedStoredAt } = await import("../../app/js/finder/catalog.js");

const quiet = { ratio: 0, outsideChangedCells: 0 };
const movement = { ...quiet, ratio: 0.2 };
const outside = { ...quiet, outsideChangedCells: 10 };
const small = { ...quiet, ratio: 0.001, birdBox: { x: 240, y: 120, w: 80, h: 55 } };
// These passes drive the raw grid: the learned scene (scene-changes.js) is still young, so the loop reads raw motion.
const SCENE = { ready: false };
const bird = (score) => ({ class: "bird", score, bbox: [180, 150, 90, 75] });
const blocker = (kind) => ({ class: kind, score: 0.99, bbox: [5, 10, 75, 300] });
let sequence = 0;

async function watch(t, detect, platform = "Android") {
  const start = 100000 + 20000 * ++sequence;
  let now = start - 2500;
  t.mock.method(Date, "now", () => now);
  t.mock.method(performance, "now", () => now - start + 2500);
  navigator.userAgent = platform;
  device.initDevicePlatform();
  initMotionFrameReaderState();
  initMotionCellBuffers();
  initMotionChangeTimes();
  noteSpeedStoredAt();
  setZone({ x: 0.125, y: 0.08, w: 0.75, h: 0.84 });
  activity.setWatching(true);
  activity.setRecording(false);
  guard.noteBlockersUntil(0);
  guard.resetBlockers();
  guard.setGuardOffUntil(0);
  guard.trimNobodySeenTimes([]);
  guard.trimOutsideMotionTimes([]);
  guard.noteLastNobodySeenAt(now);
  lock.noteLastLookAt(0);
  lock.endLook();
  track.noteBirdPresence(false);
  track.resetBox();
  track.resetSigns();
  track.resetWeakHits();
  still.resetStillSpots();
  const looks = [], lines = [], fixtureErrors = [];
  const state = globalThis.arrival = {
    motion: quiet,
    scene: SCENE,
    lines,
    async infer(input) {
      const elapsed = now - start;
      const pass = { whole: input.whole, at: elapsed, ready: currentFinderDuty().ready() };
      looks.push(pass);
      let answer;
      try {
        answer = await detect(pass, looks.length, step);
      } catch (error) {
        // detectIn catches inference failures. Do not let it hide a broken simulation.
        fixtureErrors.push(error);
        throw error;
      } finally {
        now = start + elapsed + 600;
      }
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
  const { tick, armAt } = await import("../../app/js/watch/watch-loop.js#arrival" + sequence);
  armAt();
  recorder.maintainPrerolls();
  const [standby] = recorder.prerollRecorders;
  assert.ok(standby && standby.clip.started < start);
  t.after(() => {
    activity.setRecording(false);
    activity.setWatching(false);
    recorder.resetRecorders();
    globalThis.switchArrivalStream(globalThis.arrivalStream);
    delete globalThis.arrival;
    assert.deepEqual(fixtureErrors, []);
  });

  async function step(elapsed, motion = quiet) {
    assert.ok(start + elapsed >= now, "the fake camera cannot rewind");
    now = start + elapsed;
    state.motion = motion;
    await tick();
  }

  async function primeMotion() {
    // A tick can see motion while the previous look owns the finder. The next quiet crop has no mirrored retries.
    lock.noteLookStartedAt(start - 500);
    lock.beginLoopLook();
    try {
      await step(-250, movement);
    } finally {
      lock.endLook();
    }
    assert.equal(looks.length, 0);
  }

  function assertAdopted() {
    assert.equal(activity.recording, true, JSON.stringify(looks));
    assert.equal(recorder.visitRecorder, standby, "keep the encoder that saw the approach");
    assert.equal(standby.isVisit, true);
    assert.equal(standby.clip.started, start - 2500);
    assert.ok(standby.clip.arrivedAt > start);
    assert.ok(lines.some((line) => /video starts.*preroll [1-9]/.test(line)), JSON.stringify(lines));
  }
  return { start, step, primeMotion, standby, looks, lines, assertAdopted };
}

for (const platform of ["Android", "iPhone"]) {
  test(platform + " confirms two 40% crops within 2 s despite a 600 ms finder budget", async (t) => {
    const f = await watch(t, (pass) => pass.whole ? [] : [bird(0.4)], platform);
    await f.primeMotion();
    await f.step(0);
    assert.equal(track.weakHits, 1);
    assert.equal(activity.recording, false);
    await f.step(750);
    f.assertAdopted();
    assert.ok(f.standby.clip.arrivedAt - f.start <= 2000);
    assert.deepEqual(f.looks.filter((p) => !p.whole).map((p) => [p.at, p.ready]), [[0, true], [750, false]]);
  });
}

test("an empty privacy-first whole picture preserves a weak crop until the next bird look", async (t) => {
  const f = await watch(t, (pass) => pass.whole ? [] : [bird(0.4)]);
  await f.primeMotion();
  await f.step(0);
  await f.step(750, outside);
  assert.deepEqual(f.looks.map((p) => p.whole), [false, true]);
  assert.equal(track.weakHits, 1);
  assert.equal(activity.recording, false);
  await f.step(1500);
  f.assertAdopted();
});

test("a box that keeps scoring just under the line gets one look outside the budget, aimed at it", async (t) => {
  const f = await watch(t, (pass) => pass.whole ? [] : [bird(0.27)]);
  await f.primeMotion();
  const early = [];
  let seen = 0;
  for (let ms = 0; ms <= 9000; ms += 250) {
    await f.step(Math.max(ms, Date.now() - f.start));
    if (f.looks.length === seen) continue;
    // The first pass of a look carries the budget's state when the look began.
    const first = f.looks[seen];
    seen = f.looks.length;
    if (!first.ready && !first.whole) early.push({ ...track.lookRegion });
  }
  assert.equal(activity.recording, false);
  assert.equal(early.length, 1, JSON.stringify(early));
  const [region] = early;
  const box = track.nearMissBox;
  assert.ok(box, "the near miss is still the box under watch");
  assert.notDeepEqual(region, { x: 80, y: 30, w: 480, h: 300 }, "not the next sweep region");
  assert.ok(region.x <= box.x && region.y <= box.y && region.x + region.w >= box.x + box.w && region.y + region.h >= box.y + box.h);
});

test("a protected weak hit cannot combine with a new crop after a three-second gap", async (t) => {
  const f = await watch(t, (pass) => pass.whole ? [] : [bird(0.4)]);
  await f.primeMotion();
  await f.step(0);
  await f.step(750, outside);
  assert.equal(track.weakHits, 1);
  await f.step(3750);
  assert.equal(activity.recording, false);
  assert.equal(track.weakHits, 1);
  assert.equal(f.looks.filter((p) => !p.whole).length, 2);
  assert.ok(!f.standby.isVisit);
});

test("a second clean full look covers outside motion during verification and preserves the approach", async (t) => {
  const f = await watch(t, async (pass, n, step) => {
    if (!pass.whole) return [bird(0.9)];
    if (n === 2) await step(pass.at + 250, outside);
    return [];
  });
  await f.step(0, outside);
  assert.deepEqual(f.looks.map((p) => p.whole), [false, true, true]);
  assert.deepEqual(guard.outsideMotionTimes, [f.start, f.start + 850]);
  assert.deepEqual(guard.nobodySeenTimes, [f.start + 600, f.start + 1200]);
  f.assertAdopted();
});

test("one clean check is enough if no new motion arrives during verification", async (t) => {
  const f = await watch(t, (pass) => pass.whole ? [] : [bird(0.9)]);
  await f.step(0, outside);
  assert.deepEqual(f.looks.map((p) => p.whole), [false, true]);
  f.assertAdopted();
});

test("never loop or adopt an uncovered standby when movement continues through both full checks", async (t) => {
  const f = await watch(t, async (pass, n, step) => {
    if (!pass.whole) return [bird(0.9)];
    if (n <= 3) await step(pass.at + 250, outside);
    return [];
  });
  await f.step(0, outside);
  assert.deepEqual(f.looks.map((p) => p.whole), [false, true, true]);
  assert.ok(guard.outsideMotionTimes.at(-1) > guard.nobodySeenTimes.at(-1));
  assert.ok(!f.standby.isVisit);
  if (activity.recording) assert.ok(recorder.visitRecorder.clip.started > guard.outsideMotionTimes.at(-1));
});

test("a failed second whole-picture check cannot authorize the standby or a fallback recorder", async (t) => {
  const f = await watch(t, async (pass, n, step) => {
    if (!pass.whole) return [bird(0.9)];
    if (n === 2) {
      await step(pass.at + 250, outside);
      return [];
    }
    return new Error("synthetic inference failure");
  });
  await f.step(0, outside);
  assert.deepEqual(f.looks.map((p) => p.whole), [false, true, true]);
  assert.equal(await waitForPrivacyLooks(f.standby.clip), false);
  assert.ok(!f.standby.isVisit);
  assert.equal(activity.recording, false);
  assert.ok(!f.lines.some((line) => line.includes("video starts")));
});

for (const changedLook of [1, 2]) {
  test("replacing the camera during verification " + changedLook + " invalidates the old view", async (t) => {
    const f = await watch(t, async (pass, n, step) => {
      if (!pass.whole) return [bird(0.9)];
      if (n === 2) await step(pass.at + 250, outside);
      if (n === changedLook + 1) globalThis.switchArrivalStream({ ...globalThis.arrivalStream });
      return [];
    });
    await f.step(0, outside);
    assert.equal(f.looks.length, changedLook + 1);
    assert.equal(track.weakHits, 0);
    assert.equal(activity.recording, false);
    assert.ok(!f.standby.isVisit);
    assert.ok(!f.lines.some((line) => line.includes("video starts")));
  });
}

for (const kind of ["person", "dog"]) {
  for (const blockedLook of [1, 2]) {
    test(kind + " during verification " + blockedLook + " prevents adoption despite motion and a bird", async (t) => {
      const f = await watch(t, async (pass, n, step) => {
        if (!pass.whole) return [bird(0.9)];
        if (n === 2) await step(pass.at + 250, outside);
        return n === blockedLook + 1 ? [bird(0.9), blocker(kind)] : [];
      });
      await f.step(0, outside);
      assert.equal(f.looks.length, 1 + blockedLook);
      assert.equal(guard.isGuardActive(), true);
      assert.equal(f.standby.clip.hasBlocker, true);
      assert.equal(await waitForPrivacyLooks(f.standby.clip), false);
      assert.equal(activity.recording, false);
      assert.ok(!f.standby.isVisit);
      assert.ok(!f.lines.some((line) => line.includes("video starts")));
    });
  }
}

test("a 57% perched bird with raw local motion starts in at most two crops", async (t) => {
  const f = await watch(t, (pass) => pass.whole ? [] : [bird(0.57)]);
  await f.step(0, small);
  if (!activity.recording) await f.step(1250, small);
  f.assertAdopted();
  assert.ok(f.looks.filter((p) => !p.whole).length <= 2);
});

test("a 57% box alone cannot refresh motion or start a stationary visit", async (t) => {
  const f = await watch(t, (pass) => pass.whole ? [] : [bird(0.57)]);
  await f.step(0);
  await f.step(1250);
  assert.equal(f.looks.length, 2);
  assert.equal(activity.recording, false);
  assert.ok(!f.standby.isVisit);
});

test("wind on the raw grid cannot start a 57% box where the learned scene saw nothing new; a change there can", async (t) => {
  const f = await watch(t, (pass) => (pass.whole ? [] : [bird(0.57)]));
  Object.assign(globalThis.arrival, { scene: { ...SCENE, ready: true, ratio: 0, outsideCells: 0 }, sceneChange: false });
  // The box keeps its weak-hit looks, but no number of them starts a visit without a change around it.
  for (let ms = 0; ms <= 4000; ms += 250) await f.step(Math.max(ms, Date.now() - f.start), small);
  assert.ok(f.looks.filter((p) => !p.whole).length >= 3);
  assert.equal(activity.recording, false);
  globalThis.arrival.sceneChange = true;
  for (let ms = 4250; ms <= 8000 && !activity.recording; ms += 250)
    await f.step(Math.max(ms, Date.now() - f.start), small);
  assert.equal(activity.recording, true);
});

// The beta near-miss check (near-miss-check.js): a box COCO-SSD scores too low to record gets one tuned-finder look.
const tunedLooksAt = (rawScore) => ({
  inputSize: 480,
  birdThreshold: 0.85,
  async detect() {
    globalThis.arrival.tunedLooks.push(Date.now());
    return [{ class: "bird", score: rawScore, bbox: [0, 0, 120, 120] }];
  },
});

async function watchNearMiss(t, { on, rawScore, platform }) {
  const f = await watch(t, (pass) => (pass.whole ? [] : [bird(0.27)]), platform);
  Object.assign(globalThis.arrival, {
    tuned: rawScore == null ? null : tunedLooksAt(rawScore),
    tunedLooks: [],
    tunedLoads: 0,
  });
  get("setting-near-miss-check").checked = on;
  t.after(() => (get("setting-near-miss-check").checked = false));
  // Keep the box moving a little, as a perched bird does, so the still-picture rule never applies.
  f.walk = async (untilMs, motion = small) => {
    for (let ms = Date.now() - f.start + 250; ms <= untilMs; ms += 250)
      await f.step(Math.max(ms, Date.now() - f.start), motion);
  };
  return f;
}

test("with the beta check off, a near miss never reaches the tuned finder", async (t) => {
  const f = await watchNearMiss(t, { on: false, rawScore: 0.95 });
  await f.primeMotion();
  await f.step(0, small);
  await f.walk(9000);
  assert.equal(activity.recording, false);
  assert.deepEqual([globalThis.arrival.tunedLooks.length, globalThis.arrival.tunedLoads], [0, 0]);
});

for (const platform of ["Android", "iPhone"]) {
  test(platform + ": a 27% near miss that the tuned finder sees as a bird starts the visit at once", async (t) => {
    const f = await watchNearMiss(t, { on: true, rawScore: 0.95, platform });
    await f.primeMotion();
    await f.step(0, small);
    f.assertAdopted();
    assert.equal(globalThis.arrival.tunedLooks.length, 1);
    // No check while the visit records.
    await f.walk(6000);
    assert.equal(globalThis.arrival.tunedLooks.length, 1);
  });
}

test("a near miss the tuned finder rejects records nothing and is looked at once every 3 s at most", async (t) => {
  const f = await watchNearMiss(t, { on: true, rawScore: 0.3 });
  await f.primeMotion();
  await f.step(0, small);
  await f.walk(9000);
  assert.equal(activity.recording, false);
  assert.ok(!f.standby.isVisit);
  const looks = globalThis.arrival.tunedLooks;
  assert.ok(looks.length >= 2, JSON.stringify(looks));
  for (let i = 1; i < looks.length; i++) assert.ok(looks[i] - looks[i - 1] >= 3000, JSON.stringify(looks));
});

test("while the tuned finder loads, the near miss is not checked and COCO-SSD keeps looking", async (t) => {
  const f = await watchNearMiss(t, { on: true, rawScore: null });
  await f.primeMotion();
  await f.step(0, small);
  await f.walk(6000);
  assert.equal(activity.recording, false);
  assert.ok(globalThis.arrival.tunedLoads >= 1);
  assert.ok(f.looks.filter((p) => !p.whole && p.at > 3000).length >= 2, JSON.stringify(f.looks));
});

test("a near miss in a still picture gets no tuned look, as a COCO-SSD box there would not record", async (t) => {
  const f = await watchNearMiss(t, { on: true, rawScore: 0.95 });
  await f.step(0);
  await f.step(1250);
  assert.equal(activity.recording, false);
  assert.equal(globalThis.arrival.tunedLooks.length, 0);
});
