// A bird in a crop can start a recorder without preroll only after its required whole-frame check succeeds.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const { document } = installBrowserFixture();
document.getElementById("setting-min-score").value = "50";
const activity = await import("../../app/js/state/activity.js");
const { initMotionFrameReaderState } = await import("../../app/js/motion/frame-reader.js");
initMotionFrameReaderState();
const env = await import("../../app/js/core/env.js");
const guard = await import("../../app/js/privacy/people-guard.js");
const lock = await import("../../app/js/detection/look-lock.js");
const track = await import("../../app/js/detection/bird-track.js");
const watchUrl = new URL("../../app/js/watch/watch-loop.js", import.meta.url);
const source = readFileSync(watchUrl, "utf8");

// Run the actual tick with a working camera, no standby encoder and a deterministic crop followed by a full look.
async function runWatch(completed, trial) {
  const overrides = {
    "../camera/camera.js": "export const isCameraRunning = () => true, cameraVideo = { readyState: 2 };",
    "../camera/zone.js": "export const syncZoneWithOrientation = () => {};",
    "../finder/finder.js": "export const finder = {}, lookMs = 20;",
    "../motion/motion.js": "export const measureMotion = () => ({ ratio: 0.5 });",
    "./look-region.js": "export const chooseLookRegion = () => ({ x: 0, y: 0, w: 400, h: 400 });",
    "../detection/still-spots.js": "export const checkStillBird = () => false;",
    "../detection/detect.js": `
      export const regions = [];
      export async function detectIn(region, retry, keep, outcome = {}) {
        regions.push([region.w, region.h]);
        outcome.completed = regions.length === 1 || ${completed};
        return regions.length === 1 ? { score: 0.99, x: 80, y: 40, w: 60, h: 50 } : null;
      }
    `,
    "../recording/recorder.js": `
      export const starts = [], maintainPrerolls = () => {}, inArrivalWindow = () => true;
      export function startVisit(box) { starts.push(box); }
    `,
    "../ui/status.js": "export const showBadge = () => {}, showStatus = () => {};",
    "../screens/watch-overlay.js": "export const drawOverlay = () => {};",
    "../screens/watch-eyes.js": "export const gazeAtBox = () => {};",
    "./recording-status.js": "export const watchStatusFor = () => null;",
  };
  const modules = {};
  const testSource = source.replace(/(from\s+["'])([^"']+)(["'])/g, (match, before, path, after) => {
    const url = new URL(path, watchUrl).href;
    if (!overrides[path]) return before + url + after;
    const code = `export * from "${url}";\n${overrides[path]}`;
    modules[path] = "data:text/javascript," + encodeURIComponent(code) + `#${completed}-${trial}`;
    return before + modules[path] + after;
  });
  const { tick } = await import("data:text/javascript," + encodeURIComponent(testSource));
  location.hostname = trial ? "pajaritos.local" : "pajaritos.app";
  location.search = trial ? "?diag" : "";
  env.initPrivateHost();
  env.initMultivistaMode();
  guard.setGuardOffUntil(trial ? 50000 : 0);
  lock.noteLastLookAt(0);
  activity.setWatching(true);
  await tick();
  const { regions } = await import(modules["../detection/detect.js"]);
  assert.deepEqual(regions, [
    [400, 400],
    [1920, 1080],
  ]);
  return (await import(modules["../recording/recorder.js"])).starts.length;
}

for (const [name, completed, trial, expected] of [
  ["unverified", false, false, 0],
  ["verified empty", true, false, 1],
  ["explicit home trial", false, true, 1],
]) {
  test(`fallback recording after a cropped bird and a full look: ${name}`, async (t) => {
    t.mock.method(Date, "now", () => 10000);
    assert.equal(await runWatch(completed, trial), expected);
    assert.equal(track.birdPresent, !!expected);
  });
}
