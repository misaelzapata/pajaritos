// A newly accepted recording can show its stills while its video is on the way.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

installBrowserFixture();
(await import("../../app/js/core/device.js")).initDevicePlatform();
const env = await import("../../app/js/core/env.js");
const { initDeviceName, storePairingToken } = await import("../../app/js/protocol/multivista.js");
const { useTransport } = await import("../../app/js/multivista/transport/transport.js");
const { setGuardOffUntil } = await import("../../app/js/privacy/people-guard.js");
const { beginPrivacyLook, keepTrialPoster } = await import("../../app/js/recording/privacy-review.js");
const { uploadVisit } = await import("../../app/js/multivista/uploads.js");
const { deleteStoredVisit } = await import("../../app/js/storage/visit-store.js");

let visit, events, diagnostics, answer;
const success = (path) => new Response(null, { status: path === "_poster" ? 201 : 204 });
const paths = () => events.map((e) => e.path);
let id = 1800000000000;
beforeEach(() => {
  location.hostname = "pajaritos.local";
  location.search = "?diag";
  location.hash = "";
  env.initPrivateHost();
  env.initMultivistaMode();
  initDeviceName();
  storePairingToken("synthetic");
  setGuardOffUntil(0);
  visit = {
    id: ++id,
    recordedAt: id,
    durationSeconds: 5,
    blob: new Blob(["movie"]),
    photo: new Blob(["full photo"]),
    thumb: "data:image/jpeg;base64," + btoa("thumb"),
    photos: [{ photo: new Blob(["extra"]) }],
  };
  events = [];
  diagnostics = [];
  answer = success;
  useTransport({
    kind: "direct",
    async fetch(target, init) {
      const url = new URL(target, "http://home.invalid/");
      const path = url.pathname.slice(1);
      if (path === "_diag") {
        diagnostics.push(init.body);
        return success(path);
      }
      events.push({ path, params: url.searchParams, init });
      return answer(path, init);
    },
  });
});

test("deletion during poster transfer stops the pending cover, video and extras", async () => {
  answer = (path) => {
    if (path === "_poster") deleteStoredVisit(visit.id);
    return success(path);
  };
  await uploadVisit(visit, null, Date.now());
  assert.deepEqual(paths(), ["_poster"]);
});

test("deletion during a video upload prevents new photo transfers", async () => {
  answer = (path) => {
    if (path === "_video") deleteStoredVisit(visit.id);
    return success(path);
  };
  await uploadVisit(visit);
  assert.deepEqual(paths(), ["_video"]);
});

test("the end-to-poster clock stops at the paired receipt, before cover, video and numbered extras", async (t) => {
  let now = 10000;
  t.mock.method(Date, "now", () => now);
  answer = (path) => {
    now += path === "_poster" ? 83 : 400;
    return success(path);
  };
  await uploadVisit(visit, null, 9600);
  assert.deepEqual(paths(), ["_poster", "_photo", "_video", "_photo"]);
  assert.equal(await events[0].init.body.text(), "thumb");
  assert.equal(events[0].init.headers.get("authorization"), "Bearer synthetic");
  assert.equal(events[0].params.get("id"), String(visit.id));
  assert.equal(events[0].params.toString(), events[2].params.toString());
  assert.equal(events[1].init.body, visit.photo);
  assert.equal(events[1].params.get("photoIndex"), "1");
  assert.equal(events[3].params.get("photoIndex"), "2");
  assert.equal(events[3].init.body, visit.photos[0].photo);
  assert.match(diagnostics.join(" "), /endToPosterMs=483\b/);
});

test("the approved cover precedes a stream commit, including when the commit falls back", async () => {
  location.search = "?diag&streamVisits=1";
  const stream = {
    commit: async () => {
      events.push({ path: "commit" });
      return false;
    },
    cancel() {},
  };
  await uploadVisit(visit, stream, Date.now());
  assert.deepEqual(paths(), ["_poster", "_photo", "commit", "_video", "_photo"]);
});

test("a v138 refusal keeps the same ID for the whole video and its cover", async () => {
  answer = (path) => (path === "_poster" ? new Response(null, { status: 400 }) : success(path));
  await uploadVisit(visit, null, Date.now());
  assert.deepEqual(paths(), ["_poster", "_video", "_photo", "_photo"]);
  for (const event of events) assert.equal(event.params.get("id"), String(visit.id));
  assert.equal(events[1].init.body, visit.blob);
  assert.equal(events[2].init.body, visit.photo);
  assert.doesNotMatch(diagnostics.join(" "), /endToPosterMs/);
});

for (const mode of ["off", "unpaired", "unconfirmed", "pending", "override", "backlog", "old-engine", "no-thumb"]) {
  test(mode + " keeps the normal video and photo path", async () => {
    if (mode === "off") location.search = "?diag&streamVisits=1&posterFirst=0";
    if (mode === "unpaired") storePairingToken("");
    if (mode === "unconfirmed") visit.unconfirmed = true;
    if (mode === "pending") visit.confirmation = { pending: true };
    if (mode === "override") setGuardOffUntil(Date.now() + 60000);
    if (mode === "old-engine")
      answer = (path) => (path === "_poster" ? new Response(null, { status: 404 }) : success(path));
    if (mode === "no-thumb") visit.thumb = null;
    await uploadVisit(visit, null, mode === "backlog" ? 0 : Date.now());
    assert.deepEqual(paths(), [...(mode === "old-engine" ? ["_poster"] : []), "_video", "_photo", "_photo"]);
    assert.doesNotMatch(diagnostics.join(" "), /endToPosterMs/);
  });
}

test("a refused early cover is retried after the video", async () => {
  let fail = true;
  answer = (path) => {
    if (path === "_photo" && fail) {
      fail = false;
      return new Response(null, { status: 503 });
    }
    return success(path);
  };
  await uploadVisit(visit, null, Date.now());
  assert.deepEqual(paths(), ["_poster", "_photo", "_video", "_photo", "_photo"]);
  assert.equal(events[3].params.get("photoIndex"), "1");
});

test("a changed cover still replaces the early one", async () => {
  answer = (path) => {
    if (path === "_video") visit.photo = new Blob(["replacement"]);
    return success(path);
  };
  await uploadVisit(visit, null, Date.now());
  assert.deepEqual(paths(), ["_poster", "_photo", "_video", "_photo", "_photo"]);
  assert.equal(await events[3].init.body.text(), "replacement");
});

test("a stalled preview cannot indefinitely delay the regular upload", async (t) => {
  const original = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (fn, ms, ...args) => original(fn, ms === 1500 ? 1 : ms, ...args));
  answer = (path, init) =>
    path !== "_poster"
      ? success(path)
      : new Promise((_, reject) => {
          init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
        });
  await uploadVisit(visit, null, Date.now());
  assert.deepEqual(paths(), ["_poster", "_video", "_photo", "_photo"]);
});

function checkedTrial(t, approved) {
  const clip = { started: visit.id };
  setGuardOffUntil(Date.now() + 60000);
  beginPrivacyLook([clip], { required: false });
  t.mock.method(document, "createElement", () => ({
    getContext: () => ({ drawImage() {} }),
    toBlob: (done) => done(approved),
  }));
  const region = { x: 0, y: 0, w: 640, h: 360 };
  const frame = { n: 1, c: { n: 1, cv: { width: 640, height: 360 } } };
  keepTrialPoster(clip, region, { x: 175, y: 150, w: 110, h: 97, frame });
  return clip;
}

test("a checked trial poster and species arrive before the video, without advancing the ordinary cover", async (t) => {
  const approved = new Blob(["checked still"], { type: "image/jpeg" });
  const clip = checkedTrial(t, approved);
  visit.species = { sure: true, en: "House Sparrow", p: 0.87 };
  await uploadVisit(visit, null, Date.now(), clip);
  assert.deepEqual(paths(), ["_poster", "_video", "_photo", "_photo"]);
  assert.equal(events[0].init.body, approved);
  assert.equal(events[0].params.get("speciesName"), "House Sparrow");
  assert.equal(events[0].params.toString(), events[1].params.toString());
  assert.equal(events[1].init.body, visit.blob);
  assert.equal(events[2].init.body, visit.photo);
  assert.match(diagnostics.join(" "), /endToPosterMs=/);
});

test("trial expiry before upload never authorizes an unchecked thumbnail", async () => {
  const clip = { started: visit.id };
  setGuardOffUntil(Date.now() + 60000);
  beginPrivacyLook([clip], { required: false }).finish({ verified: false, blocked: true });
  setGuardOffUntil(0);
  await uploadVisit(visit, null, Date.now(), clip);
  assert.deepEqual(paths(), ["_video", "_photo", "_photo"]);
  assert.match(diagnostics.join(" "), /reason=no-reviewed-still/);
});

for (const mode of [
  "unpaired",
  "off",
  "pending",
  "unconfirmed",
  "backlog",
  "oversized",
  "bad type",
  "encode failure",
]) {
  test("the checked trial crop cannot bypass " + mode, async (t) => {
    const jpeg =
      mode === "encode failure"
        ? null
        : new Blob([new Uint8Array(mode === "oversized" ? 262145 : 10)], {
            type: mode === "bad type" ? "image/png" : "image/jpeg",
          });
    const clip = checkedTrial(t, jpeg);
    if (mode === "unpaired") storePairingToken("");
    if (mode === "off") location.search = "?diag&posterFirst=0";
    if (mode === "pending") visit.confirmation = { pending: true };
    if (mode === "unconfirmed") visit.unconfirmed = true;
    await uploadVisit(visit, null, mode === "backlog" ? 0 : Date.now(), clip);
    assert.deepEqual(paths(), ["_video", "_photo", "_photo"]);
    assert.equal(events[0].init.body, visit.blob);
    assert.equal(events[1].init.body, visit.photo);
    assert.doesNotMatch(diagnostics.join(" "), /endToPosterMs/);
  });
}
