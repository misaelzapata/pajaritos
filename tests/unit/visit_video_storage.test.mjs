import assert from "node:assert/strict";
import test from "node:test";
import "./app_modules.mjs";

const canvas = { getContext: () => ({}) };
globalThis.document = {
  documentElement: { dataset: { version: "v116" } },
  createElement: () => canvas,
  getElementById: () => canvas,
};
globalThis.matchMedia = () => ({ matches: false });

const { initDevicePlatform } = await import("../../app/js/core/device.js");
const { openDatabase } = await import("../../app/js/storage/database.js");
const { addVisit, clearVisitList, pendingVisitWrite, storeVisit, storedBlobs } = await import("../../app/js/storage/visit-store.js");
const { checkVideo, prepareVideo, readyVideo, videoStates } = await import("../../app/js/visits/stored-video.js");

async function openVisitStore(userAgent, { failRead = false, failWrite = false } = {}) {
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { userAgent, maxTouchPoints: 0 } });
  initDevicePlatform();
  const records = new Map();
  let reads = 0;
  const database = {
    transaction() {
      const transaction = {
        objectStore: () => ({
          put(visit) {
            queueMicrotask(() => {
              if (failWrite) {
                transaction.error = new DOMException("Write failed", "UnknownError");
                transaction.onabort();
              } else {
                records.set(visit.id, structuredClone(visit));
                transaction.oncomplete();
              }
            });
          },
          get(id) {
            const request = {};
            reads++;
            queueMicrotask(() => {
              if (failRead) request.onerror();
              else {
                request.result = structuredClone(records.get(id));
                request.onsuccess();
              }
            });
            return request;
          },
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
  await openDatabase();
  return () => reads;
}

test.afterEach(() => {
  clearVisitList();
  videoStates.clear();
});

test("Chromium uses the stored Blob after commit without caching the original video", async () => {
  const readCount = await openVisitStore("Chrome/158.0.0.0");
  const original = new Blob(["sample video"], { type: "video/mp4" });
  const visit = { id: 1, blob: original };
  addVisit(visit);

  assert.equal((await checkVideo(visit)).blob, original);
  const storing = storeVisit(visit);
  const pending = pendingVisitWrite(visit);
  assert.ok(pending);
  await pending;

  assert.equal(readCount(), 1);
  assert.notEqual(visit.blob, original);
  assert.equal(await visit.blob.text(), await original.text());
  assert.equal(readyVideo(visit), visit.blob);
  assert.equal((await prepareVideo(visit)).blob, visit.blob);
  assert.deepEqual(videoStates.get("1"), { kind: "ready" });
  assert.equal(pendingVisitWrite(visit), undefined);
  await storing;
});

test("a failed write or read leaves the recording available", async () => {
  const failedOperations = [{ failWrite: true }, { failRead: true }];
  for (const [index, failure] of failedOperations.entries()) {
    const readCount = await openVisitStore("Chrome/158.0.0.0", failure);
    const original = new Blob(["sample video"], { type: "video/mp4" });
    const visit = { id: 2 + index, blob: original };
    addVisit(visit);
    assert.equal(await storeVisit(visit), failure.failWrite ? false : undefined);
    assert.equal(readCount(), failure.failWrite ? 0 : 1);
    assert.equal(readyVideo(visit), original);
  }
});

test("headless Chrome uses the same stored video path", async () => {
  const readCount = await openVisitStore("HeadlessChrome/158.0.0.0");
  const original = new Blob(["sample video"], { type: "video/mp4" });
  const visit = { id: 5, blob: original };
  addVisit(visit);

  await storeVisit(visit);

  assert.equal(readCount(), 1);
  assert.notEqual(readyVideo(visit), original);
});

test("WebKit keeps the original video for the current session", async () => {
  const readCount = await openVisitStore("iPhone Version/17.8 Safari/604.1");
  const original = new Blob(["sample video"], { type: "video/mp4" });
  const visit = { id: 4, blob: original };
  addVisit(visit);

  await storeVisit(visit);

  assert.equal(readCount(), 0);
  assert.equal(readyVideo(visit), original);
});

for (const failed of [false, true]) {
  test(`a ${failed ? "failed" : "completed"} old photo read preserves the newer cover`, async () => {
    await openVisitStore("Safari/604.1");
    const original = new Blob(["old photo"], { type: "image/jpeg" });
    const newer = new Blob(["new cover"], { type: "image/jpeg" });
    const visit = { id: failed ? 7 : 6, photo: original };
    await storeVisit(visit);
    storedBlobs.add(original);
    if (failed) original.arrayBuffer = async () => { throw new Error("unreadable"); };
    const saving = storeVisit(visit);
    visit.photo = newer;
    assert.equal(await saving, undefined);
    assert.equal(visit.photo, newer);
  });
}

test("a camera start racing the history read keeps the current clip and never revives a deletion", async () => {
  const { mergeLoadedVisits, deleteStoredVisit, visits } = await import("../../app/js/storage/visit-store.js");
  clearVisitList();
  const recent = { id: "888", recordedAt: 1000, blob: new Blob(["new"]) };
  addVisit(recent);
  deleteStoredVisit("889");
  const snapshot = [
    { id: 885, recordedAt: 200 }, { id: 887, recordedAt: 900 },
    { id: 888, recordedAt: 1000, blob: new Blob(["old"]) }, { id: 889, recordedAt: 800 },
    { id: "887", recordedAt: 700 },
  ];
  mergeLoadedVisits(snapshot);
  mergeLoadedVisits(snapshot);
  assert.deepEqual(visits.map(visit => visit.id), ["888", 887, 885]);
  assert.equal(visits[0],recent);
  assert.equal(await recent.blob.text(),"new");
  clearVisitList();
});
