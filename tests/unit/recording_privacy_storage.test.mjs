// A stopped recording cannot reach storage, export or upload before its own pending privacy looks finish.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const privacy = await import("../../app/js/recording/privacy-review.js");
const source = readFileSync(new URL("../../app/js/recording/finish-recording.js", import.meta.url), "utf8").replace(
  /^import .*;$/gm,
  "",
);
let fixtureId = 0;
const settle = async () => {
  for (let step = 0; step < 60; step++) await Promise.resolve();
};

function clock(t) {
  let now = 0,
    next = 1;
  const timers = new Map();
  t.mock.method(globalThis, "setTimeout", (callback, delay = 0) => {
    const id = next++;
    timers.set(id, { at: now + delay, callback });
    return id;
  });
  t.mock.method(globalThis, "clearTimeout", (id) => timers.delete(id));
  return {
    now: () => now,
    async tick(milliseconds) {
      const end = now + milliseconds;
      for (;;) {
        const [id, timer] = [...timers].sort((left, right) => left[1].at - right[1].at)[0] || [];
        if (!timer || timer.at > end) break;
        now = timer.at;
        timers.delete(id);
        timer.callback();
        await settle();
      }
      now = end;
      await settle();
    },
  };
}

async function fixture(photos = {}) {
  const state = { privacy, ...photos, added: [], stored: [], exported: [], uploaded: [] };
  const key = "__recordingPrivacyStorage" + ++fixtureId;
  globalThis[key] = state;
  const code = `
    const fixture=globalThis[${JSON.stringify(key)}];
    const waitForPrivacyLooks=fixture.privacy.waitForPrivacyLooks;
    const log=()=>{}, markMemoryOnly=()=>{}, visits=[], pendingPhotos=fixture.pendingPhotos || new Map();
    let storingCount=0;
    const beginStore=()=>storingCount++, endStore=()=>storingCount--;
    const markVisitCounted=recorder=>recorder.clip.counted=true;
    const addVisit=visit=>{visits.push(visit);fixture.added.push(visit)};
    const storeVisit=async visit=>{fixture.stored.push(fixture.snapshot ? fixture.snapshot(visit) : visit);return true};
    const autoSaveVisit=visit=>fixture.exported.push(visit);
    const uploadVisit=async (visit,stream,ended,clip)=>{
      fixture.stream=stream;fixture.ended=ended;fixture.clip=clip;fixture.uploaded.push(visit)
    };
    const addToHistory=()=>{}, renderVisits=()=>{}, updateIfIdle=()=>{}, isVisitListed=()=>true;
    const frameWidth=()=>1920, frameHeight=()=>1080, inStillSpot=()=>false, inNotBirdSpot=()=>false;
    const orderCoverCandidates=fixture.orderCoverCandidates || (candidates=>candidates), measureFreeze=async()=>null;
    const freezeLogLine=()=>'', updateThrottle=()=>{}, noteVisitFreezeForSharpPhotos=()=>{};
    const prepareVisitConfirmation=()=>!!fixture.confirming, confirmVisitFromPhotos=async()=>fixture.confirming;
    const videoForStorage=async(chunks,type)=>({blob:new Blob(chunks,{type}),metadataStripped:true});
    ${source}
  `;
  const recorder = {
    mimeType: "video/mp4",
    clip: { started: 100000, ended: 101000, chunks: [new Blob(["synthetic retained video"])], extras: [] },
  };
  const module = await import("data:text/javascript," + encodeURIComponent(code));
  delete globalThis[key];
  return { state, recorder, store: () => module.storeRecording(recorder) };
}
const assertNoExposure = (state) => {
  for (const name of ["added", "stored", "exported", "uploaded"]) assert.equal(state[name].length, 0, name);
};

test("a recorder already marked with a blocker cannot cross the persistence barrier", async (t) => {
  clock(t);
  const { state, recorder, store } = await fixture();
  recorder.clip.hasBlocker = true;
  await store();
  assertNoExposure(state);
});

test("a person arriving from a pending look after stop discards before storage, export or upload", async (t) => {
  clock(t);
  const { state, recorder, store } = await fixture();
  const look = privacy.beginPrivacyLook([recorder.clip]);
  const saving = store();
  await settle();
  assertNoExposure(state);
  look.finish({ verified: true, blocked: true });
  await saving;
  assertNoExposure(state);
  assert.equal(recorder.clip.discard, true);
  assert.equal(recorder.clip.chunks.length, 0);
});

test("a required look which never returns discards at the bounded save deadline", async (t) => {
  const time = clock(t);
  const { state, recorder, store } = await fixture();
  const look = privacy.beginPrivacyLook([recorder.clip]);
  const saving = store();
  await settle();
  await time.tick(5001);
  await saving;
  assertNoExposure(state);
  look.finish({ verified: true, blocked: true });
  await settle();
  assertNoExposure(state);
});

test("a failed required look cannot become a saved visit after wake", async (t) => {
  clock(t);
  const { state, recorder, store } = await fixture();
  const look = privacy.beginPrivacyLook([recorder.clip]);
  const saving = store();
  look.finish({ verified: false, blocked: false });
  await saving;
  assertNoExposure(state);
});

test("every overlapping look must clear before verified bytes become eligible for export and upload", async (t) => {
  clock(t);
  const { state, recorder, store } = await fixture();
  const first = privacy.beginPrivacyLook([recorder.clip]);
  const second = privacy.beginPrivacyLook([recorder.clip]);
  const saving = store();
  first.finish({ verified: true, blocked: false });
  await settle();
  assertNoExposure(state);
  second.finish({ verified: true, blocked: false });
  await saving;
  await settle();
  for (const name of ["added", "stored", "exported", "uploaded"]) assert.equal(state[name].length, 1, name);
  assert.equal(await state.stored[0].blob.text(), "synthetic retained video");
  assert.equal(state.uploaded[0], state.stored[0]);
});

test("an explicit owner trial keeps its existing optional privacy-review behavior", async (t) => {
  clock(t);
  const { state, recorder, store } = await fixture();
  const look = privacy.beginPrivacyLook([recorder.clip], { required: false });
  await store();
  look.finish({ verified: false, blocked: true });
  await settle();
  assert.equal(state.stored.length, 1);
  assert.notEqual(recorder.clip.discard, true);
});

test("only an accepted clip hands off its stream and only after the second finder finishes", async (t) => {
  clock(t);
  const { state, recorder, store } = await fixture();
  let release;
  state.confirming = new Promise((resolve) => { release = resolve; });
  const stream = (recorder.clip.visitStream = { cancel: () => assert.fail("cancelled accepted stream") });
  const look = privacy.beginPrivacyLook([recorder.clip]);
  const saving = store();
  await settle();
  assertNoExposure(state);
  look.finish({ verified: true });
  await saving;
  assert.equal(state.stored.length, 1);
  assert.equal("visitStream" in state.stored[0], false);
  assert.equal(state.uploaded.length, 0);
  release();
  await settle();
  assert.equal(state.stream, stream);
  assert.equal(state.ended, recorder.clip.ended);
  assert.equal(state.clip, recorder.clip);
  assert.equal("clip" in state.stored[0], false);
  assert.equal(state.uploaded.length, 1);
});

test("discarding or getting no video cancels the stream even without a final look", async (t) => {
  clock(t);
  for (const discard of [true, false]) {
    const { state, recorder, store } = await fixture();
    let cancelled = false;
    recorder.clip.visitStream = { cancel: () => { cancelled = true; } };
    recorder.clip.discard = discard;
    if (!discard) recorder.clip.chunks = [];
    await store();
    assert.equal(cancelled, true);
    assertNoExposure(state);
  }
});

// Use the real crop, candidate queue and JPEG callbacks. Each stored snapshot owns its photos as IndexedDB does.
async function photoFixture(t, failThumbnail = false) {
  const { document } = installBrowserFixture();
  const { addCandidatePhoto, takePhoto, pendingPhotos } = await import("../../app/js/photos/visit-photos.js");
  const { orderCoverCandidates } = await import("../../app/js/photos/cover-choice.js");
  const finder = await import("../../app/js/finder/finder.js");
  const run = await fixture({ pendingPhotos, orderCoverCandidates, snapshot: structuredClone });
  const time = clock(t);
  t.mock.method(Date, "now", () => run.recorder.clip.ended + time.now());
  const previousLookMs = finder.lookMs;
  const idle = globalThis.requestIdleCallback;
  finder.noteLookMs(110);
  window.requestIdleCallback = globalThis.requestIdleCallback = (fn, options) => setTimeout(fn, options.timeout);
  t.after(() => {
    finder.noteLookMs(previousLookMs);
    if (idle) globalThis.requestIdleCallback = idle;
    else delete globalThis.requestIdleCallback;
  });

  const encoders = new Map();
  let thumbnailAttempts = 0;
  document.createElement = () => {
    const canvas = {
      getContext: () => ({ canvas, drawImage(frame) { canvas.name = frame.name; } }),
      toDataURL() {
        thumbnailAttempts++;
        if (failThumbnail) throw new Error("thumbnail unavailable");
        return "thumb-" + canvas.name;
      },
      toBlob(done) {
        encoders.set(canvas.name, () => {
          assert.ok(canvas.width && canvas.height, "the JPEG still needs its own canvas");
          done(new Blob([canvas.name], { type: "image/jpeg" }));
        });
      },
    };
    return canvas;
  };
  const box = (name) => ({
    x: 200, y: 140, w: 40, h: 40, score: 0.95,
    frame: { n: 1, c: { n: 1, cv: { name, width: 1920, height: 1080 } } },
  });
  const clip = run.recorder.clip;
  return {
    ...run, time, clip, encoders,
    thumbnailAttempts: () => thumbnailAttempts,
    arrival: () => takePhoto(box("arrival"), clip, true),
    lastPhotos() {
      clip.photo = new Blob(["earlier"]);
      clip.thumb = "thumb-earlier";
      clip.birdScore = 0.5;
      addCandidatePhoto(clip, box("best"), "action");
      const extra = { i: 1, t: Date.now(), photo: null, thumb: null };
      clip.extras.push(extra);
      takePhoto(box("extra"), extra);
    },
  };
}

test("a failed thumbnail cannot drop a privacy-approved video", async (t) => {
  const { state, time, clip, store, arrival, thumbnailAttempts, encoders } = await photoFixture(t, true);
  const look = privacy.beginPrivacyLook([clip]);
  arrival();
  const saving = store();
  await time.tick(2600);
  assert.ok(thumbnailAttempts());
  encoders.get("arrival")?.();
  await settle();
  assertNoExposure(state);
  look.finish({ verified: true });
  await settle();
  await time.tick(5000);
  assert.equal(await saving, "stored");
  assert.equal(await state.stored[0].blob.text(), "synthetic retained video");
  assert.equal(state.uploaded.length, 1);
});

test("a late JPEG still supplies the best cover and the other species photo after stop", async (t) => {
  const { state, time, store, lastPhotos, encoders } = await photoFixture(t);
  lastPhotos();
  const saving = store();
  await time.tick(3200);
  encoders.get("extra")();
  encoders.get("best")();
  await settle();
  assert.equal(await saving, "stored");
  const saved = state.stored.at(-1);
  assert.equal(await saved.photo.text(), "best");
  assert.equal(saved.thumb, "thumb-best");
  assert.equal(await saved.photos[0].photo.text(), "earlier");
  assert.equal(await saved.extras[0].photo.text(), "extra");
  assert.equal(saved.extras[0].thumb, "thumb-extra");
});

test("a blocking privacy look still wins while late JPEGs are pending", async (t) => {
  const { state, time, clip, store, lastPhotos, encoders } = await photoFixture(t);
  const look = privacy.beginPrivacyLook([clip]);
  lastPhotos();
  const saving = store();
  await time.tick(3100);
  assertNoExposure(state);
  look.finish({ verified: true, blocked: true });
  await time.tick(100);
  encoders.get("best")();
  encoders.get("extra")();
  await time.tick(5000);
  await saving;
  assert.equal(clip.discard, true);
  assertNoExposure(state);
});
