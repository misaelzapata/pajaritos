// Replay the real watch tick, motion, detection, privacy and duty accounting with a virtual camera.
// Run with node tests/perf/visit_tracking.mjs [scene] [milliseconds per inference] [path to app].
// Optional VISIT_TIMES is a JSON file of measured durations by platform, in playback order.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { setImmediate as drain } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import "../unit/app_modules.mjs";
import { installBrowserFixture } from "../unit/browser_fixture.mjs";

const [scene = "perched", speed = "220", app] = process.argv.slice(2);
const base = app ? pathToFileURL(resolve(app) + "/js/") : new URL("../../app/js/", import.meta.url);
const moduleAt = (path) => new URL(path, base).href;
if (app) await import(new URL("../../tests/unit/app_modules.mjs", base));
const { document } = installBrowserFixture();
const platform = process.env.PHONE_USER_AGENT || "iPhone";
navigator.userAgent = platform;
const samples = process.env.VISIT_TIMES
  ? JSON.parse(readFileSync(process.env.VISIT_TIMES))[platform].times
  : [Number(speed)];
const setting = (name) => document.getElementById("setting-" + name);
setting("min-score").value = "50";
setting("motion-sensitivity").value = "60";
setting("postroll-seconds").value = process.env.VISIT_POSTROLL || "4";
setting("start-delay-seconds").value = "0";
setting("skip-pets").checked = true;

const start = 100000,
  arrival = scene === "quiet-object" ? start : start + 5000;
const eventAt = Number(process.env.VISIT_EVENT_AT || 14000);
const tickMs = Number(
  readFileSync(new URL("watch/watch-session.js", base), "utf8").match(/setInterval\(tick,\s*(\d+)/)[1],
);
const calls = [],
  decisions = [],
  seen = new Set();
let clock = start,
  pending,
  firstBird,
  visitAt,
  end,
  clip;
let region;
Date.now = () => clock;
Object.defineProperty(performance, "now", { value: () => clock });
const age = () => clock - arrival;
const blocker = () => age() >= eventAt && ["person", "dog", "crop-person", "crop-dog"].includes(scene);
function birds() {
  if (age() < 0 || (scene === "departure" && age() >= eventAt)) return [];
  if (scene === "quiet-object") return [{ id: 1, x: 150, y: 135, w: 120, h: 90 }];
  // A bird settles, then changes posture occasionally. A stationary arrival tests still-spot suppression.
  const column = scene === "still" || age() < 2500 ? 18 : 19 + (Math.floor(age() / 20000) % 2);
  const result = [{ id: 1, x: column * 30, y: 405, w: 120, h: 90 }];
  if (scene === "second" && age() >= eventAt) result.push({ id: 2, x: 1260, y: 630, w: 120, h: 90 });
  return result;
}
function pixels(width, height) {
  const data = new Uint8ClampedArray(width * height * 4).fill(100);
  if (width === 64) {
    for (const box of birds()) {
      for (let row = box.y / 22.5; row < (box.y + box.h) / 22.5; row++) {
        const offset = (row * 64 + box.x / 30) * 4;
        data.fill(220, offset, offset + 16);
      }
    }
    if (blocker() && !scene.startsWith("crop-")) data.fill(230, 2000, 2400);
  } else {
    // Encode every input change, including a blocker too small for the motion grid.
    const signature = new Float64Array(data.buffer, 0, 6);
    signature.set([region.x, region.y, region.w, region.h, birds()[0]?.x || 0, birds().length]);
    data[data.length - 2] = +blocker();
    if (scene === "noise") data[50] = Math.floor(clock / tickMs) % 251;
  }
  return { data, width, height };
}
const element = document.createElement;
document.createElement = (tag) => {
  const canvas = element(tag);
  if (tag === "canvas") {
    const context = {
      drawImage(source, x, y, w, h, ...to) {
        if (to.length === 4 && to[2] === 480) region = { x, y, w, h };
      },
      getImageData: (x, y, w, h) => pixels(w, h),
      setTransform() {},
    };
    canvas.getContext = () => context;
  }
  return canvas;
};
const activity = await import(moduleAt("state/activity.js"));
const device = await import(moduleAt("core/device.js"));
device.initDevicePlatform();
device.initMobilePlatform();
if (process.env.VISIT_BATTERY) {
  navigator.getBattery = async () => ({ charging: false, level: Number(process.env.VISIT_BATTERY) });
  device.initBattery();
  await drain();
}
const motion = await import(moduleAt("motion/motion.js"));
motion.initMotionCellBuffers();
motion.initMotionChangeTimes();
const reader = await import(moduleAt("motion/frame-reader.js"));
reader.initMotionFrameReaderState();
const env = await import(moduleAt("core/env.js"));
env.initPrivateHost();
env.initMultivistaMode();
assert.equal(env.IS_MULTIVISTA, false);
const lock = await import(moduleAt("detection/look-lock.js"));
const guard = await import(moduleAt("privacy/people-guard.js"));
globalThis.visitProbe = {
  ms: samples[0],
  begin() {
    assert(!activity.recording);
    activity.setRecording(true);
    visitAt = clock;
    clip = { started: clock, arrivedAt: clock };
    decisions.push(["start", age()]);
    return { clip };
  },
  stop(reason) {
    assert(activity.recording);
    activity.setRecording(false);
    end = clock;
    decisions.push([reason, age()]);
  },
  predicted: 0,
  draw(box) {
    if (box) visitProbe.predicted++;
  },
  find(input) {
    if (input.data) {
      assert.equal(input.data.length, 480 * 480 * 4);
      // Transfer detaches the real worker input. A cached view of that buffer would now be empty.
      structuredClone(input.data.buffer, { transfer: [input.data.buffer] });
    }
    assert(!pending, "finder calls must not overlap");
    const full = region.w === 1920 && region.h === 1080;
    const delay = samples[calls.length % samples.length];
    calls.push({ at: clock, full, delay });
    const boxes = [];
    for (const bird of birds()) {
      const { x, y, w, h } = region;
      if (scene === "distant" && full && activity.recording) continue;
      if (bird.x < x || bird.y < y || bird.x + bird.w > x + w || bird.y + bird.h > y + h) continue;
      firstBird ??= age() + delay;
      boxes.push({
        class: "bird",
        score: 0.96,
        bbox: [((bird.x - x) * 480) / w, ((bird.y - y) * 480) / h, (bird.w * 480) / w, (bird.h * 480) / h],
      });
    }
    if (blocker() && !(full && scene.startsWith("crop-")))
      boxes.push({ class: scene.endsWith("dog") ? "dog" : "person", score: 0.99, bbox: [10, 10, 100, 430] });
    return new Promise((done) => {
      pending = { until: clock + delay, finish: () => done(boxes) };
    });
  },
};

// Substitute only the browser and model boundaries. Both detection and scheduling share the recorder and finder.
const dataModule = (source) => "data:text/javascript," + encodeURIComponent(source);
const replacements = new Map();
function override(path, code) {
  replacements.set(moduleAt(path), dataModule('export * from "' + moduleAt(path) + '";\n' + code));
}
function load(path) {
  const url = new URL(path, base);
  const source = readFileSync(url, "utf8").replace(/(from\s+["'])([^"']+)(["'])/g, (_, before, name, after) => {
    const original = new URL(name, url).href;
    return before + (replacements.get(original) || original) + after;
  });
  return dataModule(source);
}
override(
  "finder/finder.js",
  `
  export const finder = { id: "tuned", acceptsImageData: true, inputSize: 480, inWorker: true };
  finder.threads = process.env.VISIT_THREADS === "2" ? 2 : 1;
  export let lookMs = visitProbe.ms;
  export const noteLookMs = value => lookMs = value;
  export const lookWithTimeout = visitProbe.find;
`,
);
override(
  "recording/recorder.js",
  `
  export let visitRecorder = null, visitStartedAt = 0;
  export const maintainPrerolls = () => {}, inArrivalWindow = () => false;
  export function startVisit() { visitRecorder = visitProbe.begin(); visitStartedAt = Date.now(); }
  export const finishVisit = () => visitProbe.stop("finish");
  export const discardVisit = () => visitProbe.stop("discard");
  export const discardStillVisit = () => visitProbe.stop("still");
`,
);
override("finder/catalog.js", "export const noteFinderSpeed=()=>{};");
override("camera/camera.js", "export const isCameraRunning=()=>true,cameraVideo={readyState:2},cameraStream={};");
override("camera/zone.js", "export const syncZoneWithOrientation=()=>{};");
override("core/timing.js", "export const yieldToPage=async()=>{};");
override("recording/segment-policy.js", "export const continueRecording=()=>{};");
override("photos/visit-photos.js", "export const addCandidatePhoto=()=>{},noteActionPhoto=()=>{};");
override("visits/free-space.js", "export const makeSpaceForRecording=()=>{};");
override("screens/watch-overlay.js", "export const drawOverlay=visitProbe.draw;");
override("screens/watch-eyes.js", "export const gazeAtBox=()=>{};");
override("ui/status.js", "export const showBadge=()=>{}, showStatus=()=>{};");
override("watch/recording-status.js", "export const watchStatusFor=()=>null;");
replacements.set(moduleAt("detection/detect.js"), load("detection/detect.js"));
const detector = await import(replacements.get(moduleAt("detection/detect.js")));
const { tick, armAt } = await import(load("watch/watch-loop.js"));
activity.setWatching(true);
armAt();
async function finish() {
  const job = pending;
  pending = null;
  clock = job.until;
  job.finish();
  await drain();
  for (const box of detector.recentSureBirds) seen.add(box.x < 1000 ? 1 : 2);
}
const tasks = [];
for (let t = start; t < (visitAt || arrival + 8000) + 60000; t += tickMs) {
  while (pending && pending.until <= t) await finish();
  if (end) break;
  clock = t;
  tasks.push(tick());
  await drain();
}
while (pending) await finish();
await Promise.all(tasks);
assert(visitAt && firstBird != null);
assert(!lock.lookRunning);
const cropUnavailable = scene.startsWith("crop-") && !calls.some((call) => !call.full && call.at >= arrival + eventAt);
if (blocker() && !cropUnavailable) {
  assert(guard.isGuardActive() && clip.hasBlocker && clip.discard);
  assert.equal(decisions.at(-1)[0], "discard");
} else if (scene === "departure") assert.equal(decisions.at(-1)[0], "finish");
else if (scene === "quiet-object") assert.equal(decisions.at(-1)[0], "still");
else if (scene === "still") assert.equal(decisions.at(-1)[0], "finish");
else assert(!end && activity.recording);
assert.equal(seen.size, scene === "second" ? 2 : 1);
const until = end || visitAt + 60000;
const minute = calls.filter((c) => c.at >= visitAt && c.at < until);
const busy = minute.reduce((ms, c) => ms + Math.min(until - c.at, c.delay), 0);
const whole = minute.filter((c) => c.full).map((c) => c.at - visitAt);
console.log(
  JSON.stringify({
    scene,
    platform,
    ms: samples.length === 1 ? samples[0] : "measured",
    firstBird,
    decisions,
    birds: seen.size,
    predictions: visitProbe.predicted,
    ...(blocker() && { blocked: !!clip.hasBlocker, cropUnavailable }),
    calls: minute.length,
    whole: whole.length,
    busy: +((100 * busy) / (until - visitAt)).toFixed(2),
    ...(process.env.VISIT_TRACE && { wholeAt: whole, callsAt: minute.map((c) => c.at - visitAt) }),
  }),
);
process.exit(0);
