// The confirming finder (Afinado) is loaded only when a visit needs it and the phone can take it, and let go after a
// while without looks.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const { document } = installBrowserFixture();
globalThis.finderLines = [];
globalThis.verifiers = [];
globalThis.batteryPaused = false;
// When set, a load waits until the test calls loadGate.finish(), or until it is aborted.
globalThis.loadGate = null;
const mocks = {
  "../core/log.js": "export const log = (line) => globalThis.finderLines.push(line);",
  "../i18n/text-bindings.js": "export const showText = () => {};",
  "../ui/status.js": "export const showStatus = () => {}, showDownloadStatus = () => {};",
  "../storage/finder-cache.js":
    "export const finderFile = async () => ({ arrayBuffer: async () => new ArrayBuffer(8) });",
  "../species/species-model.js": "export const loadSpeciesModel = async () => null;",
  "../screens/settings-panel.js": "export const renderFinderList = () => {};",
  "../watch/sharp-photos-off.js": "export const turnOffSharpPhotos = () => {};",
  "./built-in-finder.js": `export const builtInWorker = { enabled: false, failureCount: 0 },
    disableBuiltInWorker = () => {}, noteBuiltInWorkerFailure = () => 0,
    loadBuiltInFinder = async () => ({ id: "basic" });`,
  "../watch/battery-pause.js": "export const checksPausedForBattery = () => globalThis.batteryPaused;",
  "./onnx-finder.js": `export const createOnnxFinder = async (entry, bytes, isWatchingFinder, signal) => {
    const gate = globalThis.loadGate;
    if (gate)
      await new Promise((resolve, reject) => {
        gate.finish = resolve;
        signal?.addEventListener("abort", () => {
          gate.aborted = true;
          reject(signal.reason);
        });
      });
    const verifier = { id: entry.id, ms: 500, released: 0, release() { verifier.released++; } };
    globalThis.verifiers.push(verifier);
    return verifier;
  };`,
  "./catalog.js": `export const catalogLoadPromise = Promise.resolve(),
    finderCatalog = [{ id: "tuned", name: "Afinado" }], downloadProgress = {}, finderErrors = {},
    clearFinderError = () => {}, noteFinderError = () => {}, downloadFinder = async () => true;`,
  "./chosen-finder.js": "export const fetchChosenFinder = () => {}, fetchChosenFinderIfMissing = async () => {};",
};
const url = new URL("../../app/js/finder/finder.js", import.meta.url);
const source = readFileSync(url, "utf8").replace(/(from\s+")([^"]+)"/g, (_, prefix, path) => {
  const mock = mocks[path];
  return prefix + (mock ? "data:text/javascript," + encodeURIComponent(mock) : new URL(path, url).href) + '"';
});
const finder = await import("data:text/javascript," + encodeURIComponent(source));
const activity = await import("../../app/js/state/activity.js");
document.getElementById("setting-finder-id").value = "basic";
finder.initTwoStepEnabled(true);

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};

test("starting to watch does not load the confirming finder", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  assert.equal(await finder.loadFinder(() => false, { startingWatch: true }), true);
  t.mock.timers.tick(10000);
  await settle();
  assert.equal(globalThis.verifiers.length, 0);
  assert.equal(finder.currentConfirmationFinder(), null);
});

test("a loaded confirming finder is let go after its idle time, counted from its last look", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1800000000000 });
  const verifier = await finder.loadConfirmationFinder();
  assert.equal(finder.currentConfirmationFinder(), verifier);
  assert.ok(globalThis.finderLines.some((line) => /Afinado ready to confirm visits/.test(line)));
  t.mock.timers.tick(finder.CONFIRMATION_RELEASE_AFTER_MS - 1000);
  finder.noteConfirmationLook();
  t.mock.timers.tick(finder.CONFIRMATION_RELEASE_AFTER_MS - 1000);
  assert.equal(finder.currentConfirmationFinder(), verifier, "a look starts the countdown again");
  assert.equal(verifier.released, 0);
  t.mock.timers.tick(1000);
  assert.equal(finder.currentConfirmationFinder(), null);
  assert.equal(verifier.released, 1);
  const seconds = finder.CONFIRMATION_RELEASE_AFTER_MS / 1000;
  assert.ok(globalThis.finderLines.includes(`two-step · Afinado released after ${seconds} s idle`));
});

test("a confirming finder loaded for a visit that never looked is let go too", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1800001000000 });
  const verifier = await finder.loadConfirmationFinder();
  assert.notEqual(verifier, null);
  t.mock.timers.tick(finder.CONFIRMATION_RELEASE_AFTER_MS);
  assert.equal(verifier.released, 1);
  assert.equal(finder.currentConfirmationFinder(), null);
});

test("the release is between 60 and 120 seconds after the last look", () => {
  assert.ok(finder.CONFIRMATION_RELEASE_AFTER_MS >= 60000 && finder.CONFIRMATION_RELEASE_AFTER_MS <= 120000);
});

test("a recording that starts while it loads ends the load, and the next visit loads it again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1800002000000 });
  const gate = (globalThis.loadGate = {}),
    loadsBefore = globalThis.verifiers.length;
  const loading = finder.loadConfirmationFinder();
  await settle();
  assert.ok(gate.finish, "the load is under way");
  activity.setRecording(true);
  assert.equal(gate.aborted, true);
  assert.equal(await loading, null);
  assert.equal(finder.currentConfirmationFinder(), null);
  assert.ok(globalThis.finderLines.includes("two-step · Afinado load stopped: a recording started"));
  assert.equal(globalThis.verifiers.length, loadsBefore);
  assert.equal(await finder.loadConfirmationFinder(), null, "nothing loads while it records");
  activity.setRecording(false);
  globalThis.loadGate = null;
  const verifier = await finder.loadConfirmationFinder();
  assert.notEqual(verifier, null, "a stopped load is no failure: no ten-minute wait");
  activity.setRecording(true);
  activity.setRecording(false);
  assert.equal(finder.currentConfirmationFinder(), verifier, "a loaded finder stays through a recording");
  t.mock.timers.tick(finder.CONFIRMATION_RELEASE_AFTER_MS);
  assert.equal(verifier.released, 1);
});

test("while the battery runs down it is not loaded; once it recovers it is", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1800003000000 });
  const loadsBefore = globalThis.verifiers.length;
  globalThis.batteryPaused = true;
  assert.equal(await finder.loadConfirmationFinder(), null);
  assert.equal(globalThis.verifiers.length, loadsBefore);
  globalThis.batteryPaused = false;
  const verifier = await finder.loadConfirmationFinder();
  assert.notEqual(verifier, null);
  t.mock.timers.tick(finder.CONFIRMATION_RELEASE_AFTER_MS);
  assert.equal(verifier.released, 1);
});
