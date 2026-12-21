// The phone watches with COCO. Only the second finder can confirm a saved visit automatically.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Script } from "node:vm";

const read = (path) => readFileSync(new URL("../../app/js/" + path, import.meta.url), "utf8");
const recheck = read("photos/photo-recheck.js");
const info = read("visits/visit-info.js");
const finder = read("finder/finder.js");

function section(source, start, end) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first + start.length);
  assert.ok(first >= 0 && last > first, "missing source for " + start);
  return source.slice(first, last).replace(/^export /gm, "");
}

// Use the production decisions, thresholds, thumbnail decoder and visibility helpers in a fresh realm per test.
const confirmation = new Script(
  [
    section(info, "export function isVisitListed(", "export function slugify("),
    section(info, "export function dataUrlToBlob(", "const mainSpeciesName"),
    section(finder, "export function rescaleBirdScore(", "export async function lookWithTimeout("),
    section(finder, "export const CONFIRMATION_FINDER_ID", "let confirmationFinder ="),
    section(finder, "export function currentConfirmationFinder(", "export function configureFinderDetect("),
    section(recheck, "async function confirmationLookScore(", "export function noteActivity("),
    "({ prepareVisitConfirmation, confirmVisitFromPhotos, visitConfirmation, setVisitConfirmation,",
    "   currentConfirmationFinder, isVisitListed, isVisitConfirmationSettled })",
  ].join("\n"),
  { filename: "visit-confirmation-slices.js" },
);

const photo = () => new Blob(["synthetic"], { type: "image/jpeg" });
const bird = (score) => ({ class: "bird", score, bbox: [1, 2, 3, 4] });
const invalidThumb = "data:image/jpeg;base64,???";

function fixture(t, { ready = true, linked = false } = {}) {
  const visit = { recordedAt: 1000, photo: photo(), uncertainBird: true };
  const calls = { coco: 0, loads: 0, retired: 0, thumbs: 0, decoded: [], bitmaps: [], canvases: [], looks: [], effects: [] };
  const tuned = {
    id: "tuned",
    birdThreshold: 0.85,
    async detect(canvas, limit, minimum) {
      calls.looks.push([canvas.source, limit, minimum]);
      return state.detect(canvas);
    },
  };
  const state = {
    IS_TWO_STEP_ENABLED: true,
    IS_MULTIVISTA: linked,
    recording: false,
    isRecorderRunning: () => true,
    async yieldToPage() {},
    withTimeout: (task) => task,
    finder: {
      id: "basic",
      detect() {
        calls.coco++;
        return [];
      },
    },
    confirmationFinder: ready ? tuned : null,
    async loadConfirmationFinder() {
      calls.loads++;
      return api.currentConfirmationFinder();
    },
    noteConfirmationLook() {},
    noteConfirmationLookMs() {},
    performance,
    retireConfirmationFinder(failed) {
      if (failed !== state.confirmationFinder) return;
      state.confirmationFinder = null;
      calls.retired++;
    },
    detect: () => [bird(0.85)],
    Blob,
    atob(value) {
      calls.thumbs++;
      return atob(value);
    },
    async createImageBitmap(source) {
      calls.decoded.push(source);
      await state.onDecode?.();
      const bitmap = {
        source,
        width: 120,
        height: 80,
        closed: 0,
        close() {
          this.closed++;
        },
      };
      calls.bitmaps.push(bitmap);
      return bitmap;
    },
    document: {
      createElement() {
        const canvas = {
          getContext: () => ({
            drawImage(bitmap) {
              state.onDraw?.();
              canvas.source = bitmap.source;
            },
          }),
        };
        calls.canvases.push(canvas);
        return canvas;
      },
    },
    visits: [visit],
    history: [],
    HISTORY_KEY: "history",
    readHistory: () => state.history.slice(),
    addToHistory: (entry) => state.history.push([entry.recordedAt]),
    localStorage: {
      setItem(key, value) {
        state.history = JSON.parse(value);
      },
    },
    changeVisit: (entry, key, value) => (entry[key] = value),
    autoSaveVisit: () => calls.effects.push("save"),
    storeVisit: () => calls.effects.push("store"),
    renderVisits: () => calls.effects.push("render"),
    uploadVisitData: () => calls.effects.push("upload"),
    wireClockTime: String,
    formatPercent: String,
    log() {},
  };
  const api = confirmation.runInNewContext(state);
  t.after(() => {
    assert.equal(calls.coco, 0, "the watching finder never confirms its own detection");
    for (const bitmap of calls.bitmaps) assert.equal(bitmap.closed, 1, "close each bitmap exactly once");
    for (const canvas of calls.canvases) assert.deepEqual([canvas.width, canvas.height], [0, 0]);
  });
  function prepare() {
    const pending = api.prepareVisitConfirmation(visit);
    if (pending) {
      assert.equal(api.isVisitListed(visit), false);
      assert.deepEqual({ ...visit.confirmation }, { by: null, pending: true });
    }
    return pending;
  }
  function expectDeferred() {
    assert.equal(api.isVisitListed(visit), true);
    assert.deepEqual({ ...visit.confirmation }, { by: null, requested: true });
    assert.equal(api.isVisitConfirmationSettled(visit), false);
  }
  return { api, calls, prepare, expectDeferred, state, tuned, visit };
}

test("COCO watches while tuned checks the cover, photos and extras only until the first bird", async (t) => {
  const { api, calls, state, prepare, visit } = fixture(t);
  visit.photos = [{ photo: photo() }];
  visit.extras = [{ thumb: "data:image/jpeg;base64,YQ==" }, { thumb: invalidThumb }, { photo: photo() }];
  const responses = [[{ class: "person", score: 1 }], [bird(0.65)], [bird(0.2), bird(0.8)]];
  state.detect = () => responses.shift();
  assert.equal(prepare(), true);
  await api.confirmVisitFromPhotos(visit);
  assert.equal(calls.loads, 0);
  assert.equal(calls.thumbs, 1);
  assert.equal(calls.decoded.length, 3);
  assert.equal(calls.decoded[0], visit.photo);
  assert.equal(calls.decoded[1], visit.photos[0].photo);
  assert.equal(await calls.decoded[2].text(), "a");
  assert.deepEqual(
    calls.looks,
    calls.decoded.map((source) => [source, 10, 0.2]),
  );
  assert.deepEqual({ ...visit.confirmation }, { by: "second-finder", score: 0.47, where: "photo" });
  assert.equal(api.isVisitListed(visit), true);
  assert.equal(visit.uncertainBird, false);
  assert.deepEqual(state.history, [[1000]]);
  assert.deepEqual(calls.effects, ["save", "store", "render"]);
});

test("a weak bird and a strong non-bird leave only the video for idle confirmation", async (t) => {
  const { api, calls, state, prepare, visit } = fixture(t);
  state.detect = () => [bird(0.65), { class: "dog", score: 1 }];
  assert.equal(prepare(), true);
  await api.confirmVisitFromPhotos(visit);
  assert.deepEqual({ ...visit.confirmation }, { by: null, score: (0.5 * 0.65) / 0.85 });
  assert.equal(api.isVisitListed(visit), false);
  assert.deepEqual(calls.effects, ["store", "render"]);
  const idle = api.visitConfirmation(visit);
  state.detect = () => [bird(0.85)];
  await idle.look({ source: "duplicate" }, "photo");
  await idle.look({ source: "frame" }, "frame");
  await idle.look({ source: "later" }, "frame");
  assert.equal(await idle.decide(), true);
  assert.deepEqual(
    calls.looks.map(([source]) => source),
    [visit.photo, "frame"],
  );
  assert.deepEqual({ ...visit.confirmation }, { by: "second-finder", score: 0.5, where: "frame" });
  assert.equal(api.isVisitListed(visit), true);
  assert.deepEqual(calls.effects, ["store", "render", "save"]);
});

test("a near miss cannot be promoted to a confirmed photo by rounding at the threshold", async (t) => {
  const { api, state, prepare, calls, visit } = fixture(t);
  state.detect = () => [bird(0.679)];
  assert.equal(prepare(), true);
  await api.confirmVisitFromPhotos(visit);
  assert.equal(api.isVisitListed(visit), false);
  assert.equal(visit.confirmation.score, (0.5 * 0.679) / 0.85);
  assert.equal(visit.confirmation.score.toFixed(2), "0.40");
  const idle = api.visitConfirmation(visit);
  state.detect = () => [];
  await idle.look({ source: "photo" }, "photo");
  await idle.look({ source: "frame" }, "frame");
  assert.equal(await idle.decide(), false);
  assert.deepEqual(
    calls.looks.map(([source]) => source),
    [visit.photo, "frame"],
  );
  assert.equal(api.isVisitListed(visit), false);
  assert.equal(visit.confirmation.by, null);
  assert.equal(visit.confirmation.frames, true);
});

for (const hasBird of [false, true]) {
  const label = hasBird ? "positive" : "negative";
  test("a legacy rounded 0.40 is rechecked with a fresh photo and a " + label + " frame", async (t) => {
    const { api, calls, state, visit } = fixture(t);
    visit.unconfirmed = true;
    visit.confirmation = { by: null, score: 0.4 };
    state.detect = (canvas) => (canvas.source === "frame" && hasBird ? [bird(0.85)] : []);
    const idle = api.visitConfirmation(visit);
    await idle.look({ source: "photo" }, "photo");
    await idle.look({ source: "frame" }, "frame");
    assert.equal(await idle.decide(), hasBird);
    assert.deepEqual(
      calls.looks.map(([source]) => source),
      ["photo", "frame"],
    );
    assert.equal(api.isVisitListed(visit), hasBird);
    assert.deepEqual(
      { ...visit.confirmation },
      hasBird ? { by: "second-finder", score: 0.5, where: "frame" } : { by: null, score: 0, frames: true },
    );
  });
}

test("a new public visit stays listed offline and is folded only after a completed idle check", async (t) => {
  const { api, calls, state, tuned, prepare, expectDeferred, visit } = fixture(t, { ready: false });
  assert.equal(prepare(), false);
  expectDeferred();
  state.history.push([900], [1000]);
  const offline = api.visitConfirmation(visit);
  await offline.look({}, "photo");
  assert.equal(await offline.decide(), false);
  expectDeferred();
  assert.equal(calls.looks.length, 0);
  state.confirmationFinder = tuned;
  state.detect = () => [];
  const idle = api.visitConfirmation(visit);
  await idle.look({}, "photo");
  await idle.look({}, "frame");
  expectDeferred();
  assert.equal(await idle.decide(), true);
  assert.equal(api.isVisitListed(visit), false);
  assert.deepEqual({ ...visit.confirmation }, { by: null, score: 0, frames: true });
  assert.deepEqual(state.history, [[900]]);
  assert.deepEqual(calls.effects, []);
  const done = api.visitConfirmation(visit);
  await done.look({}, "frame");
  assert.equal(await done.decide(), false);
  assert.equal(calls.looks.length, 2);
});

for (const linked of [false, true]) {
  const label = linked ? "Multivista still checks older visits" : "the existing public library remains visible";
  test(label, async (t) => {
    const { api, calls, state, visit } = fixture(t, { linked });
    state.detect = () => [];
    const idle = api.visitConfirmation(visit);
    await idle.look({}, "photo");
    assert.equal(await idle.decide(), linked);
    assert.equal(api.isVisitListed(visit), !linked);
    assert.equal(calls.loads, Number(linked));
    assert.equal(calls.looks.length, Number(linked));
    if (!linked) assert.equal(visit.confirmation, undefined);
  });
}

test("disabled two-step never changes a visit or loads a model", async (t) => {
  const { api, calls, state, visit, prepare } = fixture(t, { linked: true });
  state.IS_TWO_STEP_ENABLED = false;
  assert.equal(prepare(), false);
  const idle = api.visitConfirmation(visit);
  await idle.look({}, "photo");
  assert.equal(await idle.decide(), false);
  assert.equal(visit.confirmation, undefined);
  assert.equal(calls.loads, 0);
  assert.equal(calls.looks.length, 0);
});

test("an overlapping recording defers confirmation without starting a model load", (t) => {
  const { state, prepare, expectDeferred, calls } = fixture(t, { ready: false });
  state.recording = true;
  assert.equal(prepare(), false);
  expectDeferred();
  assert.equal(calls.loads, 0);
});

for (const interrupt of ["decode", "yield", "finder switch"]) {
  test("a partial negative is discarded on interruption during " + interrupt, async (t) => {
    const { api, state, prepare, expectDeferred, calls, visit } = fixture(t);
    visit.photos = [{ photo: photo() }, { photo: photo() }];
    state.detect = () => [];
    const stop = () => {
      if (calls.decoded.length !== 2) return;
      if (interrupt === "finder switch") state.confirmationFinder = null;
      else state.recording = true;
    };
    if (interrupt === "decode") state.onDecode = stop;
    else state.yieldToPage = stop;
    assert.equal(prepare(), true);
    await api.confirmVisitFromPhotos(visit);
    expectDeferred();
    assert.equal(calls.decoded.length, 2);
    assert.equal(calls.canvases.length, interrupt === "decode" ? 1 : 2);
    assert.equal(calls.looks.length, 1);
    assert.deepEqual(calls.effects, ["save", "store", "render"]);
  });
}

for (const failure of ["missing", "thumbnail", "decode", "draw", "detect"]) {
  test("unusable photo stays listed after " + failure, async (t) => {
    const { api, state, prepare, expectDeferred, calls, visit } = fixture(t);
    const fail = () => {
      throw new Error("synthetic failure");
    };
    if (failure === "missing" || failure === "thumbnail") delete visit.photo;
    if (failure === "thumbnail") visit.thumb = invalidThumb;
    if (failure === "decode") state.onDecode = fail;
    if (failure === "draw") state.onDraw = fail;
    if (failure === "detect") state.detect = fail;
    assert.equal(prepare(), true);
    await api.confirmVisitFromPhotos(visit);
    expectDeferred();
    assert.equal(calls.thumbs, Number(failure === "thumbnail"));
    assert.equal(calls.looks.length, Number(failure === "detect"));
    assert.deepEqual(calls.effects, ["save", "store", "render"]);
  });
}

test("a weak result followed by a malformed thumbnail cannot hide a partly checked visit", async (t) => {
  const { api, state, prepare, expectDeferred, calls, visit } = fixture(t);
  visit.photos = [{ thumb: invalidThumb }];
  state.detect = () => [bird(0.65)];
  assert.equal(prepare(), true);
  await api.confirmVisitFromPhotos(visit);
  expectDeferred();
  assert.equal(calls.looks.length, 1);
  assert.equal(calls.thumbs, 1);
});

test("a damaged cover cannot prevent confirmation by a good extra photo", async (t) => {
  const { api, prepare, calls, visit } = fixture(t);
  delete visit.photo;
  visit.thumb = invalidThumb;
  visit.extras = [{ photo: photo() }];
  assert.equal(prepare(), true);
  await api.confirmVisitFromPhotos(visit);
  assert.equal(calls.thumbs, 1);
  assert.deepEqual(calls.decoded, [visit.extras[0].photo]);
  assert.equal(api.isVisitListed(visit), true);
  assert.deepEqual({ ...visit.confirmation }, { by: "second-finder", score: 0.5, where: "photo" });
});

test("deletion during decode releases the bitmap without redrawing, storing or reviving the visit", async (t) => {
  const { api, state, prepare, calls, visit } = fixture(t);
  assert.equal(prepare(), true);
  state.onDecode = () => state.visits.pop();
  await api.confirmVisitFromPhotos(visit);
  assert.equal(calls.bitmaps.length, 1);
  assert.equal(calls.canvases.length, 0);
  assert.equal(calls.looks.length, 0);
  assert.deepEqual(calls.effects, []);
  assert.deepEqual(state.history, []);
  assert.deepEqual(state.visits, []);
});

test("a manual bird mark during decode wins and prevents a second save or upload", async (t) => {
  const { api, state, prepare, calls, visit } = fixture(t);
  assert.equal(prepare(), true);
  state.onDecode = () => api.setVisitConfirmation(visit, false, { by: "person" });
  await api.confirmVisitFromPhotos(visit);
  assert.equal(calls.canvases.length, 0);
  assert.equal(calls.looks.length, 0);
  assert.deepEqual(visit.confirmation, { by: "person" });
  assert.deepEqual(calls.effects, ["save", "store", "render", "upload"]);
  assert.deepEqual(state.history, [[1000]]);
});

test("a manual non-bird decision takes precedence over an in-progress idle positive", async (t) => {
  const { api, state, prepare, tuned, calls, visit } = fixture(t, { ready: false });
  assert.equal(prepare(), false);
  state.confirmationFinder = tuned;
  const idle = api.visitConfirmation(visit);
  await idle.look({}, "frame");
  assert.equal(calls.looks.length, 1);
  api.setVisitConfirmation(visit, true, { by: "person", bird: false });
  assert.equal(await idle.decide(), false);
  assert.deepEqual(visit.confirmation, { by: "person", bird: false });
  assert.equal(api.isVisitListed(visit), false);
  assert.deepEqual(calls.effects, ["store", "render", "upload"]);
});

for (const failure of ["stopped", "silent"]) {
  test("a second finder that has " + failure + " is retired at the first photo and later visits are listed at once", async (t) => {
    const { api, state, prepare, expectDeferred, calls, visit } = fixture(t);
    visit.photos = [{ photo: photo() }, { photo: photo() }];
    if (failure === "stopped")
      state.detect = () => {
        throw new Error("worker stopped");
      };
    else {
      state.detect = () => new Promise(() => {});
      state.withTimeout = () => Promise.reject(Object.assign(new Error("timeout"), { code: "timeout" }));
    }
    assert.equal(prepare(), true);
    await api.confirmVisitFromPhotos(visit);
    expectDeferred();
    assert.equal(calls.looks.length, 1, "the other photos would only repeat the wait");
    assert.equal(calls.retired, 1);
    assert.equal(api.currentConfirmationFinder(), null);
    assert.deepEqual(calls.effects, ["save", "store", "render"]);
    const next = { recordedAt: 2000, photo: photo() };
    state.visits.push(next);
    assert.equal(api.prepareVisitConfirmation(next), false);
    assert.equal(api.isVisitListed(next), true);
    assert.deepEqual({ ...next.confirmation }, { by: null, requested: true });
    assert.equal(calls.looks.length, 1);
    assert.equal(calls.loads, 1, "a new finder is asked for, with its own retry clock");
  });
}

test("a second finder that fails during the idle check cannot fold a visit on the frames it never saw", async (t) => {
  const { api, state, prepare, calls, visit } = fixture(t);
  state.detect = () => [bird(0.65)];
  assert.equal(prepare(), true);
  await api.confirmVisitFromPhotos(visit);
  assert.equal(api.isVisitListed(visit), false);
  const idle = api.visitConfirmation(visit);
  let frames = 0;
  state.detect = () => {
    if (++frames === 1) return [];
    throw new Error("worker stopped");
  };
  await idle.look({ source: "first" }, "frame");
  await idle.look({ source: "second" }, "frame");
  await idle.look({ source: "third" }, "frame");
  assert.equal(calls.retired, 1);
  assert.equal(calls.looks.length, 3, "nothing is sent to a retired finder");
  assert.equal(await idle.decide(), true);
  assert.equal(api.isVisitListed(visit), true);
  assert.equal(visit.confirmation, null);
});

test("the idle re-check waits one minute at most for the second finder's download", async (t) => {
  const { api, state, prepare, expectDeferred, calls } = fixture(t, { ready: false });
  assert.equal(prepare(), false);
  const limits = [];
  state.loadConfirmationFinder = () => new Promise(() => {});
  state.withTimeout = (task, ms) => {
    limits.push(ms);
    return Promise.reject(Object.assign(new Error("timeout"), { code: "timeout" }));
  };
  const idle = api.visitConfirmation(state.visits[0]);
  await idle.look({ source: "photo" }, "photo");
  await idle.look({ source: "frame" }, "frame");
  assert.equal(await idle.decide(), false);
  assert.deepEqual(limits, [60000]);
  assert.equal(calls.looks.length, 0);
  expectDeferred();
});

test("the public app confirms on the phone: listed while it cannot look, folded and kept when no bird is seen, back on a person's word", async (t) => {
  const { api, state, tuned, prepare, expectDeferred, calls, visit } = fixture(t, { ready: false, linked: false });
  assert.equal(state.IS_MULTIVISTA, false);
  // Offline, no room or a load error: the visit is listed as any other.
  assert.equal(prepare(), false);
  expectDeferred();
  assert.equal(calls.loads, 1, "the file is asked for in the background, with no prompt");
  // The second finder is ready for the next visit and sees no bird in its photos.
  state.confirmationFinder = tuned;
  state.detect = () => [bird(0.3), { class: "person", score: 0.99 }];
  const next = { recordedAt: 2000, photo: photo(), blob: new Blob(["video"]) };
  state.visits.push(next);
  state.history.push([2000]);
  assert.equal(api.prepareVisitConfirmation(next), true);
  await api.confirmVisitFromPhotos(next);
  assert.equal(next.unconfirmed, true);
  assert.equal(api.isVisitListed(next), false);
  assert.ok(state.visits.includes(next), "an unconfirmed visit is kept");
  assert.ok(next.blob, "with its video");
  assert.deepEqual(state.history, []);
  assert.deepEqual(calls.effects, ["store", "render"]);
  // «Sí, era un pájaro» lists it again.
  api.setVisitConfirmation(next, false, { by: "person" });
  assert.equal(api.isVisitListed(next), true);
  assert.deepEqual(next.confirmation, { by: "person" });
  assert.deepEqual(state.history, [[2000]]);
  // «No» hides: the record stays.
  api.setVisitConfirmation(next, true, { by: "person", bird: false });
  assert.equal(api.isVisitListed(next), false);
  assert.ok(state.visits.includes(next));
  assert.ok(next.blob);
});
