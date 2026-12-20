// Exercise the real camera overlay with a synthetic canvas. No media, captures or browser.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const { document } = installBrowserFixture();
const get = (name) => document.getElementById(name);
const canvas = get("camera-overlay");
const video = get("camera-video");
const events = new EventTarget();
canvas.addEventListener = events.addEventListener.bind(events);
const page = new EventTarget();
document.addEventListener = page.addEventListener.bind(page);
window.addEventListener = page.addEventListener.bind(page);
const draws = [];
const context = { measureText: (label) => ({ width: label.length * 7 }) };
for (const method of [
  "setTransform",
  "clearRect",
  "save",
  "restore",
  "translate",
  "beginPath",
  "rect",
  "clip",
  "setLineDash",
  "strokeRect",
  "moveTo",
  "lineTo",
  "arcTo",
  "arc",
  "closePath",
  "stroke",
  "fill",
  "fillText",
])
  context[method] = (...args) => draws.push([method, ...args]);
canvas.getContext = () => context;
const { drawOverlay, initWatchOverlay } = await import("../../app/js/screens/watch-overlay.js");
initWatchOverlay();
const { setRecording, setWatching } = await import("../../app/js/state/activity.js");
const track = await import("../../app/js/detection/bird-track.js");
const { recentSureBirds } = await import("../../app/js/detection/detect.js");
const { resetCurrentSpeciesName, setCurrentSpeciesName } = await import("../../app/js/species/visit-verdict.js");
const { setZone, setZoneDrag } = await import("../../app/js/camera/zone.js");
const { resetBlockers, addBlocker } = await import("../../app/js/privacy/people-guard.js");
const env = await import("../../app/js/core/env.js");
const marks = (name) => draws.filter(([kind]) => kind === name);
const clears = () => marks("clearRect").length;
const region = () => ({ x: 120, y: 80, w: 290, h: 290 });
const zone = () => ({ x: 0.2, y: 0.2, w: 0.6, h: 0.6 });

beforeEach(() => {
  location.hostname = "pajaritos.app";
  location.search = "";
  env.initPrivateHost();
  env.initMultivistaMode();
  window.devicePixelRatio = 2;
  Object.assign(canvas, { clientWidth: 390, clientHeight: 610 });
  Object.assign(video, { videoWidth: 1920, videoHeight: 1080 });
  get("setting-show-boxes").checked = true;
  get("setting-min-score").value = "50";
  setRecording(false);
  resetCurrentSpeciesName();
  recentSureBirds.length = 0;
  resetBlockers();
  setZone(null);
  setZoneDrag(null);
  track.resetBox();
  track.keepNearMiss(null);
  track.resetLookRegion();
  track.noteBirdPresence(false);
  setWatching(false);
  drawOverlay();
  setWatching(true);
  draws.length = 0;
});

test("one minute of quiet video needs a single clear for an unchanged overlay", () => {
  for (let i = 0; i < 240; i++) drawOverlay();
  assert.equal(clears(), 1);
  assert.equal(marks("strokeRect").length, 0);
  setZone(zone());
  for (let i = 0; i < 240; i++) drawOverlay();
  assert.equal(clears(), 2);
  assert.equal(marks("strokeRect").length, 1);
  setZone(null);
  drawOverlay();
  assert.equal(clears(), 3);
});

function paint(prediction) {
  const start = draws.length;
  drawOverlay(prediction);
  return draws.slice(start);
}

function confirmBird() {
  const bird = { ...region(), frame: {}, score: 0.95 };
  track.keepBox(bird);
  track.noteBoxExpiry(Date.now() + 1500);
  track.noteBirdPresence(true);
  return bird;
}

test("the same single bird stays identical to a full repaint on every tick of a recorded minute", (t) => {
  let now;
  t.mock.method(Date, "now", () => now);
  setCurrentSpeciesName("hornero");
  function replay(recording) {
    setRecording(recording);
    draws.length = 0;
    const visible = [];
    let previousLook = -1;
    for (let tick = 0; tick < 240; tick++) {
      now = 10000 + tick * 250;
      const look = Math.floor((tick * 53) / 240);
      const fresh = previousLook !== look;
      if (fresh) confirmBird();
      previousLook = look;
      const commands = paint(fresh ? null : region());
      visible.push(commands.length ? commands : visible.at(-1));
    }
    return { visible, clears: clears(), operations: draws.length };
  }
  const full = replay(false);
  const recorded = replay(true);
  assert.deepEqual(recorded.visible, full.visible);
  assert.equal(full.clears, 240);
  assert.equal(recorded.clears, 53);
  assert.equal(recorded.operations * 240, full.operations * 53);
  t.diagnostic(`Canvas calls in 240 ticks, full ${full.operations}, recorded ${recorded.operations}`);
});

test("a stationary recording refreshes on movement, a new label, uncertainty, expiry and visibility", (t) => {
  let now = 10000;
  t.mock.method(Date, "now", () => now);
  setRecording(true);
  const bird = confirmBird();
  const original = paint();
  const prediction = region();
  assert.deepEqual(paint(prediction), []);
  prediction.x += 40;
  const moved = paint(prediction);
  assert.ok(moved.length);
  assert.notDeepEqual(moved, original);
  bird.x = prediction.x;
  assert.deepEqual(paint(), []);
  bird.w += 10;
  assert.ok(paint().length);
  setCurrentSpeciesName("torcaza");
  assert.ok(paint().length);
  assert.equal(marks("fillText").at(-1)[1], "Torcaza");
  track.noteBirdPresence(false);
  assert.ok(paint().some(([method]) => method === "setLineDash"));
  track.noteBirdPresence(true);
  const confirmed = paint();
  get("setting-show-boxes").checked = false;
  const blank = paint();
  assert.ok(blank.some(([method]) => method === "clearRect"));
  assert.ok(!blank.some(([method]) => method === "fillText"));
  get("setting-show-boxes").checked = true;
  assert.deepEqual(paint(), confirmed);
  now += 1500;
  assert.deepEqual(paint(), blank);
});

test("a companion, a person or a pet cannot hide behind a retained marker", (t) => {
  let now = 10000;
  t.mock.method(Date, "now", () => now);
  setRecording(true);
  const bird = confirmBird();
  const one = paint();
  assert.deepEqual(paint(), []);
  recentSureBirds.push({ ...bird }, { ...bird, x: 1050, score: 0.55 });
  const two = paint();
  assert.equal(two.filter(([method]) => method === "clip").length, 2);
  assert.equal(two.filter(([method]) => method === "fillText").length, 1);
  get("setting-min-score").value = "65";
  assert.ok(paint().some(([method]) => method === "setLineDash"));
  confirmBird();
  assert.deepEqual(paint(), one);
  for (const name of ["person", "dog"]) addBlocker({ ...region(), x: 800, name, t: now });
  assert.equal(paint().filter(([method]) => method === "fillText").length, 3);
  now += 2500;
  assert.deepEqual(paint(region()), one);
  resetBlockers();
  assert.deepEqual(paint(region()), one);
  assert.deepEqual(paint(region()), []);
});

test("a retained marker respects preview geometry and never skips a Multivista or paused repaint", (t) => {
  t.mock.method(Date, "now", () => 10000);
  setRecording(true);
  confirmBird();
  const portrait = paint();
  assert.deepEqual(paint(), []);
  canvas.clientHeight -= 32;
  const resized = paint();
  assert.ok(resized.length);
  assert.notDeepEqual(resized, portrait);
  window.devicePixelRatio = 2.75;
  assert.ok(paint().length);
  events.dispatchEvent(new Event("contextrestored"));
  assert.ok(paint().length);
  setZone(zone());
  const marked = paint();
  assert.ok(marked.some(([method]) => method === "strokeRect"));
  assert.deepEqual(paint(), []);
  location.hostname = "phone.local";
  location.search = "?diag";
  env.initPrivateHost();
  env.initMultivistaMode();
  assert.equal(env.IS_MULTIVISTA, true);
  assert.deepEqual(paint(), marked);
  assert.deepEqual(paint(), marked);
  setWatching(false);
  const stopped = paint();
  assert.ok(stopped.some(([method]) => method === "clearRect"));
  assert.ok(!stopped.some(([method]) => method === "fillText"));
});

test("repaint a fixed zone on a change of preview, pixel density, video shape or context restoration", () => {
  setZone(zone());
  drawOverlay();
  canvas.clientHeight -= 30;
  drawOverlay();
  window.devicePixelRatio = 2.75;
  drawOverlay();
  assert.equal(canvas.width, Math.round(390 * 2.75));
  assert.equal(canvas.height, Math.round(580 * 2.75));
  video.videoHeight = 1920;
  drawOverlay();
  assert.notDeepEqual(marks("strokeRect")[2], marks("strokeRect")[3]);
  events.dispatchEvent(new Event("contextrestored"));
  drawOverlay();
  canvas.clientWidth = 0;
  drawOverlay();
  canvas.clientWidth = 390;
  drawOverlay();
  drawOverlay();
  assert.equal(clears(), 6);
  assert.equal(marks("strokeRect").length, 6);
});

test("a moving drag and even an in-place change of the search area stay visible", () => {
  location.hostname = "phone.local";
  location.search = "?diag";
  env.initPrivateHost();
  env.initMultivistaMode();
  const box = region();
  track.setLookRegion(box);
  drawOverlay();
  drawOverlay();
  box.x += 80;
  drawOverlay();
  assert.equal(clears(), 2);
  assert.notDeepEqual(marks("strokeRect")[0], marks("strokeRect")[1]);
  const drag = region();
  setZoneDrag(drag);
  drawOverlay();
  drag.w += 10;
  drawOverlay();
  assert.notDeepEqual(marks("strokeRect")[2], marks("strokeRect")[4]);
  setZoneDrag(null);
  get("setting-show-boxes").checked = false;
  drawOverlay();
  drawOverlay();
  assert.equal(clears(), 5);
  assert.equal(marks("strokeRect").length, 6);
});

test("a bird, a predicted box and a tentative sighting refresh until they expire", (t) => {
  let now = 10000;
  t.mock.method(Date, "now", () => now);
  drawOverlay();
  track.keepBox(region());
  track.noteBoxExpiry(now + 400);
  track.noteBirdPresence(true);
  drawOverlay();
  now += 401;
  drawOverlay({ ...region(), x: 425 });
  assert.equal(marks("fillText").length, 2);
  drawOverlay();
  drawOverlay();
  assert.equal(clears(), 4);
  track.keepNearMiss(region());
  track.noteNearMissExpiry();
  drawOverlay();
  assert.equal(marks("fillText").length, 3);
  now += 1500;
  drawOverlay();
  drawOverlay();
  assert.equal(clears(), 6);
});

test("the people and pet markers still draw and expire with bird boxes disabled", (t) => {
  let now = 10000;
  t.mock.method(Date, "now", () => now);
  get("setting-show-boxes").checked = false;
  drawOverlay();
  addBlocker({ ...region(), name: "person", t: now });
  addBlocker({ ...region(), name: "dog", t: now });
  drawOverlay();
  assert.equal(marks("fillText").length, 2);
  now += 2500;
  drawOverlay();
  assert.equal(clears(), 3);
  assert.equal(marks("fillText").length, 2);
  resetBlockers();
  drawOverlay();
  drawOverlay();
  assert.equal(clears(), 4);
});

test("page resume, canvas reset and in-place zone edits repaint before the next idle skip", () => {
  const selected = zone();
  setZone(selected);
  drawOverlay();
  selected.x += 0.05;
  drawOverlay();
  assert.notDeepEqual(marks("strokeRect")[0], marks("strokeRect")[1]);
  for (const name of ["pageshow", "visibilitychange"]) {
    page.dispatchEvent(new Event(name));
    drawOverlay();
    drawOverlay();
  }
  canvas.width = 1;
  drawOverlay();
  drawOverlay();
  assert.equal(clears(), 5);
  assert.equal(marks("strokeRect").length, 5);
  assert.equal(canvas.width, 780);
});
