// Recorders that keep no data: a sound track that never delivers a sample (WebKit's writer then never starts), a
// split whose parts come back empty, and the way back to stored visits.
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
  item.setAttribute ??= () => {};
  item.classList ??= { add() {}, remove() {}, toggle() {} };
  return item;
};
globalThis.reports = [];
const activity = await import("../../app/js/state/activity.js");
const env = await import("../../app/js/core/env.js");
const camera = await import("../../app/js/camera/camera.js");
const monitor = await import("../../app/js/watch/camera-changes.js");
const recorder = await import("../../app/js/recording/recorder.js");
const recovery = await import("../../app/js/recording/recorder-recovery.js");
const sound = await import("../../app/js/recording/sound-stream.js");
const { applySoundPreferenceForWatch } = await import("../../app/js/recording/sound-setting.js");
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
    return this.tracks.filter((track) => track.kind === "video");
  }
  getAudioTracks() {
    return this.tracks.filter((track) => track.kind === "audio");
  }
}

// The phone: whether the sound output delivers samples, and how many of the next encoders never write.
const phone = { soundSamples: true, deadEncoders: 0 };
const created = [];
// Like WebKit's writer: a recorder built with a sound track writes nothing until a sound sample arrives, and hands
// over what it has every timeslice and at stop.
class FakeRecorder {
  static isTypeSupported() {
    return true;
  }
  constructor(stream) {
    this.stream = stream;
    const hasSound = stream.getAudioTracks().length > 0;
    this.dead = phone.deadEncoders > 0;
    if (this.dead) phone.deadEncoders--;
    this.writes = !this.dead && (!hasSound || phone.soundSamples);
    created.push(this);
  }
  start() {
    this.state = "recording";
  }
  deliver() {
    if (this.state === "recording") this.ondataavailable({ data: new Blob(this.writes ? ["second"] : []) });
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable({ data: new Blob(this.writes ? ["last"] : []) });
    this.onstop();
  }
}

let now = 1800000000000;
const saved = [];
const video = camera.cameraVideo;
const notice = () => element("camera-interruption");
// The «Falló la grabación» banner: the camera monitor shows it after a failed recording and hides it after a stored one.
const bannerShown = () => notice().hidden === false;
const soundNotice = () => textIdOf("watch-sound-notice");
const lines = (text) => reports.filter((report) => report.line.includes(text));
const bird = { x: 20, y: 20, w: 50, h: 50, score: 0.95 };

// One watch tick per second, as the page runs them: the camera monitor, the recorder check, the standbys.
async function seconds(count, { check = true } = {}) {
  for (let second = 0; second < count; second++) {
    now += 1000;
    video.currentTime++;
    for (const fake of created) fake.deliver();
    monitor.checkWatchCamera();
    await settle();
    if (check) recovery.checkRecorders(now);
    recorder.maintainPrerolls();
  }
}

async function startWatching() {
  applySoundPreferenceForWatch();
  await sound.startRecordingSound(true);
  await camera.openCamera();
  activity.setWatching(true);
  monitor.startCameraMonitor(false);
}

function stopWatching() {
  if (activity.recording) recorder.finishVisit();
  recorder.resetRecorders();
  monitor.stopCameraMonitor();
  sound.stopRecordingSound();
  activity.setWatching(false);
}

test.before(async () => {
  globalThis.MediaStream = Stream;
  globalThis.MediaRecorder = window.MediaRecorder = FakeRecorder;
  globalThis.Option = class {};
  Object.assign(video, { currentTime: 1, readyState: 3, paused: false, play: async () => {} });
  Object.assign(element("setting-camera-id"), { options: [], add() {} });
  window.AudioContext = class {
    state = "running";
    currentTime = 0;
    resume() {
      return Promise.resolve();
    }
    close() {
      return Promise.resolve();
    }
    createGain() {
      return { gain: {}, connect: (node) => node, disconnect() {} };
    }
    createMediaStreamDestination() {
      return { stream: new Stream([new Track("audio")]) };
    }
    createMediaStreamSource() {
      return { connect: (node) => node };
    }
  };
  navigator.mediaDevices.getUserMedia = async (constraints) =>
    new Stream([new Track(constraints.audio ? "audio" : "video")]);
  const database = {
    transaction() {
      const transaction = {
        objectStore: () => ({
          put: (visit) =>
            queueMicrotask(() => {
              saved.push(visit);
              transaction.oncomplete();
            }),
        }),
      };
      return transaction;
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
});

test.beforeEach((t) => {
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "setTimeout", (callback) => callback);
  t.mock.method(globalThis, "clearTimeout", () => {});
  Object.assign(phone, { soundSamples: true, deadEncoders: 0 });
  reports.length = 0;
});

test("a sound output without samples is caught on the standbys, before any visit", async (t) => {
  phone.soundSamples = false;
  await startWatching();
  t.after(stopWatching);
  recorder.maintainPrerolls();
  const first = recorder.prerollRecorders[0];
  assert.ok(first.audioTrack);
  // Opening the camera again builds the pool anew with the same sound: it still writes nothing.
  await camera.openCamera();
  recorder.maintainPrerolls();
  const rebuilt = recorder.prerollRecorders[0];
  assert.notEqual(rebuilt.videoTrack, first.videoTrack);
  assert.ok(rebuilt.audioTrack);
  await seconds(5, { check: false });
  assert.equal(rebuilt.clip.bytes, 0);
  assert.equal(recovery.isSilentRecorder(rebuilt, now), false);
  await seconds(1, { check: false });
  assert.equal(recovery.isSilentRecorder(rebuilt, now), true);

  recovery.checkRecorders(now);
  assert.equal(rebuilt.state, "inactive");
  assert.equal(lines("recorder: no data in 6 s · standby").length, 1);
  assert.equal(lines("sound: a recording with sound kept no data · audio running").length, 1);
  assert.equal(sound.hasRecordingMicrophone(), false);
  assert.equal(soundNotice(), "settings.soundRecordingFailed");

  await seconds(3);
  const standby = recorder.prerollRecorders.at(-1);
  assert.equal(standby.audioTrack, undefined);
  assert.ok(standby.clip.bytes > 0);
  recorder.startVisit(bird);
  assert.equal(recorder.visitRecorder.audioTrack, undefined);
  await seconds(4);
  recorder.finishVisit();
  await settle();
  assert.equal(saved.length, 1);
  assert.equal(bannerShown(), false);
  assert.equal(lines("recorder: empty data").length, 0);
  // The next start tries sound again.
  stopWatching();
  applySoundPreferenceForWatch();
  assert.equal(soundNotice(), "");
});

test("an empty part at a split: the failure drops the sound, the next part goes on and the visit is stored", async (t) => {
  phone.soundSamples = false;
  await startWatching();
  t.after(stopWatching);
  const storedBefore = saved.length;
  recorder.startVisit(bird);
  const firstPart = recorder.visitRecorder;
  assert.ok(firstPart.audioTrack);
  // A look keeps running, so no tick may replace the visit's recorder: the field case, a whole minute of nothing.
  await seconds(55, { check: false });
  recorder.prepareNextPart();
  const secondPart = recorder.nextPartRecorder;
  assert.ok(secondPart.audioTrack);
  await seconds(5, { check: false });
  recorder.splitVisit(true);
  assert.equal(recorder.visitRecorder, secondPart);
  await settle();

  assert.equal(lines("recorder: empty data · state inactive").length, 1);
  assert.equal(textIdOf(notice()), "status.recordingFailed");
  assert.equal(bannerShown(), true);
  // The pool is rebuilt without the sound that kept the writer waiting.
  assert.equal(lines("sound: a recording with sound kept no data").length, 1);
  assert.equal(soundNotice(), "settings.soundRecordingFailed");
  assert.equal(secondPart.audioTrack.readyState, "ended");
  assert.equal(recovery.isSilentRecorder(secondPart, now), true);

  await seconds(1);
  assert.equal(secondPart.clip.discard, true);
  const thirdPart = recorder.visitRecorder;
  assert.notEqual(thirdPart, secondPart);
  assert.equal(thirdPart.audioTrack, undefined);
  assert.equal(lines("recorder: the visit goes on in a new recorder").length, 1);
  await seconds(5);
  recorder.finishVisit();
  await settle();
  assert.equal(saved.length, storedBefore + 1);
  assert.equal(await saved.at(-1).blob.text(), "second".repeat(5) + "last");
  assert.equal(bannerShown(), false);
  assert.equal(reports.at(-1).issue, "ok");
  // The silent part is let go without a second failure.
  assert.equal(lines("recorder: empty data").length, 1);

  // The next visit starts from a standby without sound and is stored.
  await seconds(4);
  recorder.startVisit(bird);
  assert.equal(recorder.visitRecorder.audioTrack, undefined);
  assert.ok(recorder.visitRecorder.clip.bytes > 0);
  await seconds(3);
  recorder.finishVisit();
  await settle();
  assert.equal(saved.length, storedBefore + 2);
  assert.equal(bannerShown(), false);
});

test("an encoder that never writes is replaced mid-visit; sound that writes elsewhere stays on", async (t) => {
  await startWatching();
  t.after(stopWatching);
  const storedBefore = saved.length;
  phone.deadEncoders = 1;
  recorder.startVisit(bird);
  const dead = recorder.visitRecorder;
  assert.equal(dead.dead, true);
  await seconds(6);
  assert.notEqual(recorder.visitRecorder, dead);
  assert.equal(dead.clip.discard, true);
  assert.equal(lines("recorder: no data in 6 s · visit").length, 1);
  // A standby with sound was writing meanwhile: the sound is not to blame.
  assert.equal(lines("sound: a recording with sound kept no data").length, 0);
  assert.equal(sound.hasRecordingMicrophone(), true);
  assert.ok(recorder.visitRecorder.audioTrack);
  await seconds(3);
  recorder.finishVisit();
  await settle();
  assert.equal(saved.length, storedBefore + 1);
  assert.equal(saved.at(-1).audioTracks, 1);
  assert.equal(bannerShown(), false);
  assert.equal(lines("recorder: empty data").length, 0);
});

test("a recorder is silent only after six seconds without a byte, or once its sound has ended", () => {
  const running = (fields, audioTrack) => ({
    state: "recording",
    clip: { started: 0, bytes: 0, ...fields },
    audioTrack,
  });
  assert.equal(recovery.isSilentRecorder(running({}), recovery.SILENT_RECORDER_MS - 1), false);
  assert.equal(recovery.isSilentRecorder(running({}), recovery.SILENT_RECORDER_MS), true);
  assert.equal(recovery.isSilentRecorder(running({ bytes: 1 }), 60000), false);
  assert.equal(recovery.isSilentRecorder(running({ closed: true }), 60000), false);
  assert.equal(recovery.isSilentRecorder({ ...running({}), state: "inactive" }, 60000), false);
  assert.equal(recovery.isSilentRecorder(running({}, { readyState: "ended" }), 10), true);
  assert.equal(recovery.isSilentRecorder(running({}, { readyState: "live" }), 10), false);
});
