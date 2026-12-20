// The service worker registered for the whole origin, as on the site, which shows the app's page at its root while the
// worker and the app's files stay in /app/: both addresses are the app's page, the files keep the cache entries the
// folder's registration saved, and the site's other pages are left alone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SCOPE, serviceWorker } from './service_worker_fixture.mjs';

const ORIGIN = 'https://pajaritos.app/';
const SCRIPT = ORIGIN + 'app/sw.js';
const rootWorker = (options = {}) => serviceWorker(ORIGIN, { script: SCRIPT, ...options });

// Dispatches a GET to the worker's fetch handler; resolves with its answer, or null when it leaves it to the network.
function dispatch(worker, url, mode = 'cors') {
  let answered = null;
  worker.handlers.get('fetch')({
    request: { url, method: 'GET', mode, cache: 'default' },
    respondWith: (response) => { answered = response; },
    waitUntil() {},
  });
  return answered;
}

test('the root and the app folder both open the saved page, without waiting for the network', async () => {
  const worker = rootWorker();
  await worker.complete();
  worker.state.fetch = () => new Promise(() => {});
  for (const address of ['', '?diag', '?c=synthetic', 'app/', 'app/index.html']) {
    const answer = dispatch(worker, ORIGIN + address, 'navigate');
    assert.ok(answer, address);
    const late = new Promise((resolve) => setTimeout(() => resolve('waited for the network'), 200));
    const response = await Promise.race([answer, late]);
    assert.notEqual(response, 'waited for the network', address);
    assert.equal(await response.text(), 'synthetic page', address);
  }
});

test('files under /app/ come from the entries the folder registration saved, with nothing downloaded', async () => {
  const held = new Map();
  const folder = serviceWorker(SCOPE, { held });
  await folder.complete();
  await (await folder.caches.open(folder.VERSION)).put('js/main.js', new Response('saved module'));
  const worker = rootWorker({ held });
  const response = await dispatch(worker, ORIGIN + 'app/js/main.js');
  assert.equal(await response.text(), 'saved module');
  assert.deepEqual([...held.get(worker.VERSION).entries.keys()], [ORIGIN + 'app/', ORIGIN + 'app/js/main.js']);
  assert.equal(worker.state.requests.length, 0);
});

test("the site's other pages and files are left to the network", async () => {
  const worker = rootWorker();
  await worker.complete();
  for (const address of [
    'info/', 'en/info/', 'downloads/', 'en/downloads/', 'downloads/available.json', 'css/landing.css',
    'js/tag-manager.js', 'img/share/visits.es.png', 'sw.js', 'index.html', 'en/', 'api/signup', 'favicon.ico',
    'app/sw.js', 'app/_status',
  ]) {
    assert.equal(dispatch(worker, ORIGIN + address, 'navigate'), null, address);
  }
});

test('an update asks the app pages at the root and in the folder, and no other page', async () => {
  const worker = rootWorker();
  const asked = [];
  worker.state.clients = [
    '', '?diag', 'app/', 'app/index.html', 'info/', 'downloads/', 'app/multivista/', 'en/',
  ].map((address) => ({
    url: ORIGIN + address,
    postMessage(message, [port]) {
      asked.push(address);
      port.postMessage({ type: 'may-update', busy: false });
    },
  }));
  assert.equal((await worker.takeOverIfAllAgree()).type, 'activating');
  assert.deepEqual(asked, ['', '?diag', 'app/', 'app/index.html']);
});

test('activation keeps the previous release under /app/ without its page, as the folder registration did', async () => {
  const worker = rootWorker();
  const previous = await worker.caches.open('pajaritos-v1');
  await previous.put('./', new Response('previous page'));
  await previous.put('index.html', new Response('previous page'));
  await previous.put('img/old.webp', new Response('previous picture'));
  await worker.activate();
  assert.deepEqual([...previous.entries.keys()], [ORIGIN + 'app/img/old.webp']);
  assert.equal(worker.state.claims, 1);
});

test('the registration for the folder alone keeps its own addresses', async () => {
  const worker = serviceWorker(SCOPE, { script: SCOPE + 'sw.js' });
  await worker.complete();
  assert.equal(dispatch(worker, ORIGIN, 'navigate'), null);
  assert.equal(await (await dispatch(worker, SCOPE, 'navigate')).text(), 'synthetic page');
});
