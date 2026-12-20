// Real detectIn orchestration applies privacy to initial, mirrored, closer and faint retry detections.
// Inference results and canvas drawing are synthetic; guard policy, recorder reviews and privacy state are real.
import assert from "node:assert/strict";
import { createHook } from "node:async_hooks";
import { readFileSync } from "node:fs";
import { after, beforeEach, test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const { document } = installBrowserFixture();
const createElement = document.createElement;
document.createElement = (...args) => {
  const element = createElement(...args);
  if (args[0] === "canvas") {
    const context = { canvas: element, drawImage() {}, setTransform() {}, save() {}, restore() {}, rotate() {} };
    element.width = element.height = 0;
    element.getContext = () => context;
  }
  return element;
};
Object.assign(document.getElementById("camera-video"), { videoWidth: 640, videoHeight: 360 });

// Imported app modules use native MessageChannels for page yields; close their ports after the test file finishes.
const ports = new Set();
const lifecycle = createHook({
  init(id, type, parent, resource) {
    if (type === "MESSAGEPORT") ports.add(resource);
  },
});
lifecycle.enable();
const env = await import("../../app/js/core/env.js");
const guard = await import("../../app/js/privacy/people-guard.js");
const fixed = await import("../../app/js/privacy/fixed-objects.js");
const marks = await import("../../app/js/privacy/marked-spots.js");
const still = await import("../../app/js/detection/still-spots.js");
const recorder = await import("../../app/js/recording/recorder.js");
const activity = await import("../../app/js/state/activity.js");
const arrival = await import("../../app/js/camera/arrival-frame.js");
const zone = await import("../../app/js/camera/zone.js");
const timing = await import("../../app/js/core/timing.js");
const catalog = await import("../../app/js/finder/catalog.js");
const motion = await import("../../app/js/motion/motion.js");
const { waitForPrivacyLooks } = await import("../../app/js/recording/privacy-review.js");
lifecycle.disable();
timing.initPageYield();
after(() => {
  for (const port of ports) port.close();
});

const sourceUrl = new URL("../../app/js/detection/detect.js", import.meta.url);
const source = readFileSync(sourceUrl, "utf8");
const WHOLE = { x: 0, y: 0, w: 640, h: 360 };
const CROP = { x: 0, y: 0, w: 480, h: 300 };
const bird = (score) => ({ class: "bird", score, bbox: [180, 150, 90, 75] });
const blocker = (kind = "person") => ({ class: kind, score: 0.99, bbox: [15, 20, 90, 320] });
let fixtureId = 0;
let now = 100000;

beforeEach((t) => {
  now += 10000;
  t.mock.method(Date, "now", () => now);
  catalog.noteSpeedStoredAt();
  motion.initMotionChangeTimes();
  location.hostname = "pajaritos.app";
  location.search = location.hash = "";
  env.initPrivateHost();
  env.initMultivistaMode();
  activity.setRecording(false);
  activity.setWatching(false);
  recorder.prerollRecorders.splice(0);
  document.getElementById("setting-min-score").value = "50";
  document.getElementById("setting-skip-pets").checked = true;
  document.getElementById("setting-zone-only").checked = true;
  guard.noteBlockersUntil(0);
  guard.setGuardOffUntil(0);
  guard.resetBlockers();
  guard.notePersonFreeLookAt(0);
  guard.noteLastNobodySeenAt(0);
  guard.trimNobodySeenTimes([]);
  guard.trimOutsideMotionTimes([]);
  fixed.resetFixedObjects();
  fixed.resetFixedCandidates();
  marks.resetIgnoredSpots();
  marks.resetNotBirdSpots();
  still.resetStillSpots();
  zone.setZone(null);
  arrival.resetArrivalFrame();
});

async function detector(passes, nextPart = null, visit = null) {
  const fixtureKey = "__detectionPrivacyFixture" + ++fixtureId;
  const fixture = { passes: [...passes], calls: 0, nextPart, visit };
  globalThis[fixtureKey] = fixture;
  const inferenceSource = `
    const fixture = globalThis[${JSON.stringify(fixtureKey)}];
    export const finder = { inputSize: 480, id: 'synthetic' }, lookMs = 0;
    export function noteLookMs() {}
    export async function lookWithTimeout() {
      fixture.calls++;
      if (!fixture.passes.length) throw new Error('Unexpected inference pass');
      const next = fixture.passes.shift();
      if (typeof next === 'function') return next();
      if (next instanceof Error) throw next;
      return next.map(box => ({ ...box, bbox: [...box.bbox] }));
    }
  `;
  const modules = new Map([["../finder/finder.js", "data:text/javascript," + encodeURIComponent(inferenceSource)]]);
  if (nextPart || visit) {
    const recorderPath = "../recording/recorder.js";
    const recorderSource = `
      export * from "${new URL(recorderPath, sourceUrl).href}";
      export const nextPartRecorder = globalThis[${JSON.stringify(fixtureKey)}].nextPart;
      export const visitRecorder = globalThis[${JSON.stringify(fixtureKey)}].visit;
    `;
    modules.set(recorderPath, "data:text/javascript," + encodeURIComponent(recorderSource));
  }
  const actualSource = source.replace(
    /(from\s+["'])([^"']+)(["'])/g,
    (match, before, path, after) => before + (modules.get(path) || new URL(path, sourceUrl).href) + after,
  );
  const actual = await import("data:text/javascript," + encodeURIComponent(actualSource) + "#case-" + fixtureId);
  delete globalThis[fixtureKey];
  return { detectIn: actual.detectIn, fixture };
}

function preparePreroll(t) {
  const clip = {};
  recorder.prerollRecorders.push({ clip });
  t.after(() => recorder.prerollRecorders.splice(0));
  return clip;
}

function seedArrival() {
  zone.setZone({ x: 0, y: 0, w: 1, h: 1 });
  arrival.rememberArrivalFrame({ x: 80, y: 80, w: 40, h: 35, score: 0.8 });
  zone.setZone(null);
  assert.equal(arrival.arrivalFrameAt, now);
}

const paths = {
  mirrored: { region: WHOLE, another: true, prefix: [[bird(0.4)]] },
  closer: { region: WHOLE, another: true, prefix: [[bird(0.4)], [bird(0.4)]] },
  faint: { region: CROP, another: false, prefix: [[bird(0.2)]] },
};

for (const [name, path] of Object.entries(paths)) {
  for (const kind of ["person", "dog"]) {
    test(`${name} retry-only ${kind} blocks the current privacy review before a strong bird is accepted`, async (t) => {
      const { detectIn, fixture } = await detector([...path.prefix, [bird(0.99), blocker(kind)]]);
      const clip = preparePreroll(t);
      seedArrival();
      const outcome = {};
      const found = await detectIn(path.region, path.another, false, outcome);
      assert.equal(found, null);
      assert.equal(fixture.calls, path.prefix.length + 1);
      assert.deepEqual(outcome, { completed: true, blocked: true, sawPerson: kind === "person", sawBlocker: true });
      assert.equal(guard.isGuardActive(), true);
      assert.equal(clip.hasBlocker, true);
      assert.equal(await waitForPrivacyLooks(clip), false);
      assert.equal(clip.discard, true);
      assert.equal(arrival.arrivalFrameAt, 0);
      assert.equal(guard.nobodySeenTimes.length, 0);
      if (kind === "person") assert.equal(guard.lastPersonFreeLookAt, 0);
    });
  }

  test(`${name} retry respects pets off while a person remains guarded`, async (t) => {
    document.getElementById("setting-skip-pets").checked = false;
    const pet = await detector([...path.prefix, [bird(0.99), blocker("dog")]]);
    const cleanClip = preparePreroll(t);
    const cleanOutcome = {};
    await pet.detectIn(path.region, path.another, false, cleanOutcome);
    assert.deepEqual(cleanOutcome, { completed: true, blocked: false, sawPerson: false, sawBlocker: false });
    assert.equal(guard.isGuardActive(), false);
    assert.equal(await waitForPrivacyLooks(cleanClip), true);
    recorder.prerollRecorders.splice(0);
    const person = await detector([...path.prefix, [bird(0.99), blocker("person")]]);
    const blockedClip = preparePreroll(t);
    const blockedOutcome = {};
    await person.detectIn(path.region, path.another, false, blockedOutcome);
    assert.equal(blockedOutcome.blocked, true);
    assert.equal(blockedOutcome.sawPerson, true);
    assert.equal(await waitForPrivacyLooks(blockedClip), false);
  });

  test(`${name} clean retry retains its strong bird and verifies the current clip`, async (t) => {
    const { detectIn } = await detector([...path.prefix, [bird(0.99)]]);
    const clip = preparePreroll(t);
    const outcome = {};
    const found = await detectIn(path.region, path.another, true, outcome);
    assert.equal(found.score, 0.99);
    assert.deepEqual(outcome, { completed: true, blocked: false, sawPerson: false, sawBlocker: false });
    assert.equal(await waitForPrivacyLooks(clip), true);
    if (path.region === WHOLE) {
      assert.deepEqual(guard.nobodySeenTimes, [now]);
      assert.equal(guard.lastPersonFreeLookAt, now);
    }
  });
}

test("first-pass people and pets retain the same guard policy", async (t) => {
  for (const kind of ["person", "dog"]) {
    const { detectIn } = await detector([[bird(0.99), blocker(kind)]]);
    const clip = preparePreroll(t);
    const outcome = {};
    await detectIn(WHOLE, false, false, outcome);
    assert.equal(outcome.blocked, true);
    assert.equal(await waitForPrivacyLooks(clip), false);
    recorder.prerollRecorders.splice(0);
  }
});

test("a repeated deadline value cannot turn a retry-only person into clean full-frame evidence", async (t) => {
  guard.noteGuardEndsAt(true);
  guard.noteBlockersUntil(0);
  const { detectIn } = await detector([[bird(0.4)], [bird(0.99), blocker()]]);
  const clip = preparePreroll(t);
  const outcome = {};
  await detectIn(WHOLE, true, false, outcome);
  assert.equal(outcome.blocked, true);
  assert.equal(guard.lastPersonFreeLookAt, 0);
  assert.equal(guard.nobodySeenTimes.length, 0);
  assert.equal(await waitForPrivacyLooks(clip), false);
});

test("empty successful inference verifies a look while an initial failure does not", async (t) => {
  for (const [pass, verified] of [
    [[], true],
    [new Error("Inference failed"), false],
  ]) {
    const { detectIn } = await detector([pass]);
    const clip = preparePreroll(t);
    const outcome = {};
    assert.equal(await detectIn(WHOLE, false, false, outcome), null);
    assert.equal(outcome.completed, verified);
    assert.equal(outcome.blocked, false);
    assert.equal(await waitForPrivacyLooks(clip), verified);
    recorder.prerollRecorders.splice(0);
  }
});

for (const [name, path] of Object.entries(paths)) {
  test(`${name} inference rejection leaves the whole call unverified`, async (t) => {
    const { detectIn } = await detector([...path.prefix, new Error("Retry inference failed")]);
    const clip = preparePreroll(t);
    seedArrival();
    const outcome = {};
    assert.equal(await detectIn(path.region, path.another, false, outcome), null);
    assert.equal(outcome.completed, false);
    assert.equal(arrival.arrivalFrameAt, 0);
    assert.equal(await waitForPrivacyLooks(clip), false);
    assert.equal(guard.nobodySeenTimes.length, 0);
  });
}

for (const [name, retry, verified] of [
  ["failed", new Error("Retry failed during overlap"), false],
  ["blocked", [bird(0.99), blocker()], false],
  ["clean", [bird(0.99)], true],
]) {
  test(`a ${name} retry reviews the overlapping next part before it becomes a visit`, async () => {
    activity.setRecording(true);
    const nextPart = { clip: { rotationDegrees: 0 }, state: "recording", stream: null };
    const { detectIn, fixture } = await detector([[bird(0.3)], retry], nextPart);
    await detectIn(WHOLE, true);
    assert.equal(fixture.calls, 2);
    assert.equal(await waitForPrivacyLooks(nextPart.clip), verified);
    assert.equal(recorder.isPrerollUsable(nextPart), verified);
  });
}

test("a failed retry cannot admit a new recorder when there is no earlier clip to veto", async () => {
  assert.equal(recorder.prerollRecorders.length, 0);
  const { detectIn } = await detector([[bird(0.4)], new Error("Retry failed before recording")]);
  const outcome = {};
  assert.equal(await detectIn(WHOLE, true, false, outcome), null);
  assert.equal(outcome.completed, false);
});

test("a blocker vetoes a new recorder after a slow retry outlasts its original hold", async () => {
  assert.equal(recorder.prerollRecorders.length, 0);
  const { detectIn } = await detector([
    [bird(0.4), blocker("person")],
    () => {
      now += 4000;
      return [bird(0.99)];
    },
  ]);
  const outcome = {};
  assert.equal(await detectIn(WHOLE, true, false, outcome), null);
  assert.equal(outcome.completed, true);
  assert.equal(outcome.blocked, true);
  assert.equal(guard.isGuardActive(), true);
});

test("an in-flight inference keeps its entry clip review pending until its result arrives", async (t) => {
  let release;
  const { detectIn } = await detector([
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  ]);
  const clip = preparePreroll(t);
  const outcome = {};
  const looking = detectIn(WHOLE, false, false, outcome);
  while (!release) await new Promise((resolve) => setImmediate(resolve));
  let settled = false;
  const reviewed = waitForPrivacyLooks(clip).then((result) => {
    settled = true;
    return result;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);
  recorder.prerollRecorders.splice(0);
  release([bird(0.99), blocker()]);
  await looking;
  assert.equal(await reviewed, false, "the entry clip remains associated after it leaves the preroll array");
  assert.equal(clip.discard, true);
});

test("the explicit home trial retains normal-policy evidence without requiring a clip veto", async (t) => {
  location.hostname = "pajaritos.local";
  location.search = "?diag";
  env.initPrivateHost();
  env.initMultivistaMode();
  guard.setGuardOffUntil(now + 10000);
  const { detectIn } = await detector([
    () => {
      recorder.prerollRecorders.splice(0);
      return [bird(0.99), blocker()];
    },
  ]);
  const clip = preparePreroll(t);
  const outcome = {};
  await detectIn(WHOLE, false, false, outcome);
  assert.equal(outcome.blocked, true);
  assert.equal(outcome.sawPerson, true);
  assert.equal(guard.isGuardActive(), false);
  assert.equal(await waitForPrivacyLooks(clip), true);
  assert.equal(clip.discard, undefined);
});

test("retry detections preserve the tracked-bird exception for an overlapping person label", async (t) => {
  const overlapping = { class: "person", score: 0.99, bbox: [180, 150, 90, 75] };
  const { detectIn } = await detector([[bird(0.4)], [bird(0.99), overlapping]]);
  const clip = preparePreroll(t);
  const outcome = {};
  await detectIn(WHOLE, true, false, outcome);
  assert.equal(outcome.blocked, false);
  assert.equal(await waitForPrivacyLooks(clip), true);
});

test("retry detections preserve explicit owner-cleared person masks", async (t) => {
  marks.restoreIgnoredSpots({
    portrait: [],
    landscape: [{ x: 0.78125, y: 1 / 24, w: 0.1875, h: 2 / 3 }],
  });
  const { detectIn } = await detector([[bird(0.4)], [bird(0.99), blocker()]]);
  const clip = preparePreroll(t);
  const outcome = {};
  await detectIn(WHOLE, true, false, outcome);
  assert.equal(outcome.blocked, false);
  assert.equal(await waitForPrivacyLooks(clip), true);
});

test("retry detections preserve the distant small-person exception", async (t) => {
  const distant = { class: "person", score: 0.99, bbox: [15, 20, 20, 10] };
  const { detectIn } = await detector([[bird(0.4)], [bird(0.99), distant]]);
  const clip = preparePreroll(t);
  const outcome = {};
  await detectIn(WHOLE, true, false, outcome);
  assert.equal(outcome.blocked, false);
  assert.equal(await waitForPrivacyLooks(clip), true);
});

test("the watch budget includes a mirrored retry that blocks a recording", async (t) => {
  const { currentFinderDuty, resetFinderDuty } = await import("../../app/js/watch/finder-duty.js");
  let elapsed = 0;
  t.mock.method(performance, "now", () => elapsed);
  resetFinderDuty();
  const { detectIn } = await detector([
    () => {
      elapsed += 800;
      return [bird(0.4)];
    },
    () => {
      elapsed += 700;
      return [bird(0.99), blocker()];
    },
  ]);
  const clip = preparePreroll(t);
  await detectIn(WHOLE, true);
  assert.equal(clip.hasBlocker, true);
  assert.equal(elapsed, 1500);
  elapsed = 2999;
  assert.equal(currentFinderDuty().ready(), false);
  elapsed++;
  assert.ok(currentFinderDuty().ready());
  elapsed = 60000;
  assert.deepEqual(currentFinderDuty().report(), { busy: 3, target: 50, perMinute: 2, meanMs: 750 });
});

test("only exact full pictures release pre-look bytes, and a retry blocker cancels the stream", async (t) => {
  const clip = preparePreroll(t);
  const sent = [];
  clip.bytes = 123;
  clip.visitStream = { reviewed: (bytes) => sent.push(bytes), cancel: () => sent.push("cancel") };
  const { detectIn } = await detector([[], [], [], () => { clip.bytes = 456; return []; }, [bird(0.4)], [blocker()]]);
  for (const region of [CROP, { ...WHOLE, w: 639 }, { ...WHOLE, x: 2 }]) await detectIn(region);
  assert.deepEqual(sent, []);
  await detectIn(WHOLE);
  assert.deepEqual(sent, [123]);
  await detectIn(WHOLE, true);
  assert.equal(clip.discard, true);
  assert.equal(sent.at(-1), "cancel");
  assert.deepEqual(sent.filter(Number.isInteger), [123]);
});

test("a trial retains one checked bird crop, never a live replacement or a different clip", async (t) => {
  const { trialPoster } = await import("../../app/js/recording/privacy-review.js");
  const { keepFrame } = await import("../../app/js/camera/look-frames.js");
  location.hostname = "pajaritos.local";
  location.search = "?diag";
  env.initPrivateHost();
  env.initMultivistaMode();
  guard.setGuardOffUntil(now + 60000);
  activity.setRecording(true);
  t.after(() => activity.setRecording(false));
  const frames = [];
  const make = document.createElement;
  t.mock.method(document, "createElement", (...args) => {
    const element = make(...args);
    if (args[0] === "canvas") {
      element.getContext("2d").drawImage = (...args) => { element.drawn = args; };
      element.toBlob = (callback, type) => {
        frames.push(element.drawn);
        callback(new Blob(["approved crop"], { type }));
      };
    }
    return element;
  });
  const visit = { clip: {} }, next = { clip: {} };
  const { detectIn, fixture } = await detector([
    [bird(0.9), blocker()],
    [bird(0.9), blocker("dog")],
    new Error("failed pass"),
    [bird(0.9)],
    () => { keepFrame(); keepFrame(); return [bird(0.9)]; },
    [bird(0.9)],
    [bird(0.9)],
    [bird(0.9)],
  ], next, visit);
  const region = { x: 80, y: 30, w: 480, h: 300 };
  for (const keep of [true, true, true, false, true]) await detectIn(region, false, keep);
  await detectIn(region, false, true, {}, { reused: true });
  assert.equal(frames.length, 0);
  assert.equal(trialPoster(visit.clip).poster, null);
  const found = await detectIn(region, false, true);
  assert.equal(frames.length, 1);
  const [source, left, top, w, h, ...target] = frames[0];
  assert.equal(source, found.frame.c.cv);
  assert.ok(left >= region.x && top >= region.y && left + w <= region.x + region.w && top + h <= region.y + region.h);
  assert.deepEqual(target, [0, 0, 480, 360]);
  await detectIn(region, false, true);
  assert.equal(fixture.calls, 8);
  assert.equal(frames.length, 1);
  assert.equal(await trialPoster(visit.clip).poster.text(), "approved crop");
  assert.equal(trialPoster(next.clip).poster, null);
});
