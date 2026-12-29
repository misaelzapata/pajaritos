// Exercise camera recovery, recorder handoff, privacy checks and the initial visit write without a device.
import assert from "node:assert/strict";
import { register } from "node:module";
import { test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

// Replace the media codecs, unrelated screen work and network at their callers only.
const boundaries = {
  "visit-store.js": {
    "../screens/visits-list.js": "export const renderVisits=()=>{};",
  },
  "recorder.js": {
    "../photos/visit-photos.js": "export const MAX_CANDIDATE_PHOTOS=4, takePhoto=()=>false;",
  },
  "finish-recording.js": {
    "../video/strip-metadata.js":
      "export const videoForStorage=async chunks=>({blob:new Blob(chunks),metadataStripped:true});",
    "./freeze-monitor.js": "export const measureFreeze=async()=>null, freezeLogLine=()=>'';",
    "../screens/visits-list.js": "export const renderVisits=()=>{};",
    "../multivista/uploads.js": "export const uploadVisit=()=>{};",
    "../visits/history.js": "export const addToHistory=()=>{};",
    "../export/save-folder.js": "export const autoSaveVisit=()=>{};",
    "../photos/photo-recheck.js": "export const prepareVisitConfirmation=()=>false, confirmVisitFromPhotos=()=>{};",
  },
  "log.js": {
    "../protocol/multivista.js":
      "export const deviceName='test', pairingToken=()=>'', multivistaFetch=(url,options)=>globalThis.reports.push({issue:new URLSearchParams(url.split('?')[1]).get('cameraIssue'),line:options.body});",
    "../multivista/report.js": "export const trackDelivery=()=>{};",
  },
};
const hook = `
  const modules = ${JSON.stringify(boundaries)};
  export function resolve(name, context, next) {
    const code = modules[context.parentURL?.split('/').pop()]?.[name];
    return code ? {url:'data:text/javascript,' + encodeURIComponent(code), shortCircuit:true} : next(name, context);
  }`;
register("data:text/javascript," + encodeURIComponent(hook));

const { document } = installBrowserFixture();
const element = document.getElementById;
document.getElementById = (id) => {
  const item = element(id);
  item.setAttribute = () => {};
  item.classList = { add() {}, remove() {}, toggle() {} };
  return item;
};
globalThis.reports = [];
const activity = await import("../../app/js/state/activity.js");
const env = await import("../../app/js/core/env.js");
const camera = await import("../../app/js/camera/camera.js");
const monitor = await import("../../app/js/watch/camera-changes.js");
const recorder = await import("../../app/js/recording/recorder.js");
const audio = await import("../../app/js/recording/sound-stream.js");
const storage = await import("../../app/js/storage/visit-store.js");
const { openDatabase } = await import("../../app/js/storage/database.js");
const { textIdOf } = await import("../../app/js/i18n/text-bindings.js");
const settle = async () => {
  for (let step = 0; step < 80; step++) await Promise.resolve();
};

let trackNumber = 0;
class Track extends EventTarget {
  constructor(kind) {
    super();
    this.kind = kind;
    this.readyState = "live";
    this.id = kind + ++trackNumber;
  }
  getSettings() {
    return {};
  }
  stop() {
    this.readyState = "ended";
  }
}
class Stream {
  constructor(tracks) {
    this.tracks = tracks;
  }
  getTracks() {
    return this.tracks;
  }
  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === "video");
  }
  getAudioTracks() {
    return this.tracks.filter((t) => t.kind === "audio");
  }
}

test("mute, busy and a new picture lead to a stored visit from the replacement track", async (t) => {
  let now = 1800000000000,
    busy = false,
    outcome = "data",
    writeFails = false;
  const saved = [],
    timers = new Map();
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "setTimeout", (fn, ms) => {
    timers.set(fn, ms);
    return fn;
  });
  t.mock.method(globalThis, "clearTimeout", (fn) => timers.delete(fn));
  const video = camera.cameraVideo;
  Object.assign(video, { currentTime: 1, readyState: 3, paused: false, play: async () => {} });
  Object.assign(element("setting-camera-id"), { options: [], add() {} });
  globalThis.Option = class {};
  globalThis.MediaStream = Stream;
  const mic = new Track("audio");
  window.AudioContext = class {
    state = "running";
    resume() {
      return Promise.resolve();
    }
    close() {
      return Promise.resolve();
    }
    createGain() {
      return { gain: {}, connect() {}, disconnect() {} };
    }
    createMediaStreamDestination() {
      return { stream: new Stream([new Track("audio")]) };
    }
    createMediaStreamSource() {
      return { connect: (node) => node };
    }
  };
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    if (constraints.audio) return new Stream([mic]);
    if (busy) throw new DOMException("busy", "NotReadableError");
    return new Stream([new Track("video")]);
  };
  globalThis.MediaRecorder = window.MediaRecorder = class {
    constructor(stream) {
      this.stream = stream;
    }
    start() {
      this.state = "recording";
    }
    stop() {
      this.state = "inactive";
      if (outcome === "missing") return;
      this.ondataavailable({ data: new Blob(outcome === "empty" ? [] : ["visit"]) });
      this.onstop();
    }
  };
  const database = {
    transaction() {
      const tx = {
        objectStore: () => ({
          put: (visit) => {
            queueMicrotask(() => {
              if (writeFails) tx.onabort();
              else {
                saved.push(visit);
                tx.oncomplete();
              }
            });
          },
        }),
      };
      return tx;
    },
  };
  globalThis.indexedDB = {
    open() {
      const request = { result: database };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  };
  location.hostname = "pajaritos.local";
  location.search = "?diag";
  env.initPrivateHost();
  env.initMultivistaMode();
  await openDatabase();
  await audio.startRecordingSound(true);
  await camera.openCamera();
  activity.setWatching(true);
  monitor.startCameraMonitor(false);
  t.after(() => {
    monitor.stopCameraMonitor();
    audio.stopRecordingSound();
    activity.setWatching(false);
  });
  const first = camera.cameraTrack();
  recorder.maintainPrerolls();
  const standby = recorder.prerollRecorders[0];
  assert.ok(standby);
  const oldOutput = standby.stream.getAudioTracks()[0];
  // Two overlapping standbys share the same camera and sound output. No track survives into another tick.
  const videoCalls = t.mock.method(Stream.prototype, "getVideoTracks");
  const audioCalls = t.mock.method(Stream.prototype, "getAudioTracks");
  recorder.prerollRecorders.push({ ...standby });
  for (let i = 0; i < 100; i++) recorder.maintainPrerolls();
  assert.equal(recorder.prerollRecorders.length, 2);
  assert.equal(videoCalls.mock.callCount(), 100);
  assert.equal(audioCalls.mock.callCount(), 100);
  videoCalls.mock.restore();
  audioCalls.mock.restore();
  recorder.prerollRecorders.pop();
  assert.equal(recorder.isPrerollUsable(standby), true);
  camera.cameraStream.tracks[0] = new Track("video");
  assert.equal(recorder.isPrerollUsable(standby), false);
  camera.cameraStream.tracks[0] = first;
  // Restoring the track cannot make a stale mixed stream eligible again.
  assert.equal(recorder.isPrerollUsable(standby), false);
  first.muted = true;
  first.dispatchEvent(new Event("mute"));
  assert.equal(activity.cameraIssue, "muted");
  assert.equal(standby.state, "inactive");
  busy = true;
  now += 2200;
  monitor.checkWatchCamera();
  await settle();
  assert.equal(activity.cameraIssue, "busy");
  busy = false;
  now += 2200;
  monitor.checkWatchCamera();
  await settle();
  monitor.checkWatchCamera();
  video.currentTime++;
  monitor.checkWatchCamera();
  assert.equal(activity.cameraIssue, "");
  assert.notEqual(camera.cameraTrack(), first);
  const notice = element("camera-interruption");
  const visit = async (mode) => {
    now += 5000;
    video.currentTime++;
    monitor.checkWatchCamera();
    outcome = mode;
    recorder.maintainPrerolls();
    recorder.startVisit({ x: 20, y: 20, w: 50, h: 50, score: 0.95 });
    const current = recorder.visitRecorder;
    now += 1500;
    recorder.finishVisit();
    await settle();
    return current;
  };
  const fresh = await visit("data");
  assert.equal(fresh.stream.getVideoTracks()[0], camera.cameraTrack());
  assert.notEqual(fresh.stream.getAudioTracks()[0], oldOutput);
  assert.notEqual(fresh.stream.getAudioTracks()[0], mic);
  assert.equal(saved.length, 1);
  assert.equal(await saved[0].blob.text(), "visit");
  assert.equal(activity.storingCount, 0);
  assert.equal(notice.hidden, true);
  const empty = await visit("empty");
  assert.equal(saved.length, 1);
  assert.equal(textIdOf(notice), "status.recordingFailed");
  assert.equal(notice.hidden, false);
  assert.equal(reports.at(-1).issue, "recorder");
  assert.notEqual(camera.cameraTrack(), empty.videoTrack);
  assert.equal(notice.hidden, false);
  // A recording with sound came back empty and no other recorder with sound was writing: the run goes on without it.
  assert.ok(empty.audioTrack);
  assert.equal(audio.hasRecordingMicrophone(), false);
  const lost = await visit("missing");
  assert.equal(lost.audioTrack, undefined);
  assert.equal(activity.storingCount, 1);
  now += 8000;
  video.currentTime++;
  for (const [fn, ms] of timers) if (ms === 8000) fn();
  await settle();
  assert.equal(activity.storingCount, 0);
  lost.ondataavailable({ data: new Blob(["late"]) });
  lost.onstop();
  await settle();
  assert.equal(activity.storingCount, 0);
  assert.equal(saved.length, 1);
  assert.notEqual(camera.cameraTrack(), lost.videoTrack);
  writeFails = true;
  const failed = await visit("data");
  assert.ok(storage.memoryOnlyIds.has(String(failed.clip.started)));
  assert.equal(camera.cameraTrack(), failed.videoTrack);
  assert.equal(notice.hidden, false);
  for (const [cause, recording] of [
    ["empty data", empty],
    ["stop timeout", lost],
    ["store aborted", failed],
  ]) {
    const lines = reports.filter((report) => report.line.includes("recorder: " + cause));
    assert.equal(lines.length, 1);
    assert.equal(lines[0].issue, "recorder");
    assert.ok(
      lines[0].line.includes(
        `state inactive · video ${recording.videoTrack.id} · audio ${recording.audioTrack?.id || "-"} · camera ${recording.videoTrack.id}`,
      ),
    );
  }
  writeFails = false;
  storage.retryMemoryOnly();
  await settle();
  assert.equal(saved.length, 2);
  assert.equal(saved[1].id, failed.clip.started);
  assert.equal(storage.memoryOnlyIds.size, 0);
  assert.equal(reports.at(-1).issue, "ok");
  assert.equal(notice.hidden, true);
  await visit("data");
  assert.equal(saved.length, 3);
  assert.equal(activity.storingCount, 0);

  await t.test("an independent write clears only the matching recording warning on commit", async () => {
    writeFails = true;
    await visit("data");
    const older = storage.visits[0];
    await visit("data");
    const latest = storage.visits[0];
    assert.equal(storage.memoryOnlyIds.size, 2);
    assert.equal(await storage.storeVisit(latest), false);
    assert.equal(notice.hidden, false);

    writeFails = false;
    await storage.storeVisit(older);
    assert.ok(storage.memoryOnlyIds.has(String(latest.id)));
    assert.equal(notice.hidden, false);
    assert.equal(reports.at(-1).issue, "recorder");

    const saving = storage.storeVisit(latest);
    assert.equal(notice.hidden, false);
    await saving;
    assert.equal(saved.at(-1).id, latest.id);
    assert.equal(storage.memoryOnlyIds.size, 0);
    assert.equal(notice.hidden, true);
    assert.equal(reports.at(-1).issue, "ok");
  });
});
