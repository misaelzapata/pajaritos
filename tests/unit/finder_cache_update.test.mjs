// A phone that updates from v108 holds its downloaded finders in the cache v108 used («pajaritos-buscadores»), under
// requests that name the catalog file's id (models/buscador/afinado-<hash>.onnx). The update keeps one copy of each:
// app/js/storage/data-migration.js moves it into «pajaritos-finders» under the same request and deletes the emptied
// cache, and app/js/storage/finder-cache.js still finds and removes a copy that could not move yet.
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash, webcrypto } from 'node:crypto';
import { installBrowserFixture } from './browser_fixture.mjs';
import { test } from 'node:test';
import './app_modules.mjs';

const { migrateStorage } = await import('../../app/js/storage/data-migration.js');
const { FINDER_CACHE, OLDER_FINDER_CACHE, deleteEarlierFinders, deleteFinderCopies, finderCacheKey, finderFile } = await import(
  '../../app/js/storage/finder-cache.js'
);

const ORIGIN = 'https://pajaritos.local/';
const CATALOG = JSON.parse(fs.readFileSync(new URL('../../app/models/buscadores.json', import.meta.url), 'utf8'));
const listed = CATALOG.lista.find((entry) => entry.id === 'afinado');
// The entry as the catalog normalizes it when loaded (finder/catalog.js): an English id, the file's own id kept.
const TUNED = { ...listed, id: 'tuned', fileId: listed.id };
const EARLIER = { ...TUNED, sha256: TUNED.earlier[0] };
const fileName = (entry) => `${entry.fileId}-${entry.sha256.slice(0, 12)}.onnx`;

// The browser's CacheStorage, holding requests by absolute URL; a put of a planted path fails as a full phone does.
class MemoryCacheStorage {
  constructor() {
    this.caches = new Map();
    this.failingPut = null;
  }
  async has(name) {
    return this.caches.has(name);
  }
  async keys() {
    return [...this.caches.keys()];
  }
  async delete(name) {
    return this.caches.delete(name);
  }
  async open(name) {
    if (!this.caches.has(name)) this.caches.set(name, new Map());
    const entries = this.caches.get(name);
    const url = (request) => new URL(request.url ?? request, ORIGIN).href;
    return {
      keys: async () => [...entries.keys()].map((href) => new Request(href)),
      match: async (request) => entries.get(url(request))?.clone(),
      put: async (request, response) => {
        if (url(request) === this.failingPut) throw new DOMException('Planted full storage', 'QuotaExceededError');
        entries.set(url(request), response.clone());
      },
      delete: async (request) => entries.delete(url(request)),
    };
  }
  names(cacheName) {
    return [...(this.caches.get(cacheName)?.keys() ?? [])].map((href) => href.split('/').pop());
  }
}

async function phoneFromV108() {
  const storage = new MemoryCacheStorage();
  globalThis.caches = storage;
  await (await storage.open(OLDER_FINDER_CACHE)).put(finderCacheKey(EARLIER), new Response('earlier finder bytes'));
  return storage;
}

test('the update moves the downloaded finder under the same request and deletes the cache v108 used', async () => {
  const storage = await phoneFromV108();
  await migrateStorage(null, { caches: storage });
  assert.equal(await storage.has(OLDER_FINDER_CACHE), false);
  assert.deepEqual(storage.names(FINDER_CACHE), [fileName(EARLIER)]);
  assert.equal(await (await finderFile(TUNED)).text(), 'earlier finder bytes');
  assert.equal(await finderFile(TUNED, true), null, 'the current file is still to be downloaded');
});

test('downloading the current file leaves only that file', async () => {
  const storage = await phoneFromV108();
  await migrateStorage(null, { caches: storage });
  await (await storage.open(FINDER_CACHE)).put(finderCacheKey(TUNED), new Response('current finder bytes'));
  await deleteEarlierFinders(TUNED);
  assert.deepEqual(storage.names(FINDER_CACHE), [fileName(TUNED)]);
  assert.equal(await (await finderFile(TUNED, true)).text(), 'current finder bytes');
  assert.deepEqual(await storage.keys(), [FINDER_CACHE]);
});

test('a finder that could not move is still found, removing it clears it, and the next start deletes the old cache', async () => {
  const storage = await phoneFromV108();
  storage.failingPut = new URL(finderCacheKey(EARLIER), ORIGIN).href;
  await migrateStorage(null, { caches: storage });
  assert.deepEqual(storage.names(OLDER_FINDER_CACHE), [fileName(EARLIER)]);
  assert.equal(await (await finderFile(TUNED)).text(), 'earlier finder bytes');
  await deleteFinderCopies(TUNED);
  assert.equal(await finderFile(TUNED), null);
  storage.failingPut = null;
  await migrateStorage(null, { caches: storage });
  assert.equal(await storage.has(OLDER_FINDER_CACHE), false);
  assert.deepEqual(storage.names(FINDER_CACHE), []);
});

test('a copy the finders cache already holds wins over the moved one', async () => {
  const storage = await phoneFromV108();
  await (await storage.open(FINDER_CACHE)).put(finderCacheKey(EARLIER), new Response('copy already moved'));
  await migrateStorage(null, { caches: storage });
  assert.equal(await (await finderFile(TUNED)).text(), 'copy already moved');
  assert.equal(await storage.has(OLDER_FINDER_CACHE), false);
});

test('a failed cache write keeps the working finder until a complete update replaces it', async t => {
  const { document } = installBrowserFixture();
  const element = document.getElementById;
  document.getElementById = id => id === 'finder-list' ? null : element(id);
  if (!globalThis.crypto) globalThis.crypto = webcrypto;
  const { downloadFinder } = await import('../../app/js/finder/catalog.js');
  const bytes = 'new finder', sha256 = createHash('sha256').update(bytes).digest('hex');
  const entry = { ...TUNED, sha256, parts: ['model.part'], bytes: bytes.length };
  t.mock.method(globalThis, 'fetch', async () => new Response(bytes));
  const storage = await phoneFromV108();
  storage.failingPut = new URL(finderCacheKey(entry), ORIGIN).href;
  assert.equal(await downloadFinder(entry, false), false);
  assert.equal(await (await finderFile(entry))?.text(), 'earlier finder bytes');
  storage.failingPut = null;
  assert.equal(await downloadFinder(entry, false), true);
  assert.equal(await (await finderFile(entry, true)).text(), bytes);
  assert.deepEqual(storage.names(OLDER_FINDER_CACHE), []);
  assert.deepEqual(storage.names(FINDER_CACHE), [fileName(entry)]);
});

test('downloading the removed fine-tuned file while COCO-SSD watches restores confirmation and keeps the choice', async t => {
  const { document } = installBrowserFixture();
  const element = document.getElementById;
  document.getElementById = id => id === 'finder-list' ? null : element(id);
  if (!globalThis.crypto) globalThis.crypto = webcrypto;
  const { deleteFinder, downloadFromList } = await import('../../app/js/finder/catalog.js');
  const bytes = 'fine-tuned finder', sha256 = createHash('sha256').update(bytes).digest('hex');
  const entry = { ...TUNED, id: 'tuned', sha256, parts: ['model.part'], bytes: bytes.length };
  t.mock.method(globalThis, 'fetch', async () => new Response(bytes));
  await phoneFromV108();
  const choice = document.getElementById('setting-finder-id');
  choice.value = 'basic';
  await deleteFinder(entry);
  assert.equal(localStorage.getItem('pajaritos-removed-confirmation'), '1');
  assert.equal(await downloadFromList(entry), true);
  assert.equal(choice.value, 'basic', 'COCO-SSD stays the watching finder');
  assert.equal(localStorage.getItem('pajaritos-removed-confirmation'), null, 'the file confirms visits again');
  assert.equal(await (await finderFile(entry, true)).text(), bytes);
  const list = fs.readFileSync(new URL('../../app/js/screens/finder-list.js', import.meta.url), 'utf8');
  assert.match(list, /dataset\.action === "download"\) downloadFromList\(finderEntry\)/);
});
