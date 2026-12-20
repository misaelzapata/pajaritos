// Playback uses the time of the frame on screen and the bounds of the contained video.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import "./app_modules.mjs";

const geometry = await import("../../app/js/core/geometry.js");

const videoSource = readFileSync(new URL("../../app/js/screens/visit-track.js", import.meta.url), "utf8")
  .replace(/^import [^;]+;$/gm, "")
  .replace(/^export /gm, "");

function playbackFixture(clock, reduced = false) {
  const events = {},
    draws = [],
    calls = [],
    pending = new Map();
  let id = 0,
    reads = 0,
    resize;
  const motion = {
    matches: reduced,
    addEventListener(_, fn) {
      this.update = fn;
    },
  };
  const canvas = { hidden: true };
  const button = { classList: { toggle() {} }, setAttribute() {} };
  const dimensions = { left: 10.25, top: 32.5, width: 640.5, height: 320 };
  const request = (fn) => {
    const handle = id++;
    pending.set(handle, fn);
    return handle;
  };
  const cancel = (handle) => {
    pending.delete(handle);
  };
  const video = {
    parentElement: { getBoundingClientRect: () => ({ ...dimensions }) },
    videoWidth: 180,
    videoHeight: 320,
    getBoundingClientRect() {
      reads++;
      return { ...dimensions };
    },
    paused: false,
    ended: false,
    seeking: false,
    currentTime: 5,
    addEventListener(name, fn) {
      events[name] = fn;
    },
    requestVideoFrameCallback: clock ? request : undefined,
    cancelVideoFrameCallback: clock ? cancel : undefined,
  };
  const context = {
    save() {},
    restore() {},
    translate(...args) {
      calls.push(["at", ...args]);
    },
    beginPath() {},
    rect(...args) {
      calls.push(["rect", ...args]);
    },
    clip() {},
  };
  const state = {
    ...geometry,
    $: (key) => ({ "visit-track": canvas, "visit-video": video, "video-track": button })[key],
    matchMedia: () => motion,
    ResizeObserver: class {
      constructor(fn) {
        resize = fn;
      }
      observe() {}
    },
    requestAnimationFrame: request,
    cancelAnimationFrame: cancel,
    trackCanvasContext: () => context,
    trackMarkerAt(marker, looks, time, width, height, words) {
      draws.push([time, width, height, words.name]);
    },
    trackLooks: (looks) => looks,
    routeLooks: (looks) => looks,
    trackLayout() {},
    paintTrack() {},
    paintTrackMarker() {},
    displayLocale: () => "es-AR",
    t: (key) => key,
  };
  vm.runInNewContext(videoSource, state);
  state.initVisitTrack();
  state.resetVisitTrack({ looks: [{}] }, "Hornero");
  button.onclick();
  function frame(time) {
    assert.equal(pending.size, 1);
    const [[handle, fn]] = pending;
    pending.delete(handle);
    fn(92, clock ? { mediaTime: time } : undefined);
  }
  return {
    draws,
    calls,
    pending,
    frame,
    events,
    canvas,
    video,
    button,
    state,
    motion,
    dimensions,
    resize,
    reads: () => reads,
  };
}
test("the presented visit frame drives the marker, including resize, seek and visit switches", () => {
  const f = playbackFixture(true);
  assert.equal(f.canvas.hidden, true);
  assert.equal(f.pending.has(0), true);
  f.frame(1.25);
  assert.deepEqual(f.draws.at(-1), [1.25, 180, 320, "Hornero"]);
  assert.deepEqual(f.calls.slice(-2), [
    ["at", 230.25, 0],
    ["rect", 0, 0, 180, 320],
  ]);
  f.frame(1.5);
  assert.equal(f.reads(), 1);
  f.dimensions.height = 240;
  f.resize();
  assert.equal(f.reads(), 2);
  assert.deepEqual(f.draws.at(-1), [1.5, 135, 240, "Hornero"]);
  assert.deepEqual(f.calls.at(-2), ["at", 252.75, 0]);
  const stale = [...f.pending.values()][0];
  f.video.seeking = true;
  f.events.seeking();
  assert.equal(f.pending.size, 0);
  assert.equal(f.canvas.hidden, true);
  f.video.seeking = false;
  f.events.seeked();
  stale(98, { mediaTime: 1.75 });
  assert.equal(f.canvas.hidden, true);
  f.frame(4.75);
  assert.equal(f.canvas.hidden, false);
  assert.equal(f.draws.at(-1)[0], 4.75);
  const previous = [...f.pending.values()][0];
  f.state.resetVisitTrack({ looks: [{}] }, "Cardenal");
  assert.equal(f.canvas.hidden, true);
  f.button.onclick();
  previous(104, { mediaTime: 4.9 });
  assert.equal(f.canvas.hidden, true);
  f.frame(0.25);
  assert.deepEqual(f.draws.at(-1), [0.25, 135, 240, "Cardenal"]);
  f.video.paused = true;
  f.events.pause();
  assert.equal(f.pending.size, 0);
  assert.equal(f.draws.at(-1)[0], 0.25);
  f.events.seeking();
  f.video.currentTime = 7;
  f.events.seeked();
  assert.equal(f.draws.at(-1)[0], 7);
  f.button.onclick();
  assert.equal(f.canvas.hidden, true);
});

test("older video clocks and reduced motion use currentTime without duplicate callbacks", () => {
  const f = playbackFixture(false);
  f.events.play();
  f.frame();
  assert.equal(f.draws.at(-1)[0], 5);
  f.video.currentTime = 6;
  f.motion.matches = true;
  f.motion.update();
  assert.equal(f.draws.at(-1)[0], 6);
  assert.equal(f.pending.size, 0);
  f.video.currentTime = 7;
  f.events.timeupdate();
  assert.equal(f.draws.at(-1)[0], 7);
  f.motion.matches = false;
  f.motion.update();
  assert.equal(f.pending.size, 1);
  f.button.onclick();
  assert.equal(f.pending.size, 0);
  const still = playbackFixture(true, true);
  assert.equal(still.pending.size, 0);
  assert.equal(still.draws.at(-1)[0], 5);
});

test("a fractional zoom maps the last video pixel exactly to the corner of the overlay", () => {
  const source = readFileSync(new URL("../../app/js/track/track-paint.js", import.meta.url), "utf8")
    .replace(/^import [^;]+;$/gm, "")
    .replace(/^export /gm, "");
  const state = { devicePixelRatio: 2.625, matchMedia: () => ({ matches: false }) };
  vm.runInNewContext(source, state);
  let sx, sy;
  const canvas = {
    getContext: () => ({
      clearRect() {},
      setTransform(x, a, b, y) {
        sx = x;
        sy = y;
      },
    }),
  };
  state.trackCanvasContext(canvas, 861.25, 561.5);
  assert.ok(Math.abs(sx * 861.25 - canvas.width) < 0.001);
  assert.ok(Math.abs(sy * 561.5 - canvas.height) < 0.001);
});
