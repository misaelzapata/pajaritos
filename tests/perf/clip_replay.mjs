// Replay one recorded visit through the real watch tick: its own pictures on the motion grid, and as the finder the
// boxes the home engine found in that video (its .track, two looks a second), so two copies of the app can be compared
// on the same yard. Run with: node tests/perf/clip_replay.mjs <case.json> [path to app]
// The case (written by clip_replays.mjs):
//   frames       the clip on the 64x48 grid, RGBA, one picture every 250 ms (the watch tick)
//   warmupFrames the pictures to watch before the clip, as the phone watched the empty yard before the bird came
//   warmupSeconds how long to watch them, going back and forth through them
//   birds        the engine's birds: [{looks: [{t, score, box: {x, y, w, h} as fractions}]}]
//   lead         optional: seconds a bird counts as present before the engine first saw it (it looks twice a second,
//                so a bird first seen at t came in after t - 0.5); 0 by default
//   noise        optional: the standard deviation, in levels, of noise added to every grid cell of every picture, as
//                a live camera read on the page adds it where a stored video has none
//   platform, lookMs, width, height
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { setImmediate as drain } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import "../unit/app_modules.mjs";
import { installBrowserFixture } from "../unit/browser_fixture.mjs";

const [casePath, app] = process.argv.slice(2);
const replayCase = JSON.parse(readFileSync(casePath, "utf8"));
const base = app ? pathToFileURL(resolve(app) + "/js/") : new URL("../../app/js/", import.meta.url);
const moduleAt = (path) => new URL(path, base).href;
if (app) await import(new URL("../../tests/unit/app_modules.mjs", base));
const { document } = installBrowserFixture();
navigator.userAgent = replayCase.platform;
const setting = (name) => document.getElementById("setting-" + name);
setting("min-score").value = String(replayCase.minScore ?? 50);
setting("motion-sensitivity").value = String(replayCase.sensitivity ?? 60);
setting("postroll-seconds").value = "4";
setting("start-delay-seconds").value = "0";
setting("skip-pets").checked = true;
Object.assign(document.getElementById("camera-video"), {
  videoWidth: replayCase.width,
  videoHeight: replayCase.height,
});

const PICTURE_BYTES = 64 * 48 * 4;
const clipPictures = readFileSync(replayCase.frames);
const warmupPictures = readFileSync(replayCase.warmupFrames);
const clipCount = clipPictures.length / PICTURE_BYTES,
  warmupCount = warmupPictures.length / PICTURE_BYTES;
assert(Number.isInteger(clipCount) && clipCount > 0 && Number.isInteger(warmupCount) && warmupCount > 1);
const tickMs = Number(
  readFileSync(new URL("watch/watch-session.js", base), "utf8").match(/setInterval\(tick,\s*(\d+)/)[1],
);
assert.equal(tickMs, 250, "the pictures are sampled at the watch tick");
const start = 100000,
  clipStart = start + replayCase.warmupSeconds * 1000,
  clipEnd = clipStart + clipCount * tickMs;
let clock = start,
  pending = null,
  region = null;
Date.now = () => clock;
Object.defineProperty(performance, "now", { value: () => clock });

// Back and forth through the empty yard's pictures, so the loop never jumps from the last picture to the first.
function picture() {
  let source;
  if (clock >= clipStart) {
    const index = Math.min(clipCount - 1, Math.floor((clock - clipStart) / tickMs));
    source = clipPictures.subarray(index * PICTURE_BYTES, (index + 1) * PICTURE_BYTES);
  } else {
    const step = Math.floor((clock - start) / tickMs) % (2 * warmupCount - 2);
    const index = step < warmupCount ? step : 2 * warmupCount - 2 - step;
    source = warmupPictures.subarray(index * PICTURE_BYTES, (index + 1) * PICTURE_BYTES);
  }
  const copy = Uint8ClampedArray.from(source);
  if (replayCase.noise) for (let byte = 0; byte < copy.length; byte++) if (byte % 4 !== 3) copy[byte] += replayCase.noise * gaussian();
  return copy;
}
// The same noise on every run: a fixed seed for a small linear congruential generator, two uniforms per sample.
let seed = 12345;
const uniform = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) + 1) / 2147483649;
const gaussian = () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());

const px = (box) => ({
  x: box.x * replayCase.width,
  y: box.y * replayCase.height,
  w: box.w * replayCase.width,
  h: box.h * replayCase.height,
});
// The engine looked twice a second and misses a bird now and then: a bird is where the engine last saw it, until the
// engine's next sighting, when the two are at most 1.5 s apart (else for half a second).
function birdsAt(seconds) {
  const found = [];
  for (const bird of replayCase.birds) {
    const sightings = bird.looks.filter((look) => look.box && look.score);
    const latest = sightings.filter((look) => look.t <= seconds).at(-1);
    const next = sightings.find((look) => look.t > seconds);
    if (latest && (seconds - latest.t < 0.5 || (next && next.t - latest.t <= 1.5)))
      found.push({ score: latest.score, ...px(latest.box) });
    else if (!latest && next === sightings[0] && next && next.t - seconds <= (replayCase.lead || 0))
      found.push({ score: next.score, ...px(next.box) });
  }
  return found;
}
const birdsNow = () => (clock < clipStart ? [] : birdsAt((clock - clipStart) / 1000));
// A box counts in a look when most of it is inside the looked region.
function insideShare(box, area) {
  const w = Math.max(0, Math.min(box.x + box.w, area.x + area.w) - Math.max(box.x, area.x));
  const h = Math.max(0, Math.min(box.y + box.h, area.y + area.h) - Math.max(box.y, area.y));
  return (w * h) / (box.w * box.h);
}

const calls = [],
  decisions = [];
const engineFirstBoxes = replayCase.birds
  .map((bird) => bird.looks.find((look) => look.box && look.score))
  .filter(Boolean)
  .map((look) => px(look.box));
const element = document.createElement;
document.createElement = (tag) => {
  const canvas = element(tag);
  if (tag === "canvas") {
    const context = {
      drawImage(source, x, y, w, h, ...to) {
        if (to.length === 4 && to[2] === 480) region = { x, y, w, h };
      },
      getImageData: (x, y, w, h) =>
        w === 64 ? { data: picture(), width: w, height: h } : { data: new Uint8ClampedArray(w * h * 4) },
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
const motion = await import(moduleAt("motion/motion.js"));
motion.initMotionCellBuffers();
motion.initMotionChangeTimes();
const reader = await import(moduleAt("motion/frame-reader.js"));
reader.initMotionFrameReaderState();
const env = await import(moduleAt("core/env.js"));
env.initPrivateHost();
env.initMultivistaMode();
const lock = await import(moduleAt("detection/look-lock.js"));
globalThis.clipProbe = {
  ms: replayCase.lookMs,
  begin() {
    activity.setRecording(true);
    decisions.push(["start", clock - clipStart]);
    return { clip: { started: clock, arrivedAt: clock } };
  },
  stop(reason) {
    activity.setRecording(false);
    decisions.push([reason, clock - clipStart]);
  },
  find() {
    assert(!pending, "finder calls must not overlap");
    const full = region.w >= replayCase.width * 0.99 && region.h >= replayCase.height * 0.99;
    const seen = birdsNow().filter((box) => insideShare(box, region) >= 0.6);
    // Whether the crop held the bird's first box, found or not: the gate pointed the finder at it.
    const aimed = engineFirstBoxes.some((box) => insideShare(box, region) >= 0.6);
    calls.push({ at: clock - clipStart, full, birds: seen.length, aimed, region: Object.values(region).map(Math.round) });
    const boxes = seen.map((box) => {
      const x = Math.max(box.x, region.x),
        y = Math.max(box.y, region.y);
      const w = Math.min(box.x + box.w, region.x + region.w) - x,
        h = Math.min(box.y + box.h, region.y + region.h) - y;
      return {
        class: "bird",
        score: box.score,
        bbox: [((x - region.x) * 480) / region.w, ((y - region.y) * 480) / region.h, (w * 480) / region.w, (h * 480) / region.h],
      };
    });
    return new Promise((done) => {
      pending = { until: clock + replayCase.lookMs, finish: () => done(boxes) };
    });
  },
};

// Only the browser and model boundaries are replaced; detection, privacy and pacing are the app's own.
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
  export const finder = { id: "basic", threads: 1 };
  export let lookMs = clipProbe.ms;
  export const noteLookMs = value => lookMs = value;
  export const lookWithTimeout = clipProbe.find;
`,
);
override(
  "recording/recorder.js",
  `
  export let visitRecorder = null, visitStartedAt = 0;
  export const maintainPrerolls = () => {}, inArrivalWindow = () => false;
  export function startVisit() { visitRecorder = clipProbe.begin(); visitStartedAt = Date.now(); }
  export const finishVisit = () => { clipProbe.stop("finish"); visitRecorder = null; };
  export const discardVisit = () => { clipProbe.stop("discard"); visitRecorder = null; };
  export const discardStillVisit = () => { clipProbe.stop("still"); visitRecorder = null; };
`,
);
override("finder/catalog.js", "export const noteFinderSpeed=()=>{};");
override("camera/camera.js", "export const isCameraRunning=()=>true,cameraVideo={readyState:2},cameraStream={};");
override("camera/zone.js", "export const syncZoneWithOrientation=()=>{};");
override("core/timing.js", "export const yieldToPage=async()=>{};");
override("recording/segment-policy.js", "export const continueRecording=()=>{};");
override("photos/visit-photos.js", "export const addCandidatePhoto=()=>{},noteActionPhoto=()=>{},classifyOtherBirds=async()=>{};");
override("visits/free-space.js", "export const makeSpaceForRecording=()=>{};");
override("screens/watch-overlay.js", "export const drawOverlay=()=>{};");
override("screens/watch-eyes.js", "export const gazeAtBox=()=>{};");
override("ui/status.js", "export const showBadge=()=>{}, showStatus=()=>{};");
override("watch/recording-status.js", "export const watchStatusFor=()=>null;");
replacements.set(moduleAt("detection/detect.js"), load("detection/detect.js"));
await import(replacements.get(moduleAt("detection/detect.js")));
const { tick, armAt } = await import(load("watch/watch-loop.js"));
activity.setWatching(true);
armAt();
async function finish() {
  const job = pending;
  pending = null;
  clock = job.until;
  job.finish();
  await drain();
}
const tasks = [];
for (let t = start; t < clipEnd; t += tickMs) {
  while (pending && pending.until <= t) await finish();
  clock = t;
  tasks.push(tick());
  await drain();
}
while (pending) await finish();
await Promise.all(tasks);
assert(!lock.lookRunning);

// The empty yard after the scene had ten seconds to learn it, and the clip up to its first recording.
const warmupFrom = 15000 - replayCase.warmupSeconds * 1000;
const idle = calls.filter((call) => call.at >= warmupFrom && call.at < 0);
const firstStart = decisions.find(([kind]) => kind === "start")?.[1] ?? null;
const beforeStart = calls.filter((call) => call.at >= 0 && (firstStart === null || call.at < firstStart));
const firstBirdLook = calls.find((call) => call.at >= 0 && call.birds)?.at ?? null;
// The first crop at the bird's first place from half a second before the engine first saw it: when the loop pointed
// the finder at the arrival, whatever the engine's twice-a-second sampling makes of that moment.
const engineFirst = Math.min(
  ...replayCase.birds.flatMap((bird) => bird.looks.filter((look) => look.box).map((look) => look.t * 1000)),
);
console.log(
  JSON.stringify({
    idleLooksPerMinute: +((idle.length * 60000) / (-warmupFrom)).toFixed(1),
    idleWhole: idle.filter((call) => call.full).length,
    clipSeconds: (clipCount * tickMs) / 1000,
    engineFirst: Number.isFinite(engineFirst) ? engineFirst : null,
    firstBirdLook,
    firstAimed: calls.find((call) => !call.full && call.aimed && call.at >= engineFirst - 500)?.at ?? null,
    firstStart,
    decisions,
    looksBeforeStart: beforeStart.length,
    looksInClip: calls.filter((call) => call.at >= 0).length,
    ...(process.env.CLIP_TRACE && { calls: calls.filter((call) => call.at >= -5000) }),
  }),
);
process.exit(0);
