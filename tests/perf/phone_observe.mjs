// Replay one minute of virtual time through motion analysis, region choice and the watch tick.
// The finder is a deterministic empty response. No encoding, capture or model files are used.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { setImmediate as drain } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import "../unit/app_modules.mjs";
import { installBrowserFixture } from "../unit/browser_fixture.mjs";

// Run "node tests/perf/phone_observe.mjs arrivals" to vary the onset across one idle sweep interval.
// This measures when a crop first covers four stable cells. The empty detector cannot measure recall. With the learned
// scene (scene-changes.js) the first such crop comes one picture after the cells change.
const scenario = process.argv[2];
const arrivalCases = ["arrival-still", "arrival-here", "arrival-far"];
if (scenario === "arrivals") {
  for (const ms of [720, 925]) {
    const delays = [];
    for (const name of arrivalCases) {
      for (let phase = 0; phase < 9; phase++) {
        const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), name, String(ms), String(phase)], {
          encoding: "utf8",
        });
        if (result.status !== 0) throw Error(result.stderr.slice(-1400));
        const { firstKept } = JSON.parse(result.stdout);
        assert.notEqual(firstKept, null);
        delays.push(firstKept);
      }
    }
    const withinSecond = delays.filter((delay) => delay < 1000).length;
    const maxMs = Math.max(...delays);
    assert.equal(withinSecond, delays.length);
    assert.ok(maxMs <= 250);
    console.log(JSON.stringify({ ms, cases: delays.length, withinSecond, maxMs }));
  }
  process.exit(0);
}
if (!scenario) {
  for (const state of ["quiet", "one-cell", "four-cells", "slow-flicker", "wide", "quiet-again"]) {
    for (const service of [220, 720, 925]) {
      const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), state, String(service)], {
        encoding: "utf8",
      });
      if (result.status !== 0) throw Error(result.stderr.slice(-1400));
      process.stdout.write(result.stdout);
    }
  }
  process.exit(0);
}
const serviceMs = Number(process.argv[3]);
const { document } = installBrowserFixture();
const user = (key) => document.getElementById("setting-" + key);
user("min-score").value = "50";
const sensitivity = Number(process.env.PHONE_MOTION_SENSITIVITY || 60);
assert(Number.isInteger(sensitivity) && sensitivity >= 1 && sensitivity <= 100);
user("motion-sensitivity").value = String(sensitivity);
user("start-delay-seconds").value = "0";
navigator.userAgent = process.env.PHONE_USER_AGENT || "iPhone";
const device = await import("../../app/js/core/device.js");
device.initDevicePlatform();
device.initMobilePlatform();
const motion = await import("../../app/js/motion/motion.js");
motion.initMotionCellBuffers();
motion.initMotionChangeTimes();
const reader = await import("../../app/js/motion/frame-reader.js");
reader.initMotionFrameReaderState();
const env = await import("../../app/js/core/env.js");
env.initPrivateHost();
env.initMultivistaMode();
assert.equal(env.IS_MULTIVISTA, false);
const state = await import("../../app/js/state/activity.js");
const lock = await import("../../app/js/detection/look-lock.js");
const root = new URL("../../app/js/watch/watch-loop.js", import.meta.url);
const loop = readFileSync(root, "utf8");
const session = readFileSync(new URL("./watch-session.js", root), "utf8");
const tickMs = Number(session.match(/setInterval\(tick,\s*(\d+)\)/)[1]);
const start = 100000,
  until = start + 60000;
let clock = start,
  waiting = null;
Date.now = () => clock;
Object.defineProperty(performance, "now", { value: () => clock });
const { currentFinderDuty } = await import("../../app/js/watch/finder-duty.js");
const arrival = arrivalCases.includes(scenario);
const onset = 30000 + Number(process.argv[4] || 0) * tickMs;
const column = scenario === "arrival-far" ? 48 : 16;
const row = scenario === "arrival-far" ? 32 : 16;
let firstKept = null;
const pixels = new Uint8ClampedArray(64 * 48 * 4);
pixels.fill(128);
let reads = 0,
  localized = 0,
  large = 0,
  overlays = 0,
  standbyChecks = 0;
const calls = [];
globalThis.phoneProbe = {
  serviceMs,
  read() {
    reads++;
    const tick = (clock - start) / tickMs;
    const count =
      scenario === "quiet" || scenario === "arrival-still" || tick === 0 || (scenario === "quiet-again" && tick >= 120)
        ? 0
        : scenario === "one-cell"
          ? 1
          : scenario === "wide"
            ? 512
            : 4;
    pixels.fill(128);
    const phase = scenario === "slow-flicker" ? Math.floor(tick / 2) : tick;
    pixels.fill(phase % 2 ? 0 : 255, 4 * (64 * 16 + 16), 4 * (64 * 16 + 16 + count));
    if (arrival && clock - start >= onset && clock - start < onset + 4000) {
      const offset = 4 * (64 * row + column);
      pixels.fill(250, offset, offset + 4 * 4);
    }
    const result = motion.measureMotion(pixels);
    if (result.ratio > 0.1) large++;
    else if (result.birdBox) localized++;
    return result;
  },
  draw() {
    overlays++;
  },
  standby() {
    standbyChecks++;
  },
  detect(region, keep, outcome) {
    assert.equal(waiting, null, "Two inferences overlapped");
    // This fixture replaces detectIn. Charge its simulated service time at the same boundaries as lookAtRegion.
    const finishTiming = currentFinderDuty().start();
    const delay = clock - start - onset;
    if (
      arrival &&
      keep &&
      delay >= 0 &&
      delay < 4000 &&
      region.x <= (column * 1920) / 64 &&
      region.x + region.w >= ((column + 4) * 1920) / 64 &&
      region.y <= (row * 1080) / 48 &&
      region.y + region.h >= ((row + 1) * 1080) / 48
    )
      firstKept ??= delay;
    calls.push({ at: clock - start, full: region.w === 1920 && region.h === 1080, keep });
    return new Promise((resolve) => {
      waiting = {
        end: clock + serviceMs,
        finish: () => {
          finishTiming();
          outcome.completed = true;
          resolve(null);
        },
      };
    });
  },
};
const replacements = {
  "../camera/camera.js": "export const isCameraRunning=()=>true,cameraVideo={readyState:2};",
  "../camera/zone.js": "export const syncZoneWithOrientation=()=>{};",
  "../finder/finder.js": "export const finder={inputSize:480,inWorker:true},lookMs=phoneProbe.serviceMs;",
  "../motion/motion.js": "export const measureMotion=phoneProbe.read;",
  "../detection/detect.js":
    "export const detectIn=(region,retry,keep,outcome={})=>phoneProbe.detect(region,keep,outcome);",
  "../recording/recorder.js":
    'export const maintainPrerolls=phoneProbe.standby,inArrivalWindow=()=>false,startVisit=()=>{throw Error("Spurious visit")};',
  "../visits/free-space.js": "export const makeSpaceForRecording=()=>{};",
  "../screens/watch-overlay.js": "export const drawOverlay=phoneProbe.draw;",
  "../screens/watch-eyes.js": "export const gazeAtBox=()=>{};",
  "../ui/status.js": "export const showBadge=()=>{}, showStatus=()=>{};",
  "./recording-status.js": "export const watchStatusFor=()=>null;",
};
const code = loop.replace(/(from\s+["'])([^"']+)(["'])/g, (_, prefix, path, suffix) => {
  const url = new URL(path, root).href;
  const substitute = replacements[path];
  return (
    prefix +
    (substitute ? "data:text/javascript," + encodeURIComponent('export * from "' + url + '";\n' + substitute) : url) +
    suffix
  );
});
const { tick, armAt } = await import("data:text/javascript," + encodeURIComponent(code));
state.setWatching(true);
lock.noteLastLookAt(0);
armAt();
const tasks = [];
const finish = async () => {
  const op = waiting;
  waiting = null;
  clock = op.end;
  op.finish();
  await drain();
};
for (let t = start; t < until; t += tickMs) {
  while (waiting && waiting.end <= t) await finish();
  clock = t;
  tasks.push(tick());
  await drain();
}
while (waiting) await finish();
await Promise.all(tasks);
const minute = calls.filter((c) => c.at < 60000);
const demand = minute.reduce((total, c) => total + Math.min(60000 - c.at, serviceMs), 0);
assert.equal(reads, 60000 / tickMs);
assert(!state.recording);
assert(!lock.lookRunning);
assert(minute.length > 0 && demand <= 60000);
if (scenario === "quiet" || scenario === "one-cell") assert.equal(localized, 0);

// The scene is young for its first ten seconds and sweeps every two seconds, as before it was learned; then a still
// yard or a lone flickering cell gets one safety look every 15 s, and a flicker that keeps going is learned within the
// first half minute.
if (["quiet", "one-cell"].includes(scenario) && serviceMs <= 925) {
  assert.ok(minute.length <= 8, String(minute.length));
  assert.equal(minute.filter((c) => c.keep).length, 0);
}
if (["four-cells", "slow-flicker", "wide"].includes(scenario))
  assert.ok(minute.filter((c) => c.at >= 30000).length <= 2);
// A learned flicker that stops leaves its cells at a colour the scene saw only at first: news until it learns it again.
if (scenario === "quiet-again") assert.ok(minute.length < 27, String(minute.length));
if (scenario === "wide") assert(large >= 200);
if (scenario === "quiet-again") assert(localized < 155);
const before = calls.length;
state.setWatching(false);
await tick();
assert.equal(calls.length, before);
console.log(
  JSON.stringify({
    scenario,
    ...(arrival && { firstKept, onset }),
    sensitivity,
    serviceMs,
    tickMs,
    reads,
    localized,
    large,
    overlays,
    standbyChecks,
    calls: minute.length,
    whole: minute.filter((c) => c.full).length,
    kept: minute.filter((c) => c.keep).length,
    firstHalf: minute.filter((c) => c.at < 30000).length,
    secondHalf: minute.filter((c) => c.at >= 30000).length,
    simulatedFinderMs: demand,
  }),
);
process.exit(0);
