// app/js/core/fetch-progress.js: a first download of the app's models shows how much has arrived, at most about three
// times a second, and shows nothing when the files come from the service worker's cache; the bytes arrive whole, and
// a body that is not the size its Content-Length announced fails.
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';

const { PROGRESS_INTERVAL_MS, createDownloadMeter, fetchModelFiles, readWithProgress } = await import(
  '../../app/js/core/fetch-progress.js'
);

// The meter's clock, moved by the slow responses below.
let clock = 0;
const testClock = () => clock;

// A response whose chunks arrive one interval apart on the test clock, as from a slow network.
function slowResponse(chunks, headers = {}) {
  let index = 0;
  const body = new ReadableStream({
    pull(controller) {
      if (index === chunks.length) return controller.close();
      clock += PROGRESS_INTERVAL_MS + 1;
      controller.enqueue(Uint8Array.from(chunks[index++]));
    },
  });
  return new Response(body, { headers });
}

async function read(response) {
  const calls = [];
  const bytes = await readWithProgress(response, (receivedBytes, totalBytes) =>
    calls.push([receivedBytes, totalBytes]),
  );
  return { bytes: [...bytes], calls };
}

// The page's fetch, service worker and caches for one test: files by URL, and the URLs the cache holds.
async function withPage({ files, cached = [], controlled = true, requests = [] }, run) {
  const realFetch = globalThis.fetch,
    realNow = Date.now,
    navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  globalThis.fetch = async (url, options) => {
    requests.push([url, options]);
    return files[url]
      ? slowResponse(files[url], { 'Content-Length': String(files[url].flat().length) })
      : new Response('', { status: 404 });
  };
  globalThis.caches = { match: async (url) => (cached.includes(url) ? new Response('') : undefined) };
  Object.defineProperty(globalThis, 'navigator', {
    value: { serviceWorker: { controller: controlled ? {} : null } },
    configurable: true,
  });
  clock = 0;
  Date.now = testClock;
  try {
    return await run();
  } finally {
    globalThis.fetch = realFetch;
    Date.now = realNow;
    delete globalThis.caches;
    if (navigatorDescriptor) Object.defineProperty(globalThis, 'navigator', navigatorDescriptor);
    else delete globalThis.navigator;
  }
}

const MODEL = { 'models/a.onnx': [[1, 2, 3], [4, 5]], 'lib/b.wasm': [[6], [7, 8], [9]] };

test('a known size is counted against as each chunk arrives, and the bytes arrive whole', async () => {
  const { bytes, calls } = await read(slowResponse([[1, 2], [3, 4, 5]], { 'Content-Length': '5' }));
  assert.deepEqual(bytes, [1, 2, 3, 4, 5]);
  assert.deepEqual(calls, [[2, 5], [5, 5]]);
});

test('a compressed or unannounced size is unknown', async () => {
  const compressed = await read(slowResponse([[1, 2], [3]], { 'Content-Length': '2', 'Content-Encoding': 'gzip' }));
  assert.deepEqual(compressed, { bytes: [1, 2, 3], calls: [[2, null], [3, null]] });
  const unannounced = await read(slowResponse([[1], [2, 3]]));
  assert.deepEqual(unannounced, { bytes: [1, 2, 3], calls: [[1, null], [3, null]] });
});

test('a body longer or shorter than its Content-Length fails', async () => {
  await assert.rejects(read(slowResponse([[1, 2], [3]], { 'Content-Length': '2' })), /llegó incompleto/);
  await assert.rejects(read(slowResponse([[1, 2], [3]], { 'Content-Length': '4' })), /llegó incompleto/);
});

test('nothing is shown within the first interval, so a quick read shows no download and no end', () => {
  clock = 0;
  const reports = [];
  const meter = createDownloadMeter((progress) => reports.push(progress), testClock);
  const file = meter.track();
  clock = PROGRESS_INTERVAL_MS - 1;
  file.update(10, 10);
  file.finish();
  meter.end();
  assert.deepEqual(reports, []);
});

test('files read together are shown as one sum, at most once per interval, then null at the end', () => {
  clock = 0;
  const reports = [];
  const meter = createDownloadMeter((progress) => reports.push(progress), testClock);
  const first = meter.track(),
    second = meter.track();
  clock = PROGRESS_INTERVAL_MS;
  first.update(1, 10);
  clock += PROGRESS_INTERVAL_MS - 1;
  second.update(2, 20);
  clock += 1;
  first.update(5, 10);
  meter.end();
  first.update(10, 10);
  assert.deepEqual(reports, [
    { receivedBytes: 1, totalBytes: null },
    { receivedBytes: 7, totalBytes: 30 },
    null,
  ]);
});

test('a finished file whose size was unknown counts the bytes that came', () => {
  clock = 0;
  const reports = [];
  const meter = createDownloadMeter((progress) => reports.push(progress), testClock);
  const description = meter.track(),
    weights = meter.track();
  description.update(3, null);
  description.finish();
  clock = PROGRESS_INTERVAL_MS;
  weights.update(1, 4);
  assert.deepEqual(reports, [{ receivedBytes: 4, totalBytes: 7 }]);
});

test('a first download shows its progress, then the step again, and gives the files in order', async () => {
  const reports = [];
  const requests = [];
  const files = await withPage({ files: MODEL, requests }, () =>
    fetchModelFiles(Object.keys(MODEL), (progress) => reports.push(progress)),
  );
  assert.deepEqual(files.map((bytes) => [...bytes]), [[1, 2, 3, 4, 5], [6, 7, 8, 9]]);
  assert.deepEqual(requests, Object.keys(MODEL).map((url) => [url, { cache: 'force-cache' }]));
  assert.ok(reports.length >= 2);
  assert.equal(reports.at(-1), null);
  // The total is unknown until both files have announced their sizes, 5 and 4 bytes.
  const shown = reports.slice(0, -1);
  assert.ok(shown.every(({ receivedBytes, totalBytes }) => receivedBytes > 0 && [null, 9].includes(totalBytes)));
  assert.equal(shown.at(-1).totalBytes, 9);
});

test('files the service worker keeps show no download', async () => {
  const reports = [];
  const files = await withPage({ files: MODEL, cached: Object.keys(MODEL) }, () =>
    fetchModelFiles(Object.keys(MODEL), (progress) => reports.push(progress)),
  );
  assert.deepEqual(files.map((bytes) => bytes.length), [5, 4]);
  assert.deepEqual(reports, []);
});

test('a page the service worker does not control yet shows the download, though the cache holds it', async () => {
  const reports = [];
  await withPage({ files: MODEL, cached: Object.keys(MODEL), controlled: false }, () =>
    fetchModelFiles(Object.keys(MODEL), (progress) => reports.push(progress)),
  );
  assert.ok(reports.length >= 2);
});

test('a missing file fails with its address and status', async () => {
  await withPage({ files: MODEL }, () =>
    assert.rejects(fetchModelFiles(['models/a.onnx', 'models/missing.onnx']), /models\/missing\.onnx: 404/),
  );
});

test('an incomplete download and its saved error detail follow the display language', async (context) => {
  const { language, setLanguage, t, technicalDetail } = await import('../../app/js/i18n/i18n.js');
  context.after(() => setLanguage(language));
  const truncated = () => read(slowResponse([[1]], { 'Content-Length': '2' }));
  setLanguage('es');
  let detail;
  await assert.rejects(truncated(), error => {
    detail = technicalDetail(error);
    return error.message === t('error.incompleteDownload');
  });
  setLanguage('en');
  await assert.rejects(truncated(), /incomplete download/);
  const notice = () => t('settings.couldnTDownloadItTryAgainWithAGood', { e: detail });
  assert.match(notice(), /incomplete download/);
  setLanguage('ja');
  assert.doesNotMatch(notice(), /incomplete download|llegó incompleto/);
  setLanguage('es');
  assert.match(notice(), /llegó incompleto/);
});
