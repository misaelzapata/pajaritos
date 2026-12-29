// When the idle photo re-check runs: it waits while the battery runs down (watch/battery-pause.js) or the phone works
// too hard (watch/heat-guard.js), and a phone takes visits in small batches with rests between them
// (photos/recheck-pacing.js). Visits that wait are taken once it may run again.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import "./app_modules.mjs";

const { orderCoverCandidates } = await import("../../app/js/photos/cover-choice.js");
const recheckSource = await readFile(new URL("../../app/js/photos/photo-recheck.js", import.meta.url), "utf8");
const pacingSource = await readFile(new URL("../../app/js/photos/recheck-pacing.js", import.meta.url), "utf8");

const HOUR = 3600e3;
const state = { paused: false, hot: false, looks: 0, pauseDuringLook: false, released: 0, lines: [] };
const visitAt = (ago) => ({
  recordedAt: Date.now() - ago,
  photo: new Blob(["cover"]),
  thumb: "cover thumb",
  photoSharpness: 0.5,
});
globalThis.createImageBitmap = async () => ({ width: 200, height: 200, close() {} });
globalThis.document = {
  visibilityState: "visible",
  createElement: () => ({ getContext: () => ({ drawImage() {} }) }),
};

let copies = 0;
// A fresh copy of the re-check, and of its pacing, on a phone or a computer, watching or not, with these visits.
async function idleRecheck({ visits, isPhone = false, watching = true, recordingEndedAt = 0 }) {
  copies++;
  const pacing = await import("data:text/javascript," + encodeURIComponent(pacingSource + "\n// copy " + copies));
  globalThis.photoRecheckMocks = {
    ...pacing,
    IS_MOBILE: isPhone,
    checksPausedForBattery: () => state.paused,
    recheckPausedForHeat: () => state.hot,
    noteWatchLookMs() {},
    noteConfirmationLookMs() {},
    releaseConfirmationFinderAfterBatch: () => state.released++,
    watching,
    recording: false,
    recordingEndedAt,
    finder: { id: "basic" },
    lookMs: 60,
    lastSeenAt: 0,
    signsSince: 0,
    holdSpeciesModel: () => () => {},
    canRecheckSpecies: () => false,
    speciesModel: null,
    orderCoverCandidates,
    visits,
    isRecorderRunning: () => false,
    minScore: () => 0.5,
    twoInARowScore: () => 0.35,
    IS_TWO_STEP_ENABLED: false,
    readableVideo: async () => null,
    lookWithTimeout: async () => {
      state.looks++;
      if (state.pauseDuringLook) state.paused = true;
      return [{ class: "bird", bbox: [40, 40, 120, 120], score: 0.9 }];
    },
    birdSharpness: () => 0.5,
    changeVisit: (record, key, value) => (record[key] = value),
    changeVisitFields: Object.assign,
    visitName: () => "",
    isVisitListed: () => true,
    wireClockTime: () => "",
    log: (line) => state.lines.push(line),
    storeVisit: async () => {},
    renderVisits() {},
    uploadVisitPhotos() {},
  };
  const source = recheckSource
    .replace(/import \{([^}]+)\} from "[^"]+";/g, (_, names) => `const {${names}} = globalThis.photoRecheckMocks;`)
    .replace("async function recheckPhotosWhenIdle(", "export async function recheckPhotosWhenIdle(");
  const recheck = await import("data:text/javascript," + encodeURIComponent(source + "\n// copy " + copies));
  recheck.initPhotoRecheckActivity();
  recheck.noteActivity(0);
  return recheck;
}
// Lets a re-check that a timer started run to its end.
const settle = async () => {
  for (let i = 0; i < 50; i++) await new Promise((resolve) => setImmediate(resolve));
};
// Runs the re-check as its 20 s timer would, a number of times, each 20 s after the previous one.
async function tick(t, recheck, times = 1) {
  for (let i = 0; i < times; i++) {
    t.mock.timers.tick(20000);
    await settle();
    await recheck.recheckPhotosWhenIdle();
    await settle();
  }
}

test("while the battery runs down nothing is re-checked, and a re-check under way stops and waits", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const visit = visitAt(HOUR),
    recheck = await idleRecheck({ visits: [visit] });
  Object.assign(state, { paused: true, looks: 0 });
  await tick(t, recheck);
  assert.equal(state.looks, 0);
  assert.equal(visit.countedAt, undefined);
  state.paused = false;
  state.pauseDuringLook = true;
  await tick(t, recheck);
  assert.equal(state.looks, 1);
  assert.equal(visit.countedAt, undefined, "stopped by the pause, the visit still waits");
  Object.assign(state, { paused: false, pauseDuringLook: false });
  await tick(t, recheck);
  assert.ok(visit.countedAt > 0, "once resumed the waiting visit is re-checked");
});

test("while the phone works too hard nothing is re-checked", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const visit = visitAt(HOUR),
    recheck = await idleRecheck({ visits: [visit], isPhone: true });
  Object.assign(state, { hot: true, looks: 0 });
  await tick(t, recheck, 3);
  assert.equal(state.looks, 0);
  state.hot = false;
  await tick(t, recheck);
  assert.ok(visit.countedAt > 0);
});

test("a watching phone takes three visits with one load, lets the finder go and rests ten minutes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const visits = [1, 2, 3, 4].map((hours) => visitAt(hours * HOUR)),
    recheck = await idleRecheck({ visits, isPhone: true });
  Object.assign(state, { released: 0, lines: [] });
  await tick(t, recheck, 6);
  assert.deepEqual(
    visits.map((visit) => !!visit.countedAt),
    [true, true, true, false],
  );
  assert.equal(state.released, 1);
  assert.ok(state.lines.includes("photo re-check: a batch of visits done, resting 10 min"));
  await tick(t, recheck, 26);
  assert.equal(visits[3].countedAt, undefined, "still resting");
  await tick(t, recheck, 4);
  assert.ok(visits[3].countedAt > 0);
});

test("a computer is not paced", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const visits = [1, 2, 3, 4, 5].map((hours) => visitAt(hours * HOUR)),
    recheck = await idleRecheck({ visits });
  state.released = 0;
  await tick(t, recheck, 5);
  assert.ok(visits.every((visit) => visit.countedAt > 0));
  assert.equal(state.released, 0);
});

test("a watching phone waits two minutes after a recording and leaves visits older than six hours", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const recent = visitAt(5 * HOUR),
    old = visitAt(7 * HOUR),
    recheck = await idleRecheck({ visits: [old, recent], isPhone: true, recordingEndedAt: Date.now() });
  state.looks = 0;
  await tick(t, recheck, 5);
  assert.equal(state.looks, 0, "1 min 40 s after the recording");
  await tick(t, recheck, 3);
  assert.ok(recent.countedAt > 0);
  assert.equal(old.countedAt, undefined);
  const idle = await idleRecheck({ visits: [old], isPhone: true, watching: false });
  await tick(t, idle);
  assert.ok(old.countedAt > 0, "not watching, the older backlog is taken");
});
