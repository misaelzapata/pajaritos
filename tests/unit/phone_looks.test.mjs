// Camera ticks continue through empty motion, darkness and a finder busy with the previous picture.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const { document } = installBrowserFixture();
const { createPhoneLooks } = await import("../../app/js/watch/phone-looks.js");
const { currentFinderDuty } = await import("../../app/js/watch/finder-duty.js");
const { initDevicePlatform } = await import("../../app/js/core/device.js");
const activity = await import("../../app/js/state/activity.js");
const lock = await import("../../app/js/detection/look-lock.js");
const track = await import("../../app/js/detection/bird-track.js");
const guard = await import("../../app/js/privacy/people-guard.js");
const recorder = await import("../../app/js/recording/recorder.js");
const grid = await import("../../app/js/motion/motion.js");
const { initMotionFrameReaderState } = await import("../../app/js/motion/frame-reader.js");
const { setZone } = await import("../../app/js/camera/zone.js");

const night = new Date(2026, 0, 15, 22).getTime();
const moving = { ratio: 0.005, birdBox: { x: 100, y: 200, w: 100, h: 100 } };
// A learned yard (scene-changes.js) with nothing new, and the same yard with a bird-sized change no look has covered.
const learnedYard = { ready: true, ratio: 0, outsideCells: 0, candidate: null, border: null };
const newChange = { ...learnedYard, ratio: 0.002, candidate: { x: 600, y: 225, w: 60, h: 45 }, candidateFresh: true };

test("a bright cell outside the feeder or a gradual dawn wakes a dark grid without a motion box", () => {
  grid.initMotionChangeTimes();
  grid.initMotionCellBuffers();
  grid.resetMotionBackground();
  setZone({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
  const pixels = new Uint8ClampedArray(64 * 48 * 4).fill(1);
  assert.ok(!grid.measureMotion(pixels, true).dark);
  assert.ok(grid.measureMotion(pixels, true).dark);
  assert.ok(!grid.measureMotion(pixels).dark);
  pixels.fill(40, 0, 3);
  const corner = grid.measureMotion(pixels, true);
  assert.equal(corner.dark, false);
  assert.equal(corner.ratio, 0);
  assert.equal(corner.outsideChangedCells, 1);
  const dawn = grid.measureMotion(pixels.fill(2), true);
  assert.equal(dawn.dark, false);
  assert.equal(dawn.ratio, 0);
  assert.equal(dawn.birdBox, null);
  setZone(null);
});

test("the dark pause needs sustained darkness at night, checks periodically and remembers a one-tick flash", () => {
  const pacing = createPhoneLooks();
  const dark = { dark: true, ratio: 0 };
  assert.equal(pacing.update(night, dark, true), false);
  assert.equal(pacing.update(night + 9750, dark, true), false);
  assert.equal(pacing.update(night + 10000, dark, true), true);
  assert.equal(pacing.due(14750, true), false);
  assert.equal(pacing.due(15000, true), true);
  pacing.started();
  assert.equal(pacing.update(night + 15250, { dark: false }, true), false);
  pacing.update(night + 15500, dark, true);
  assert.equal(pacing.due(500, false), true);
  pacing.started();
  assert.equal(pacing.due(250, false), false);
  assert.equal(pacing.update(night + 8 * 3600000, dark, true), false);
});

// Exercise the real watch loop. Only the camera, detector, encoders and screen are synthetic.
async function watch(t, userAgent, start, motion, options = {}) {
  navigator.userAgent = userAgent;
  initDevicePlatform();
  grid.initMotionCellBuffers();
  initMotionFrameReaderState();
  activity.setWatching(true);
  activity.setRecording(false);
  const delay = document.getElementById("setting-start-delay-seconds");
  const previousDelay = delay.value;
  delay.value = String(options.delay || 0);
  activity.setCameraIssue(options.issue || null);
  recorder.setOutOfSpace(!!options.full);
  guard.resetBlockers();
  if (options.blocker) guard.addBlocker({ name: options.blocker, t: start });
  guard.noteBlockersUntil(options.blocker ? start + 1000 : 0);
  globalThis.badgeChanges = [];
  globalThis.watchChanges = [];
  globalThis.shown = "";
  t.after(() => {
    delete globalThis.badgeChanges;
    delete globalThis.watchChanges;
    delete globalThis.shown;
    delay.value = previousDelay;
    activity.setCameraIssue(null);
    recorder.setOutOfSpace(false);
    guard.resetBlockers();
    guard.noteBlockersUntil(0);
  });
  guard.trimOutsideMotionTimes([]);
  guard.noteLastNobodySeenAt(start);
  t.after(() => recorder.releasePrerolls());
  track.noteBirdPresence(false);
  track.resetSigns();
  track.resetWeakHits();
  lock.noteLastLookAt(0);
  document.getElementById("setting-motion-sensitivity").value = "60";
  let at = start;
  const previous = currentFinderDuty();
  t.mock.method(performance, "now", () => at - start);
  globalThis.checks = [];
  t.mock.method(Date, "now", () => at);
  const watchUrl = new URL("../../app/js/watch/watch-loop.js", import.meta.url);
  const overrides = {
    "../camera/camera.js": "export const isCameraRunning = () => true, cameraVideo = {readyState: 2};",
    "../camera/zone.js": "export const syncZoneWithOrientation = () => {};",
    "../finder/finder.js": "export const finder = {id: 'tuned', inputSize: 480}, lookMs = 858;",
    "../motion/motion.js": "export const measureMotion = () => globalThis.phoneMotion;",
    "../motion/scene-changes.js": `
      export const measureSceneChanges = () => globalThis.phoneScene ?? { ready: false };
      export const hadSceneChangeIn = () => true, noteSceneLook = () => {};
    `,
    "../detection/detect.js":
      "export function detectIn(region, retry, keep, outcome) { checks.push(region); outcome.completed = true; return null; }",
    "../recording/recorder.js": "export const maintainPrerolls = () => { globalThis.standbyAt = Date.now(); };",
    "../recording/segment-policy.js": "export const continueRecording = () => {};",
    "../ui/status.js":
      "export const showBadge = (text) => globalThis.badgeChanges.push(text), showStatus = (id, values) => {globalThis.shown = id; globalThis.watchChanges.push([id,values?.n]);};",
    "../i18n/text-bindings.js": "export const textIdOf = () => globalThis.shown;",
    "../core/env.js": "export const IS_MULTIVISTA = " + !!options.paired + ";",
    "../screens/watch-overlay.js": "export const drawOverlay = () => {};",
    "../screens/watch-eyes.js": "export const gazeAtBox = () => {};",
    "./recording-status.js": "export const watchStatusFor = () => null;",
    "../visits/free-space.js": "export const makeSpaceForRecording = () => {};",
  };
  if (options.battery) overrides["../core/device.js"] = "export const battery = " + JSON.stringify(options.battery) + ";";
  globalThis.phoneMotion = motion;
  globalThis.phoneScene = options.scene;
  t.after(() => {
    delete globalThis.checks;
    delete globalThis.phoneMotion;
    delete globalThis.phoneScene;
    delete globalThis.standbyAt;
  });
  const source = readFileSync(watchUrl, "utf8").replace(/(from\s+["'])([^"']+)(["'])/g, (_, before, path, after) => {
    const url = new URL(path, watchUrl).href;
    if (!overrides[path]) return before + url + after;
    const code = `export * from "${url}";\n${overrides[path]}`;
    return before + "data:text/javascript," + encodeURIComponent(code) + after;
  });
  const { tick, armAt } = await import("data:text/javascript," + encodeURIComponent(source) + "#" + userAgent + start);
  armAt(options.source);
  const finderDuty = currentFinderDuty();
  assert.notEqual(finderDuty, previous);
  return async (elapsedMs, picture = motion, scene = options.scene) => {
    at = start + elapsedMs;
    globalThis.phoneMotion = picture;
    globalThis.phoneScene = scene;
    await tick();
    return lock.lastLookAt - start;
  };
}

for (const [name, options, label] of [
  ["watching", {}, "status.watching"],
  ["countdown", { delay: 3 }, { messageId: "status.startsInS", values: { n: 3 } }],
  ["waiting for a busy camera", { issue: "busy" }, null],
  ["hidden camera", { issue: "hidden" }, null],
  ["out of space", { full: true }, "status.noSpaceSaveYourVideos"],
  ["person", { blocker: "person" }, "status.aPersonIsHereNotRecording"],
  ["pet", { blocker: "dog" }, "status.aPetIsHereNotRecording"],
]) {
  test("the first live badge reflects " + name + " before any detector tick", async (t) => {
    const step = await watch(t, "iPhone", night, { ratio: 0, dark: false }, options);
    assert.deepEqual(globalThis.badgeChanges, label ? [label] : []);
    assert.deepEqual(globalThis.checks, []);
    assert.equal(activity.recording, false);
    if (options.delay) {
      await step(1001);
      assert.deepEqual(globalThis.badgeChanges.at(-1), { messageId: "status.startsInS", values: { n: 2 } });
      assert.deepEqual(globalThis.checks, []);
    }
  });
}

for (const [name, platform, start, pauses] of [
  ["night", "iPhone", night, true],
  ["day", "iPhone", night + 12 * 3600000, false],
  ["other phone", "Android", night, false],
]) {
  test(`watch loop in the dark on ${platform} (${name})`, async (t) => {
    const step = await watch(t, platform, start, { ratio: 0, dark: true });
    const clip = { chunks: [1] };
    recorder.prerollRecorders.push({ clip, state: "inactive" });
    for (let ms = 0; ms <= 23750; ms += 250) await step(ms);
    assert.deepEqual(clip.chunks, pauses ? [] : [1]);
    assert.equal(globalThis.standbyAt - start, pauses ? 9750 : 23750);
    assert.equal(await step(24000), pauses ? 24000 : 22500);
    assert.equal(await step(24250, { ratio: 0, dark: false }), pauses ? 24250 : 22500);
    assert.equal(globalThis.standbyAt - start, 24250);
  });
}

for (const platform of ["Android", "iPhone", "Desktop"]) {
  test(`actual finder time spaces moving looks on ${platform}`, async (t) => {
    const step = await watch(t, platform, night + 11 * 3600000, moving);
    assert.equal(await step(0), 0);
    const finderDuty = currentFinderDuty();
    const finish = finderDuty.start();
    lock.beginLoopLook();
    await step(858);
    finish();
    lock.endLook();
    assert.equal(await step(1000), 0);
    assert.equal(await step(1715), 0);
    assert.equal(await step(1750), 1750);
  });
}

test("an overdue whole picture gets priority over a tracking delay", async (t) => {
  const start = night + 10 * 3600000;
  const step = await watch(t, "Android", start, moving);
  document.getElementById("setting-postroll-seconds").value = "60";
  track.noteLastSeenAt();
  activity.setRecording(true);
  t.after(() => activity.setRecording(false));
  assert.equal(await step(0), 0);
  track.noteBirdPresence(true);
  assert.equal(await step(1750), 0);
  assert.equal(await step(2000), 0);
  assert.equal(await step(2250), 2250);
  assert.deepEqual(globalThis.checks.at(-1), { x: 0, y: 0, w: 1920, h: 1080 });
  assert.equal(globalThis.checks.length, 3);
});

test("an active guard never enters the dark pause and never slows a movement check", async (t) => {
  const start = night + 3600000;
  const step = await watch(t, "iPhone", start, { ratio: 0, dark: true });
  guard.noteBlockersUntil(start + 30000);
  for (let ms = 0; ms <= 20000; ms += 250) await step(ms);
  assert.equal(await step(20250), 20250);
  for (const ms of [21250, 22250, 23250, 24250]) assert.equal(await step(ms, moving), ms);
});

test("recording keeps its two-second iPhone interval even in sustained darkness", async (t) => {
  const start = night + 2 * 3600000;
  const step = await watch(t, "iPhone", start, { ratio: 0, dark: true });
  document.getElementById("setting-postroll-seconds").value = "60";
  track.noteLastSeenAt();
  activity.setRecording(true);
  t.after(() => activity.setRecording(false));
  for (let ms = 0; ms <= 21000; ms += 250) assert.equal(await step(ms), Math.floor(ms / 2250) * 2250);
  assert.equal(globalThis.standbyAt - start, 21000);
});

test("one brighter picture during a locked night look wakes on release even with finder debt", async (t) => {
  const step = await watch(t, "iPhone", night + 3 * 3600000, { ratio: 0, dark: true });
  for (let ms = 0; ms <= 24000; ms += 250) await step(ms);
  const finish = currentFinderDuty().start();
  lock.beginLoopLook();
  t.after(() => lock.endLook());
  assert.equal(await step(24250, { ratio: 0, dark: false }), 24000);
  assert.equal(globalThis.standbyAt - night - 3 * 3600000, 24250);
  assert.equal(await step(24750), 24000);
  finish();
  lock.endLook();
  assert.equal(currentFinderDuty().ready(), false);
  assert.equal(await step(25000), 25000);
});

function motionGrid() {
  grid.initMotionChangeTimes();
  grid.initMotionCellBuffers();
  grid.resetMotionBackground();
  const pixels = new Uint8ClampedArray(64 * 48 * 4).fill(128);
  grid.measureMotion(pixels);
  return (cells, value = 255) => {
    pixels.fill(128);
    for (const cell of cells) pixels.fill(value, cell * 4, cell * 4 + 3);
    return grid.measureMotion(pixels);
  };
}

test("a learned yard ignores the raw grid's flicker; a new change is looked at once, then at the motion pace", async (t) => {
  const step = await watch(t, "Android", night + 14 * 3600000, moving, { scene: learnedYard });
  assert.equal(await step(0), 0);
  for (let ms = 250; ms <= 14000; ms += 250) assert.equal(await step(ms), 0);
  assert.equal(await step(14250, moving, newChange), 14250);
  assert.equal(await step(14500, moving, { ...newChange, candidateFresh: false }), 14250);
  assert.equal(await step(15000, moving, { ...newChange, candidateFresh: false }), 15000);
  assert.equal(globalThis.checks.length, 3);
});

test("an empty tiny patch cannot suppress an outside privacy check", async (t) => {
  const sample = motionGrid();
  const step = await watch(t, "iPhone", night + 13 * 3600000, { ratio: 0 });
  const cells = [0, 1, 2, 3];
  sample(cells);
  assert.equal(await step(0, sample(cells)), 0);
  recorder.prerollRecorders.push({ clip: { chunks: [] }, state: "inactive" });
  assert.equal(await step(750, { ...sample(cells), outsideChangedCells: 8 }), 750);
  assert.deepEqual(globalThis.checks.at(-1), { x: 0, y: 0, w: 1920, h: 1080 });
});

for (const platform of ["Android", "iPhone", "Desktop"]) {
  test(`the first local arrival on ${platform} can advance one look and pays for it afterwards`, async (t) => {
    const step = await watch(t, platform, night + 15 * 3600000, { ratio: 0 });
    assert.equal(await step(0), 0);
    const duty = currentFinderDuty();
    const idleDone = duty.start();
    lock.beginLoopLook();
    t.after(() => lock.endLook());
    assert.equal(await step(500, moving), 0);
    assert.equal(await step(720, moving), 0);
    idleDone();
    lock.endLook();
    assert.equal(duty.ready(), false);
    assert.equal(await step(750, moving), 750);
    const firstDone = duty.start();
    lock.beginLoopLook();
    await step(1470, moving);
    firstDone();
    lock.endLook();
    // Two 720 ms calls at 50% duty cost 2880 ms, even with a short gap in the motion.
    assert.equal(await step(1500), 750);
    assert.equal(await step(1750, moving), 750);
    assert.equal(await step(2879, moving), 750);
    assert.equal(await step(2880, moving), 2880);
    assert.equal(globalThis.checks.length, 3);
  });
}

test("a pending privacy check owns the first local opportunity", async (t) => {
  const step = await watch(t, "Android", night + 16 * 3600000, { ratio: 0 });
  await step(0);
  const finish = currentFinderDuty().start();
  await step(720);
  finish();
  recorder.prerollRecorders.push({ clip: { chunks: [] }, state: "inactive" });
  assert.equal(await step(750, { ...moving, outsideChangedCells: 8 }), 750);
  assert.equal(globalThis.checks.length, 2);
  assert.deepEqual(globalThis.checks.at(-1), { x: 0, y: 0, w: 1920, h: 1080 });
});

test("new local motion during recording still waits for the finder budget", async (t) => {
  const step = await watch(t, "Android", night + 17 * 3600000, { ratio: 0 });
  document.getElementById("setting-postroll-seconds").value = "60";
  track.noteLastSeenAt();
  activity.setRecording(true);
  t.after(() => activity.setRecording(false));
  await step(0);
  const finish = currentFinderDuty().start();
  await step(950);
  finish();
  assert.equal(await step(1750, moving), 0);
  assert.equal(await step(1900, moving), 1900);
});

test("new local motion during an iPhone recording waits for the two-second pace", async (t) => {
  const step = await watch(t, "iPhone", night + 17 * 3600000, { ratio: 0 });
  document.getElementById("setting-postroll-seconds").value = "60";
  track.noteLastSeenAt();
  activity.setRecording(true);
  t.after(() => activity.setRecording(false));
  await step(0);
  const finish = currentFinderDuty().start();
  await step(950);
  finish();
  assert.equal(await step(1750, moving), 0);
  assert.equal(await step(1900, moving), 0);
  assert.equal(await step(2250, moving), 2250);
});

test("an advanced crop covers motion across a block boundary without changing its scale", async (t) => {
  const step = await watch(t, "Android", night + 18 * 3600000, { ratio: 0 });
  const sample = motionGrid();
  const cells = Array.from({ length: 8 }, (_, i) => 14 * 64 + 19 + i);
  await step(0);
  const finish = currentFinderDuty().start();
  lock.beginLoopLook();
  t.after(() => lock.endLook());
  await step(1000, sample(cells));
  await step(1260, sample(cells));
  finish();
  lock.endLook();
  // The last three cells are in a new block and normally fall partly outside the 384 px crop.
  const motion = sample(cells);
  assert.deepEqual(motion.birdBox, { x: 480, y: 180, w: 240, h: 180 });
  assert.equal(await step(1500, motion), 1500);
  assert.deepEqual(globalThis.checks.at(-1), { x: 426, y: 78, w: 384, h: 384 });
  // The ordinary look keeps its original region.
  assert.equal(await step(2750, motion), 2750);
  assert.deepEqual(globalThis.checks.at(-1), { x: 408, y: 78, w: 384, h: 384 });
});

test("a shifted crop stays on screen and ignores changes too far apart to fit", () => {
  const sample = motionGrid();
  const crop = { x: 128, y: 80, w: 384, h: 384 };
  sample([0, 1]);
  assert.deepEqual(grid.includeLocalMotion(crop), { ...crop, x: 0, y: 0 });
  sample([3070, 3071]);
  assert.deepEqual(grid.includeLocalMotion(crop), { ...crop, x: 1536, y: 696 });
  sample([0, 3071]);
  assert.deepEqual(grid.includeLocalMotion(crop), crop);
});

for (const [source, paired, countdown] of [
  ["tap", true, true],
  ["join", true, true],
  ["resume", true, false],
  ["unverified-resume", true, true],
  ["resume", false, true],
]) {
  test("the delay is kept after " + source + ", paired " + paired + ", unless resuming hands-free", async (t) => {
    const step = await watch(t, "iPhone", night, moving, { source, paired, delay: 3 });
    await step(250);
    if (!countdown) {
      assert.deepEqual(globalThis.watchChanges, []);
      assert.equal(globalThis.checks.length, 1);
      return;
    }
    assert.deepEqual(globalThis.checks, []);
    assert.deepEqual(globalThis.watchChanges, [["status.startsInS", 3]]);
    for (let i = 500; i < 3000; i += 250) await step(i);
    assert.deepEqual(globalThis.checks, []);
    await step(3000);
    assert.deepEqual(globalThis.watchChanges, [
      ["status.startsInS", 3],
      ["status.startsInS", 2],
      ["status.startsInS", 1],
      ["status.watchingWaitingForBirds", undefined],
    ]);
    assert.equal(globalThis.checks.length, 1);
  });
}

for (const [platform, battery] of [
  ["Android", { charging: false, level: 0.65 }],
  ["iPhone", { charging: false, level: 0.65 }],
  ["Android", { charging: true, level: 0.2 }],
  ["Desktop", null],
]) {
  test(`a still, learned yard on ${platform} (${JSON.stringify(battery)}) keeps the motion tick, looks every 15 s and wakes on the first arrival`, async (t) => {
    const start = night + 15 * 3600000;
    const step = await watch(t, platform, start, { ratio: 0 }, { battery, scene: learnedYard });
    const at = [];
    for (let ms = 0; ms < 60000; ms += 250) {
      if ((await step(ms)) === ms) at.push(ms);
      assert.equal(globalThis.standbyAt, start + ms);
    }
    assert.deepEqual(at, [0, 15250, 30500, 45750]);
    assert.equal(await step(60000, moving, newChange), 60000);
  });
}

for (const [label, platform, battery] of [
  ["on power", "Android", { charging: true, level: 0.2 }],
  ["unknown charge state", "iPhone", { level: 0.6 }],
  ["no battery API", "Android", null],
  ["laptop", "Desktop", { charging: false, level: 0.5 }],
]) {
  test("unchanged idle interval for " + label, async (t) => {
    const step = await watch(t, platform, night + 15 * 3600000, { ratio: 0 }, { battery });
    assert.equal(await step(0), 0);
    assert.equal(await step(2000), 0);
    assert.equal(await step(2250), 2250);
  });
}

test("a change outside the zone does not wait for the safety interval of a learned yard", async (t) => {
  const start = night + 15 * 3600000;
  const step = await watch(t, "Android", start, { ratio: 0 }, { scene: learnedYard });
  assert.equal(await step(0), 0);
  recorder.prerollRecorders.push({ clip: { chunks: [] }, state: "inactive" });
  assert.equal(await step(2250, { ratio: 0, outsideChangedCells: 8 }, { ...learnedYard, outsideCells: 8 }), 2250);
  assert.deepEqual(globalThis.checks.at(-1), { x: 0, y: 0, w: 1920, h: 1080 });
  assert.equal(await step(4500, { ratio: 0, outsideChangedCells: 30 }), 2250, "the raw grid's wind outside is learned");
});
