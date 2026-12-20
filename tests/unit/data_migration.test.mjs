// Visit migration progress against an asynchronous in-memory IndexedDB fixture.
import assert from "node:assert/strict";
import { test } from "node:test";
import "./app_modules.mjs";

const { migrateStorage, readValuesOutdated, STORAGE_SCHEMA_VERSION } = await import(
  "../../app/js/storage/data-migration.js"
);

globalThis.IDBKeyRange = {
  bound: (lower, upper) => ({ lower, upper }),
};

function memoryDatabase(visits, values = [], abortBatch = false) {
  const stores = { clips: new Map(visits.map((visit) => [visit.id, visit])), kv: new Map(values) };
  const counts = { transactions: 0, writes: 0, reads: 0, gets: 0, batches: 0, largest: 0 };
  return {
    stores,
    counts,
    transaction(_stores, mode) {
      counts.transactions++;
      if (mode === "readwrite") counts.writes++;
      let pending = 0;
      let aborted = false;
      const transaction = {
        abort() {
          aborted = true;
          queueMicrotask(() => transaction.onabort?.());
        },
        objectStore(name) {
          const store = stores[name];
          const request = (action) => {
            pending++;
            const result = {};
            queueMicrotask(() => {
              if (aborted) return;
              result.result = action();
              result.onsuccess?.();
              if (--pending === 0) transaction.oncomplete?.();
            });
            return result;
          };
          const sortedKeys = () => [...store.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
          return {
            get(key) {
              counts.reads++;
              counts.gets++;
              return request(() => store.get(key));
            },
            getAllKeys() {
              counts.reads++;
              return request(sortedKeys);
            },
            getAll(range) {
              if (abortBatch === "unsupported") throw new TypeError("getAll is unavailable");
              counts.reads++;
              if (abortBatch) {
                transaction.abort();
                return {};
              }
              return request(() => {
                const keys = sortedKeys().filter((key) => key >= range.lower && key <= range.upper);
                counts.batches++;
                counts.largest = Math.max(counts.largest, keys.length);
                return keys.map((key) => store.get(key));
              });
            },
            put: (value, key = value.id) => request(() => store.set(key, value)),
            delete: (key) => request(() => store.delete(key)),
          };
        },
      };
      return transaction;
    },
  };
}

const oldVisit = (id) => ({ id, fecha: id, blob: new Blob(["video bytes"]) });
const currentVisit = (id) => ({ id, recordedAt: id, storageSchemaVersion: STORAGE_SCHEMA_VERSION });

test("migration reports increasing visit counts before copying and after the final write", async () => {
  const database = memoryDatabase([oldVisit(1), oldVisit(2), oldVisit(3)]);
  const counts = { reads: 0, visits: 0 };
  const progress = [];
  const storedVersions = [];
  const result = await migrateStorage(database, {
    counts,
    onProgress: (value) => {
      progress.push(value);
      storedVersions.push(database.stores.clips.get(value.done || 1).storageSchemaVersion);
    },
  });
  assert.deepEqual(result, { left: 0, error: "" });
  assert.deepEqual(counts, { reads: 15, visits: 3 });
  assert.equal(counts.reads, database.counts.reads);
  assert.deepEqual(
    progress,
    [0, 1, 2, 3].map((done) => ({ done, total: 3 })),
  );
  assert.deepEqual(storedVersions, [undefined, STORAGE_SCHEMA_VERSION, STORAGE_SCHEMA_VERSION, STORAGE_SCHEMA_VERSION]);
  for (const visit of database.stores.clips.values()) assert.equal(await visit.blob.text(), "video bytes");
});

test("empty and already converted databases report no migration progress", async () => {
  const counts = { reads: 0, visits: 0 };
  for (const visits of [[], [currentVisit(1)]]) {
    for (const values of [[], [["storage-schema-version", STORAGE_SCHEMA_VERSION]]]) {
      const progress = [];
      const database = memoryDatabase(visits, values);
      await migrateStorage(database, { counts, onProgress: (value) => progress.push(value) });
      assert.deepEqual(counts, { reads: database.counts.reads, visits: visits.length });
      assert.deepEqual(progress, []);
    }
  }
  await migrateStorage(null, { counts, onProgress: () => assert.fail("no database to convert") });
  assert.deepEqual(counts, { reads: 0, visits: 0 });
});

test("progress includes current visits and converts a pending patch after an earlier completed migration", async () => {
  const database = memoryDatabase(
    [currentVisit(1), currentVisit(2), currentVisit(3)],
    [
      ["storage-schema-version", STORAGE_SCHEMA_VERSION],
      ["cambio:2", { guardado: "descarga" }],
    ],
  );
  const progress = [];
  const counts = {};
  await migrateStorage(database, { counts, onProgress: (value) => progress.push(value) });
  assert.deepEqual(counts, { reads: 19, visits: 3 });
  assert.equal(counts.reads, database.counts.reads);
  assert.deepEqual(
    progress,
    [1, 2, 3].map((done) => ({ done, total: 3 })),
  );
  assert.equal(database.stores.kv.get("visit-change:2").saved, "download");
  assert.equal(database.stores.kv.has("cambio:2"), false);
});

test("a progress observer failure does not stop visit conversion", async () => {
  const database = memoryDatabase([oldVisit(1), oldVisit(2)]);
  const result = await migrateStorage(database, {
    onProgress: () => {
      throw new Error("Observer failed");
    },
  });
  assert.deepEqual(result, { left: 0, error: "" });
  assert.equal(database.stores.clips.get(2).storageSchemaVersion, STORAGE_SCHEMA_VERSION);
});

test("an unreadable visit stays for retry while progress reaches the final attempted visit", async () => {
  const unreadable = oldVisit(1);
  unreadable.blob.arrayBuffer = async () => {
    throw new DOMException("Unreadable video", "NotReadableError");
  };
  const database = memoryDatabase([unreadable, oldVisit(2)]);
  const progress = [];
  const result = await migrateStorage(database, { onProgress: (value) => progress.push(value) });
  assert.deepEqual(result, { left: 1, error: "NotReadableError" });
  assert.deepEqual(
    progress,
    [0, 1, 2].map((done) => ({ done, total: 2 })),
  );
  assert.equal(database.stores.clips.get(1), unreadable);
  assert.equal(database.stores.clips.get(2).storageSchemaVersion, STORAGE_SCHEMA_VERSION);
  assert.equal(database.stores.kv.has("storage-schema-version"), false);
});

test("a full device stops progress without claiming the remaining visits were processed", async () => {
  const full = oldVisit(1);
  full.blob.arrayBuffer = async () => {
    throw new DOMException("Full device", "QuotaExceededError");
  };
  const database = memoryDatabase([full, oldVisit(2), oldVisit(3)]);
  const progress = [];
  const counts = {};
  const result = await migrateStorage(database, { counts, onProgress: (value) => progress.push(value) });
  assert.deepEqual(counts, { reads: 6, visits: 3 });
  assert.deepEqual(result, { left: 3, error: "QuotaExceededError" });
  assert.deepEqual(
    progress,
    [0, 1].map((done) => ({ done, total: 3 })),
  );
  assert.equal(database.stores.clips.get(2).storageSchemaVersion, undefined);
});

test("a repeat start checks a large archive in bounded batches without copying media or updating records", async () => {
  let blobReads = 0;
  const video = new Blob(["video"]);
  video.arrayBuffer = () => {
    blobReads++;
    throw new Error("Unexpected video read");
  };
  const visits = Array.from({ length: 1000 }, (_, id) => ({ ...currentVisit(id), blob: video }));
  const database = memoryDatabase(visits, [
    ["storage-schema-version", STORAGE_SCHEMA_VERSION],
    ...visits.flatMap(({ id }) => [
      ["visit-change:" + id, currentVisit(id)],
      ["video-check:" + id, { sizeBytes: video.size }],
    ]),
  ]);
  const progress = [];
  const counts = { reads: 0, visits: 0 };
  const result = await migrateStorage(database, { counts, onProgress: (value) => progress.push(value) });
  assert.deepEqual(result, { left: 0, error: "" });
  assert.deepEqual(progress, []);
  assert.deepEqual(counts, { reads: 27, visits: 1000 });
  assert.equal(counts.reads, database.counts.reads);
  assert.equal(blobReads, 0);
  assert.equal(database.counts.writes, 0);
  assert.equal(database.counts.transactions, 2);
  assert.equal(database.counts.gets, 1);
  assert.ok(database.counts.batches > 0 && database.counts.batches <= 30);
  assert.ok(database.counts.largest <= 128);
});

test("a completed marker still permits an earlier tab to leave work for the next start", async () => {
  const marker = ["storage-schema-version", STORAGE_SCHEMA_VERSION];
  const lateVisit = memoryDatabase(
    [...Array.from({ length: 128 }, (_, id) => currentVisit(id)), oldVisit(128)],
    [marker],
  );
  assert.deepEqual(await migrateStorage(lateVisit), { left: 0, error: "" });
  assert.equal(lateVisit.stores.clips.get(128).recordedAt, 128);
  assert.equal(await lateVisit.stores.clips.get(128).blob.text(), "video bytes");

  for (const [key, value, target, field, expected] of [
    ["carpeta", { name: "folder" }, "save-folder", "name", "folder"],
    ["revision:9", { tam: 8 }, "video-check:9", "sizeBytes", 8],
    ["video-check:9", { tam: 9 }, "video-check:9", "sizeBytes", 9],
    ["visit-change:9", { guardado: "descarga" }, "visit-change:9", "saved", "download"],
  ]) {
    const database = memoryDatabase([currentVisit(9)], [marker, [key, value]]);
    const counts = {};
    assert.deepEqual(await migrateStorage(database, { counts }), { left: 0, error: "" });
    assert.deepEqual(counts, { reads: database.counts.reads, visits: 1 });
    assert.equal(database.stores.kv.get(target)[field], expected);
    if (key !== target) assert.equal(database.stores.kv.has(key), false);
  }
});

test("an aborted batch falls back to individual reads and preserves failed visits for retry", async () => {
  const unreadable = oldVisit(1);
  unreadable.blob.arrayBuffer = async () => {
    throw new DOMException("Unreadable video", "NotReadableError");
  };
  const database = memoryDatabase(
    [unreadable, oldVisit(2)],
    [["storage-schema-version", STORAGE_SCHEMA_VERSION]],
    true,
  );
  const counts = {};
  assert.deepEqual(await migrateStorage(database, { counts }), { left: 1, error: "NotReadableError" });
  assert.deepEqual(counts, { reads: 13, visits: 2 });
  assert.equal(counts.reads, database.counts.reads);
  assert.equal(database.stores.clips.get(1), unreadable);
  assert.equal(database.stores.clips.get(2).recordedAt, 2);
});

test("an unavailable getAll issues no read before falling back", async () => {
  const database = memoryDatabase([currentVisit(1)], [["storage-schema-version", STORAGE_SCHEMA_VERSION]], "unsupported");
  const counts = {};
  assert.deepEqual(await migrateStorage(database, { counts }), { left: 0, error: "" });
  assert.deepEqual(counts, { reads: 8, visits: 1 });
  assert.equal(counts.reads, database.counts.reads);
});

test("with the visit reader checking values, a completed marker reads no visit at start", async () => {
  const marker = ["storage-schema-version", STORAGE_SCHEMA_VERSION];
  const database = memoryDatabase(
    Array.from({ length: 912 }, (_, id) => currentVisit(id)),
    [marker],
  );
  const counts = {};
  const result = await migrateStorage(database, { counts, readerChecksValues: true });
  assert.deepEqual(result, { left: 0, error: "", valuesUnchecked: true });
  assert.deepEqual(counts, { reads: 1, visits: 0 });
  assert.equal(database.counts.batches, 0);
  // Without the marker the pass still converts everything before startup reads it.
  const fresh = memoryDatabase([oldVisit(1)]);
  assert.deepEqual(await migrateStorage(fresh, { readerChecksValues: true }), { left: 0, error: "" });
  assert.equal(fresh.stores.clips.get(1).recordedAt, 1);
  assert.equal(fresh.stores.kv.get("storage-schema-version"), STORAGE_SCHEMA_VERSION);
});

test("the visit reader flags exactly what the start-up scan would have converted", () => {
  const current = currentVisit(1);
  assert.equal(readValuesOutdated({ records: [current], keys: ["storage-schema-version", "save-folder"] }), false);
  assert.equal(readValuesOutdated({}), false);
  for (const [name, read] of [
    ["an old record", { records: [current, oldVisit(2)] }],
    ["an old change", { changes: [{ id: 1, guardado: "descarga" }] }],
    ["an older change prefix", { keys: ["cambio:1"] }],
    ["an older video check prefix", { keys: ["revision:1"] }],
    ["a renamed folder key", { keys: ["carpeta"] }],
    ["a renamed upload list", { keys: ["multivista-tuvo"] }],
    ["an old video check field", { videoChecks: [{ tam: 4 }] }],
  ])
    assert.equal(readValuesOutdated(read), true, name);
});
