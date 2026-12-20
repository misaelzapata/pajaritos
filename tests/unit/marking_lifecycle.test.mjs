import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import "./app_modules.mjs";

const geometry = await import("../../app/js/core/geometry.js");
const { markSquare } = await import("../../app/js/identify/mark-square.js");

function surface() {
  const handlers = new Map();
  let capture;
  const classes = new Set();
  return {
    width: 320,
    height: 240,
    classes,
    handlers,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 240 }),
    setPointerCapture(id) {
      capture = id;
    },
    hasPointerCapture(id) {
      return capture === id;
    },
    releasePointerCapture() {
      capture = undefined;
    },
    classList: {
      add(key) {
        classes.add(key);
      },
      remove(key) {
        classes.delete(key);
      },
    },
    addEventListener(type, fn) {
      handlers.set(type, fn);
    },
    removeEventListener(type, fn) {
      if (handlers.get(type) === fn) handlers.delete(type);
    },
    send(type, id = 1, x = 0, y = 0) {
      handlers.get(type)?.({ type, pointerId: id, clientX: x, clientY: y, preventDefault() {} });
    },
  };
}

for (const interruption of ["pointercancel", "lostpointercapture", "cancel"]) {
  test("photo marking discards a large uncommitted square on " + interruption, async () => {
    const canvas = surface();
    const drawings = [];
    const job = markSquare(canvas, (value) => drawings.push(value));
    canvas.send("pointerdown", 1, 30, 20);
    canvas.send("pointermove", 1, 150, 120);
    assert.equal(drawings.at(-1).w, 120);
    if (interruption === "cancel") job.cancel();
    else canvas.send(interruption);
    canvas.send("pointerup");
    assert.equal(await job.done, null);
    assert.equal(drawings.at(-1), null);
    assert.equal(canvas.handlers.size, 0);
    assert.equal(canvas.classes.size, 0);
    assert.equal(canvas.hasPointerCapture(1), false);
  });
}

test("only the original finger can finish a mark, a short tap keeps the tool active", async () => {
  const canvas = surface();
  const job = markSquare(canvas, () => {});
  canvas.send("pointerdown");
  canvas.send("pointermove", 1, 4, 4);
  canvas.send("pointerup");
  assert.ok(canvas.classes.has("is-marking"));
  canvas.send("pointerdown", 1, 10, 20);
  canvas.send("pointermove", 1, 80, 90);
  canvas.send("pointerdown", 2, 65, 40);
  canvas.send("pointermove", 2, 40, 40);
  canvas.send("pointercancel", 2);
  canvas.send("pointerup", 2);
  assert.ok(canvas.classes.has("is-marking"));
  canvas.send("pointerup", 1, 110, 120);
  assert.deepEqual(await job.done, { x: 10, y: 20, w: 100, h: 100 });
  assert.equal(canvas.handlers.size, 0);
});

const zoneSource = readFileSync(new URL("../../app/js/screens/zone-marking.js", import.meta.url), "utf8")
  .replace(/^import [^;]+;$/gm, "")
  .replaceAll("export function", "function");
function zoneFixture() {
  const controls = new Map();
  const get = (id) => {
    if (!controls.has(id)) controls.set(id, surface());
    return controls.get(id);
  };
  const canvas = surface();
  const state = {
    zone: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
    zoneDrag: null,
    markingZone: false,
    document: surface(),
    overlayCanvas: canvas,
    $: get,
    RUNTIME_DOM_NAMES: { zoneNotice: "notice" },
    setZoneDrag(value) {
      state.zoneDrag = value;
    },
    setZone(value) {
      state.zone = value;
    },
    setMarkingZone(value) {
      state.markingZone = value;
    },
    pointerToFramePoint: ({ clientX: x, clientY: y }) => ({ x, y }),
    frameWidth: () => 320,
    frameHeight: () => 240,
    isCameraRunning: () => true,
    cameraOrientation: () => "portrait",
    showText(id, value) {
      get(id).textContent = value;
    },
    drawOverlay() {},
    resetMotionBackground() {},
    renderZoneControls() {},
    storeZoneForOrientation() {},
    noteZoneOrientation() {},
    saved: 0,
    storeSettings() {
      state.saved++;
    },
  };
  vm.runInNewContext(zoneSource, state);
  state.initZoneMarking();
  state.initZoneMarking2();
  return { state, canvas, get };
}

test("leaving Watch or losing a touch cannot replace the previous feeder zone", async () => {
  const { state, canvas, get } = zoneFixture();
  const original = state.zone;
  for (const action of ["leave", "pointercancel", "lostpointercapture"]) {
    await get("zone-toggle").onclick();
    canvas.send("pointerdown", 1, 20, 20);
    canvas.send("pointermove", 1, 160, 120);
    if (action === "leave") state.leaveZoneMarking();
    else canvas.send(action);
    canvas.send("pointerup");
    assert.equal(state.zone, original);
    assert.equal(state.zoneDrag, null);
    assert.equal(state.markingZone, false);
    assert.equal(get("notice").textContent, "");
    assert.equal(state.saved, 0);
  }
  await get("zone-toggle").onclick();
  canvas.send("pointerdown", 1, 32, 24);
  canvas.send("pointermove", 1, 140, 110);
  canvas.send("pointerup", 2);
  assert.equal(state.saved, 0);
  canvas.send("pointerup", 1, 192, 144);
  assert.equal(state.saved, 1);
  assert.deepEqual({ ...state.zone }, { x: 0.1, y: 0.1, w: 0.5, h: 0.5 });
});

test("the final overlay reads layout with the result notice already in place", async () => {
  for (const [end, notice] of [
    [160, "watch.doneTheAppWillLookCloselyThere"],
    [24, "watch.thatSTooSmallTryAgain"],
  ]) {
    const { state, canvas, get } = zoneFixture();
    await get("zone-toggle").onclick();
    const notices = [];
    state.drawOverlay = () => notices.push(get("notice").textContent);
    canvas.send("pointerdown", 1, 20, 20);
    canvas.send("pointerup", 1, end, end);
    assert.deepEqual(notices, [notice]);
    assert.equal(get("notice").textContent, notice);
    assert.equal(state.saved, end === 160 ? 1 : 0);
  }
});

test("a late camera permission does not reopen marking on another tab", async () => {
  const { state, get } = zoneFixture();
  state.isCameraRunning = () => false;
  let permit;
  state.openCamera = () =>
    new Promise((resolve) => {
      permit = resolve;
    });
  const pending = get("zone-toggle").onclick();
  state.leaveZoneMarking();
  permit();
  await pending;
  assert.equal(state.markingZone, false);
  assert.equal(state.saved, 0);
});

const overlaySource = readFileSync(new URL("../../app/js/screens/watch-overlay.js", import.meta.url), "utf8")
  .replace(/^import [^;]+;$/gm, "")
  .replace(/^export /gm, "");

test("the feeder mark and the finger still agree when browser bars change only the viewfinder height", () => {
  const zone = { x: 360, y: 180, w: 320, h: 240 };
  for (const ratio of [2, 1.25]) {
    let writes = 0;
    let transform, stroke;
    const context = {
      clearRect() {},
      setLineDash() {},
      setTransform(...values) {
        transform = values;
      },
      strokeRect(...values) {
        stroke = values;
      },
    };
    const canvas = {
      clientWidth: 869,
      clientHeight: 638,
      getContext: () => context,
      getBoundingClientRect: () => ({ left: 28, top: 146, width: canvas.clientWidth, height: canvas.clientHeight }),
    };
    for (const dimension of ["width", "height"]) {
      let size = 0;
      Object.defineProperty(canvas, dimension, {
        get: () => size,
        set(value) {
          size = Math.trunc(value);
          writes++;
        },
      });
    }
    const state = {
      ...geometry,
      window: { devicePixelRatio: ratio },
      $: (id) => (id === "camera-overlay" ? canvas : { checked: false }),
      watching: false,
      frameWidth: () => 1280,
      frameHeight: () => 720,
      zoneDrag: zone,
    };
    vm.runInNewContext(overlaySource, state);
    for (const height of [638, 576, 638]) {
      canvas.clientHeight = height;
      state.drawOverlay();
      assert.equal(canvas.width, Math.round(869 * ratio));
      assert.equal(canvas.height, Math.round(height * ratio));
      const before = writes;
      state.drawOverlay();
      assert.equal(writes, before);
      const point = state.pointerToFramePoint({
        clientX: 28 + (stroke[0] * transform[0] * canvas.clientWidth) / canvas.width,
        clientY: 146 + (stroke[1] * transform[3] * canvas.clientHeight) / canvas.height,
      });
      assert.ok(Math.abs(point.x - zone.x) < 0.01 && Math.abs(point.y - zone.y) < 0.01);
    }
  }
});

test("a finger in a photo's empty band does nothing and a valid drag stops at the image", async () => {
  const canvas = surface();
  canvas.width = 180;
  canvas.height = 320;
  canvas.getBoundingClientRect = () => ({ left: 20, top: 5, width: 640, height: 320 });
  const job = markSquare(canvas, () => {});
  canvas.send("pointerdown", 1, 40, 20);
  canvas.send("pointerup", 1, 380, 300);
  assert.equal(canvas.hasPointerCapture(1), false);
  assert.ok(canvas.classes.has("is-marking"));
  canvas.send("pointerdown", 1, 340, 65);
  canvas.send("pointerup", 1, 630, 95);
  assert.deepEqual(await job.done, { x: 90, y: 60, w: 90, h: 90 });
});

test("watch corners come from the same frame, with independent guard, zone and diagnostic displays", () => {
  const calls = [];
  const drawing = {
    setTransform() {},
    clearRect() {},
    setLineDash() {},
    save() {},
    restore() {},
    beginPath() {},
    clip() {},
    rect(...args) {
      calls.push(["clip", ...args]);
    },
    translate(...args) {
      calls.push(["move", ...args]);
    },
    strokeRect(...args) {
      calls.push(["rectangle", ...args]);
    },
  };
  const canvas = {
    clientWidth: 640,
    clientHeight: 320,
    getContext: () => drawing,
    getBoundingClientRect: () => ({ left: 10, top: 15, width: 640, height: 320 }),
  };
  const show = { checked: true };
  const frame = { c: {}, n: 7 };
  const primary = { x: 5, y: 30, w: 40, h: 80, frame, score: 0.93 };
  const other = { ...primary, x: 65, score: 0.84 };
  const state = {
    ...geometry,
    $: (id) => (id === "camera-overlay" ? canvas : show),
    watching: true,
    recording: true,
    window: { devicePixelRatio: 1.25 },
    frameWidth: () => 180,
    frameHeight: () => 320,
    zoneInPixels: () => null,
    zoneDrag: null,
    blockers: [],
    IS_MULTIVISTA: false,
    lookRegion: { x: 20, y: 40, w: 120, h: 230 },
    lastBox: primary,
    lastBoxUntil: Date.now() + 10000,
    birdPresent: true,
    nearMissBox: null,
    currentSpeciesName: "Hornero",
    nameTag: (value) => value,
    t: (key) => key,
    minScore: () => 0.5,
    recentSureBirds: [
      primary,
      { ...primary, x: 7 },
      other,
      { ...other, y: 31 },
      { ...other, y: 160, score: 0.44 },
      { ...other, x: 123, frame: { c: frame.c, n: 6 } },
    ],
    drawMarker(context, kind, x, y, w, h, label, width, height) {
      calls.push([kind, x, y, w, h, label, width, height]);
    },
  };
  vm.runInNewContext(overlaySource, state);
  const paint = () => {
    calls.length = 0;
    state.drawOverlay();
    const marks = calls.filter(([key]) => !["rectangle", "move", "clip"].includes(key));
    for (const call of calls) {
      if (call[0] === "move") assert.deepEqual(call, ["move", 230, 0]);
      if (call[0] === "clip") assert.deepEqual(call, ["clip", 0, 0, 180, 320]);
    }
    assert.equal(calls.filter(([key]) => key === "clip").length, marks.length);
    return marks;
  };
  const expected = [
    ["bird", 65, 30, 40, 80, "", 180, 320],
    ["unsure", 65, 160, 40, 80, "", 180, 320],
    ["bird", 5, 30, 40, 80, "Hornero", 180, 320],
  ];
  assert.deepEqual(paint(), expected);
  assert.equal(
    calls.some(([key]) => key === "rectangle"),
    false,
  );
  assert.deepEqual(paint(), expected);
  state.IS_MULTIVISTA = true;
  assert.deepEqual(paint(), expected);
  assert.deepEqual(
    calls.find(([key]) => key === "rectangle"),
    ["rectangle", 250, 40, 120, 230],
  );
  state.lastBox = { ...primary, frame: null };
  assert.deepEqual(paint(), [expected[2]]);
  state.lastBoxUntil = 0;
  assert.deepEqual(paint(), []);
  state.nearMissBox = primary;
  state.nearMissUntil = Date.now() + 10000;
  assert.equal(paint()[0][0], "unsure");
  show.checked = false;
  state.zoneDrag = primary;
  state.blockers = [
    { ...other, name: "dog", t: Date.now() },
    { ...other, name: "cat", t: Date.now() - 4000 },
  ];
  assert.deepEqual(paint(), [["blocker", 65, 30, 40, 80, "box.dog", 180, 320]]);
  assert.deepEqual(
    calls.find(([key]) => key === "rectangle"),
    ["rectangle", 235, 30, 40, 80],
  );
  assert.equal(state.pointerToFramePoint({ clientX: 100, clientY: 40 }), null);
  assert.equal(state.pointerToFramePoint({ clientX: 100, clientY: 40 }, true).x, 0);
  assert.equal(state.pointerToFramePoint({ clientX: 255, clientY: 45 }).x, 15);
});

test("rounded finder pixels map back to the exact right and bottom edges of an offset photo tile", async () => {
  const code = readFileSync(new URL("../../app/js/identify/region-look.js", import.meta.url), "utf8")
    .replace(/^import [^;]+;$/gm, "")
    .replace(/^export /gm, "");
  const state = {
    document: { createElement: () => ({ getContext: () => ({ drawImage() {} }) }) },
    releaseCanvas() {},
    async lookWithTimeout(canvas) {
      return [
        { class: "bird", score: 0.9, bbox: [canvas.width / 2, canvas.height / 2, canvas.width / 2, canvas.height / 2] },
      ];
    },
  };
  vm.runInNewContext(code, state);
  for (const region of [
    { x: 53, y: 17, w: 1301, h: 531 },
    { x: 7, y: 12, w: 405, h: 1203 },
  ]) {
    const [box] = await state.birdsInRegion({}, region, { finder: {} }, () => true);
    assert.ok(Math.abs(box.x + box.w - (region.x + region.w)) < 0.001);
    assert.ok(Math.abs(box.y + box.h - (region.y + region.h)) < 0.001);
  }
});
