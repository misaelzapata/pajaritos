// The debug tuning: only a debug phone linked to the home Multivista takes the computer's numbers, each held to its
// range; anywhere else, and after a reset, the watch decides and the live picture is sent with the app's own numbers.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const { document } = installBrowserFixture();
document.getElementById("setting-min-score").value = "50";
const env = await import("../../app/js/core/env.js");
const { loadFlags } = await import("../../app/js/core/flags.js");
const settings = await import("../../app/js/state/settings.js");
const tuning = await import("../../app/js/state/tuning.js");
const nearMiss = await import("../../app/js/watch/near-miss-check.js");
const numbers = await import("../../app/js/watch/watch-numbers.js");
const live = await import("../../app/js/multivista/live-encoding.js");

// A module of the app with some imports replaced and the others loaded as they are.
async function importWith(path, replaced) {
  const url = new URL(path, import.meta.url);
  const source = readFileSync(url, "utf8").replace(/(from\s+")([^"]+)"/g, (_, prefix, imported) => {
    const target =
      imported in replaced
        ? "data:text/javascript," + encodeURIComponent(replaced[imported])
        : new URL(imported, url).href;
    return prefix + target + '"';
  });
  return import("data:text/javascript," + encodeURIComponent(source));
}

const logged = (globalThis.tuningLog = []);
const retunes = (globalThis.liveRetunes = []);
const debugTuning = await importWith("../../app/js/multivista/debug-tuning.js", {
  "../core/log.js": "export const log = (line) => globalThis.tuningLog.push(line);",
  "./live-view.js": "export const retuneLiveViews = () => globalThis.liveRetunes.push(Date.now());",
});
const applyTuning = debugTuning.applyTuning;
const inEffect = () => ({ ...numbers.watchNumbers(), ...live.liveNumbers() });

function linkToHome(isLinked) {
  location.hostname = isLinked ? "pajaritos.local" : "pajaritos.app";
  location.search = isLinked ? "?diag" : "";
  env.initPrivateHost();
  env.initMultivistaMode();
}
globalThis.fetch = async () => Response.json({ debug: true });
assert.equal(await loadFlags(), true);

const appNumbers = {
  recordPercent: 50,
  twoInARowPercent: 35,
  stillBirdPercent: 70,
  nearMissFloorPercent: 10,
  nearMissEverySeconds: 3,
  tunedBarPercent: 40,
  liveHeightPx: 720,
  liveFrameRate: 15,
};
const full = {
  recordPercent: 40,
  twoInARowPercent: 25,
  stillBirdPercent: 60,
  nearMissFloorPercent: 15,
  nearMissEverySeconds: 2,
  tunedBarPercent: 35,
  liveHeightPx: 480,
  liveFrameRate: 8,
};
const rounded = (values) =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [key, Math.round(value * 10) / 10]));

test("a debug build off the home Multivista takes no tuning", () => {
  linkToHome(false);
  logged.length = 0;
  applyTuning(full);
  assert.deepEqual(logged, []);
  assert.deepEqual(rounded(inEffect()), appNumbers);
  assert.equal(tuning.isTuned(), false);
});

test("a build with debug off takes no tuning, even linked to the home Multivista", async () => {
  const debugOff = await importWith("../../app/js/state/tuning.js", {
    "../core/env.js": "export const IS_MULTIVISTA = true;",
    "../core/flags.js": "export const debugEnabled = false;",
  });
  assert.equal(debugOff.setTuning(full), false);
  assert.equal(debugOff.tunedFraction("recordPercent"), null);
  assert.equal(debugOff.tunedMs("nearMissEverySeconds"), null);
  assert.equal(debugOff.isTuned(), false);
});

test("linked to the home Multivista, the tuning replaces each number and one line names them", () => {
  linkToHome(true);
  logged.length = 0;
  applyTuning(full);
  assert.deepEqual(rounded(inEffect()), full);
  assert.equal(settings.minScore(), 0.4);
  assert.equal(settings.twoInARowScore(), 0.25);
  assert.equal(numbers.stillBirdScore(), 0.6);
  assert.equal(nearMiss.nearMissFloor(), 0.15);
  assert.equal(nearMiss.nearMissIntervalMs(), 2000);
  assert.equal(nearMiss.nearMissBar(), 0.35);
  assert.deepEqual(logged, [
    "tuning: record 50→40 %, two in a row 35→25 %, still bird 70→60 %, near miss 10→15 %, near miss every 3→2 s, " +
      "tuned bar 40→35 %, live height 720→480 px, live frame rate 15→8 fps",
  ]);
  applyTuning({ ...full });
  assert.equal(logged.length, 1, "the same numbers again say nothing");
});

test("a tuning of one number leaves the others as the app has them", () => {
  linkToHome(true);
  applyTuning({ recordPercent: 60 });
  assert.equal(settings.minScore(), 0.6);
  assert.equal(Math.round(settings.twoInARowScore() * 100), 45, "two in a row follows the recording bar");
  assert.equal(numbers.stillBirdScore(), numbers.STILL_BIRD_SCORE);
  assert.equal(nearMiss.nearMissIntervalMs(), nearMiss.NEAR_MISS_INTERVAL_MS);
});

test("each number stays inside its range, and anything that is not a number is left out", () => {
  linkToHome(true);
  applyTuning({
    recordPercent: 5,
    twoInARowPercent: 95,
    stillBirdPercent: "60",
    nearMissFloorPercent: 1,
    nearMissEverySeconds: Infinity,
    tunedBarPercent: 200,
    lookEveryMs: 10,
  });
  assert.equal(settings.minScore(), 0.15);
  assert.equal(settings.twoInARowScore(), 0.15, "never above the recording bar");
  assert.equal(numbers.stillBirdScore(), 0.7);
  assert.equal(nearMiss.nearMissFloor(), 0.1, "COCO-SSD answers nothing under 10 %");
  assert.equal(nearMiss.nearMissIntervalMs(), 3000);
  assert.equal(nearMiss.nearMissBar(), 0.95);
  for (const raw of [null, 40, "tuning", [40]]) {
    applyTuning(raw);
    assert.equal(tuning.isTuned(), false);
  }
});

test("a reset gives the app's numbers back and says so", () => {
  linkToHome(true);
  applyTuning(full);
  logged.length = 0;
  applyTuning(undefined);
  assert.deepEqual(rounded(inEffect()), appNumbers);
  assert.equal(settings.minScore(), 0.5, "the owner's setting again");
  assert.deepEqual(logged, [
    "tuning off: record 40→50 %, two in a row 25→35 %, still bird 60→70 %, near miss 15→10 %, near miss every 2→3 s, " +
      "tuned bar 35→40 %, live height 480→720 px, live frame rate 8→15 fps",
  ]);
});

test("leaving the home Multivista drops the tuning at once", () => {
  linkToHome(true);
  applyTuning(full);
  assert.equal(settings.minScore(), 0.4);
  linkToHome(false);
  assert.deepEqual(rounded(inEffect()), appNumbers);
  applyTuning(undefined);
});

test("the live numbers are held to their range and step, and only a change of them retunes an open live picture", () => {
  linkToHome(true);
  applyTuning(undefined);
  retunes.length = 0;
  applyTuning({ recordPercent: 45 });
  assert.equal(retunes.length, 0, "a detection number leaves the live picture alone");
  applyTuning({ recordPercent: 45, liveHeightPx: 479, liveFrameRate: 7.6 });
  assert.deepEqual(live.liveNumbers(), { liveHeightPx: 480, liveFrameRate: 8 }, "an even height, whole frames");
  assert.equal(retunes.length, 1);
  applyTuning({ recordPercent: 45, liveHeightPx: 100, liveFrameRate: 60 });
  assert.deepEqual(live.liveNumbers(), { liveHeightPx: 360, liveFrameRate: 30 });
  assert.equal(retunes.length, 2);
  applyTuning({ recordPercent: 50, liveHeightPx: 360, liveFrameRate: 30 });
  assert.equal(retunes.length, 2, "the same live numbers again do not touch the encoder");
  applyTuning(undefined);
  assert.deepEqual(live.liveNumbers(), { liveHeightPx: 720, liveFrameRate: 15 });
  assert.equal(retunes.length, 3, "a reset gives the live picture its own numbers back at once");
});

test("the live numbers never reach a build with debug off", async () => {
  const debugOff = await importWith("../../app/js/state/tuning.js", {
    "../core/env.js": "export const IS_MULTIVISTA = true;",
    "../core/flags.js": "export const debugEnabled = false;",
  });
  assert.equal(debugOff.setTuning({ liveHeightPx: 480 }), false);
  assert.equal(debugOff.tunedNumber("liveHeightPx"), null);
});

test("the instructions hand the phone's tuning to the watch and the live picture", () => {
  const source = readFileSync(new URL("../../app/js/multivista/instructions.js", import.meta.url), "utf8");
  assert.match(source, /import \{ applyTuning \} from "\.\/debug-tuning\.js"/);
  assert.match(source, /applyTuning\(instructions\.commands\?\.tuning\)/);
});
