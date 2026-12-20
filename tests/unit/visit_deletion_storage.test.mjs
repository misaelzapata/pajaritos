// A deleted visit must leave no pending photo overlays or cached video repair instructions.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

installBrowserFixture();
const { openDatabase, VIDEO_CHECK_PREFIX } = await import('../../app/js/storage/database.js');
const { OLDER_VISIT_CHANGE_PREFIX, OLDER_VIDEO_CHECK_PREFIX } = await import('../../app/js/storage/data-migration.js');
const { deleteStoredVisit, storedBlobs } = await import('../../app/js/storage/visit-store.js');
const { checkVideo } = await import('../../app/js/visits/stored-video.js');

async function store(id) {
  const clips = new Map([[id, {}]]);
  const kv = new Map([['saved preference', true]]);
  const database = {
    transaction: () => ({
      objectStore(name) {
        const values = name === 'kv' ? kv : clips;
        return {
          delete: key => values.delete(key),
          put: (value, key) => values.set(key, value),
          get(key) {
            const request = { result: values.get(key) };
            queueMicrotask(() => request.onsuccess());
            return request;
          },
        };
      },
    }),
  };
  globalThis.indexedDB = {
    open() {
      const request = { result: database };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  };
  await openDatabase();
  return { clips, kv };
}

test('deletion removes both generations of change and repair keys and preserves unrelated entries', async () => {
  const { clips, kv } = await store(11);
  for (const prefix of [OLDER_VISIT_CHANGE_PREFIX, 'visit-change:', OLDER_VIDEO_CHECK_PREFIX, VIDEO_CHECK_PREFIX])
    kv.set(prefix + 11, { photo: new Blob(['private photo']) });
  deleteStoredVisit(11);
  assert.equal(clips.size, 0);
  assert.deepEqual([...kv.keys()], ['saved preference']);
});

test('an in-flight video check cannot put a deleted repair plan back', async () => {
  const { kv } = await store(12);
  const blob = new Blob([Uint8Array.of(0, 0, 0, 8), 'ftyp'], { type: 'video/mp4' });
  storedBlobs.add(blob);
  const pending = checkVideo({ id: 12, blob });
  deleteStoredVisit(12);
  await pending;
  assert.equal(kv.has(VIDEO_CHECK_PREFIX + 12), false);
});
