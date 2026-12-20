// The start-up read of the stored visits: one snapshot that also tells whether an earlier version left old values,
// a loading state in Visitas that no screen change can cancel, a retry after a failed read, and visits that end before
// the database is open.
import assert from "node:assert/strict";
import test from "node:test";
import "./app_modules.mjs";

const elements = new Map();
// Elements keep what the code sets and accept any other call, since the list's side panels touch many of them.
const element = (id) => {
  const state = { id, hidden: false, disabled: false, style: {}, dataset: {}, classList: { contains: () => false } };
  return new Proxy(state, {
    get(target, key) {
      if (key in target || typeof key === "symbol" || key === "then") return target[key];
      return () => element("");
    },
  });
};
globalThis.document = {
  documentElement: { dataset: { version: "v149" } },
  createElement: () => element(""),
  getElementById(id) {
    if (!elements.has(id)) elements.set(id, element(id));
    return elements.get(id);
  },
};
globalThis.matchMedia = () => ({ matches: false });
globalThis.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }) };
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: { userAgent: "Synthetic", maxTouchPoints: 0 },
});

let openRequest;
const stores = { clips: new Map(), kv: new Map() };
let abortNextRead = false;
const database = {
  transaction() {
    let pending = 0;
    let aborted = false;
    const transaction = {
      objectStore(name) {
        const store = stores[name];
        const request = (action) => {
          const result = {};
          pending++;
          queueMicrotask(() => {
            if (aborted) return;
            result.result = action();
            result.onsuccess?.();
            if (--pending === 0) queueMicrotask(() => transaction.oncomplete?.());
          });
          return result;
        };
        const keys = (range) =>
          [...store.keys()].sort().filter((key) => !range || (key >= range.lower && key <= range.upper));
        return {
          getAll(range) {
            if (abortNextRead) {
              abortNextRead = false;
              aborted = true;
              queueMicrotask(() => transaction.onabort?.());
              return {};
            }
            return request(() => keys(range).map((key) => structuredClone(store.get(key))));
          },
          getAllKeys: (range) => request(() => keys(range)),
          get: (key) => request(() => store.get(key)),
          put: (value, key = value.id) => request(() => store.set(key, value)),
          delete: (key) => request(() => store.delete(key)),
        };
      },
    };
    return transaction;
  },
};
globalThis.indexedDB = {
  open() {
    openRequest = { result: database };
    return openRequest;
  },
};

const { openDatabase } = await import("../../app/js/storage/database.js");
const store = await import("../../app/js/storage/visit-store.js");
const { readStoredVisits } = await import("../../app/js/screens/visits-reading.js");
const { STORAGE_SCHEMA_VERSION } = await import("../../app/js/storage/data-migration.js");
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("a visit that ends before the database is open is written once it opens", async () => {
  const opening = openDatabase();
  const visit = { id: "early", recordedAt: 1, blob: new Blob(["video"]) };
  let written;
  store.storeVisit(visit).then((result) => {
    written = result;
  });
  await settle();
  assert.equal(written, undefined, "the write waits for the open instead of failing");
  openRequest.onsuccess();
  await opening;
  await settle();
  assert.notEqual(written, false);
  assert.equal(stores.clips.get("early").storageSchemaVersion, STORAGE_SCHEMA_VERSION);
});

test("the read says when an earlier version left old values, and only then", async () => {
  stores.clips.clear();
  stores.kv.clear();
  stores.clips.set("a", { id: "a", recordedAt: 2, storageSchemaVersion: STORAGE_SCHEMA_VERSION });
  stores.kv.set("visit-change:a", { id: "a", saved: "download", storageSchemaVersion: STORAGE_SCHEMA_VERSION });
  stores.kv.set("video-check:a", { sizeBytes: 5 });
  let read = await store.loadStoredVisits();
  assert.deepEqual(
    { ids: read.visits.map((visit) => visit.id), saved: read.visits[0].saved, failed: read.failed },
    { ids: ["a"], saved: "download", failed: false },
  );
  assert.equal(read.needsMigration, false);
  stores.clips.set("b", { id: "b", fecha: 3 });
  read = await store.loadStoredVisits();
  assert.equal(read.needsMigration, true);
  assert.equal(read.visits.find((visit) => visit.id === "b").recordedAt, 3, "readers still see it in the new schema");
  stores.clips.delete("b");
  stores.kv.set("carpeta", { name: "folder" });
  assert.equal((await store.loadStoredVisits()).needsMigration, true);
});

test("a read that does not complete is reported as failed, not as an empty history", async () => {
  abortNextRead = true;
  const read = await store.loadStoredVisits();
  assert.deepEqual(read, { visits: [], needsMigration: false, failed: true });
});

test("the visits screen shows loading during the read, a retry after a failure, and opening it starts nothing", async () => {
  let finishRead;
  const loads = [];
  const load = () =>
    new Promise((resolve) => {
      loads.push(resolve);
      finishRead = resolve;
    });
  const reading = readStoredVisits(load);
  assert.equal(store.storedVisitsRead, "reading");
  assert.equal(loads.length, 1);
  const retry = document.getElementById("visits-read-retry");
  assert.equal(retry.disabled, true);
  retry.onclick();
  assert.equal(loads.length, 1, "a tap while reading does not start a second read");
  finishRead({ visits: [], needsMigration: false, failed: true });
  await settle();
  assert.equal(store.storedVisitsRead, "failed");
  assert.equal(retry.disabled, false);
  retry.onclick();
  assert.equal(loads.length, 2);
  assert.equal(store.storedVisitsRead, "reading");
  const complete = { visits: [{ id: "a" }], needsMigration: false, failed: false };
  finishRead(complete);
  assert.equal(await reading, complete);
});
