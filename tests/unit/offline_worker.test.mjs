// Offline releases remain whole, verified and isolated from home-server requests.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { digest, serviceWorker, SCOPE } from './service_worker_fixture.mjs';

test('a download bypasses browser caches and rejects bytes that do not match the release hash', async () => {
  const worker = serviceWorker();
  worker.state.fetch = async () => new Response('synthetic wrong bytes');
  await assert.rejects(worker.fetchChecked('js/main.js', digest('expected')), /not the bytes/);
  assert.equal(worker.state.requests[0].init.cache, 'no-store');
  worker.state.fetch = async () => new Response('', { status: 404 });
  await assert.rejects(worker.fetchChecked('js/main.js', digest('expected')), /404/);
});

test('a matching cached module is reused offline and a stale cached module is replaced', async () => {
  const worker = serviceWorker();
  const previous = await worker.caches.open('pajaritos-v1');
  const current = await worker.caches.open(worker.VERSION);
  await previous.put('js/main.js', new Response('expected'));
  await worker.saveOwn(current, [previous], 'js/main.js', digest('expected'));
  assert.equal(await (await current.match('js/main.js')).text(), 'expected');
  assert.equal(worker.state.requests.length, 0);
  worker.state.fetch = async () => new Response('replacement');
  await worker.saveOwn(current, [previous], 'js/main.js', digest('replacement'));
  assert.equal(await (await current.match('js/main.js')).text(), 'replacement');
});

test('the page completion marker is saved only after every manifest file passes its hash', async () => {
  const worker = serviceWorker();
  const files = { './': 'page', 'index.html': 'page', 'js/main.js': 'module' };
  worker.useManifest(files);
  worker.state.fetch = async (path) => path === 'models/birds_ar.json'
    ? new Response('', { status: 404 }) : new Response(path === 'js/main.js' ? 'corrupt' : 'page');
  const old = await worker.caches.open('pajaritos-v1');
  await old.put('./', new Response('previous complete page'));
  await assert.rejects(worker.saveVersion(), /not the bytes/);
  assert.equal(await (await worker.caches.open(worker.VERSION)).match('./'), undefined);
  assert.equal(await (await old.match('./')).text(), 'previous complete page');
});

test('a complete synthetic release saves the page and all its assets', async () => {
  const worker = serviceWorker();
  const files = { './': 'page', 'index.html': 'page', 'js/main.js': 'module', 'css/shared.css': 'style' };
  worker.useManifest(files);
  await worker.saveVersion();
  const cache = await worker.caches.open(worker.VERSION);
  for (const [path, bytes] of Object.entries(files)) assert.equal(await (await cache.match(path)).text(), bytes);
});

test('an installed version cannot be overwritten by different page bytes with the same version', async () => {
  const worker = serviceWorker();
  worker.useManifest({ './': 'new page', 'index.html': 'new page' });
  await worker.complete();
  await assert.rejects(worker.saveVersion(), /higher number/);
  assert.equal(worker.state.requests.length, 0);
});

test('the cached release and immutable shared assets load with the network offline', async () => {
  const worker = serviceWorker();
  await worker.complete();
  const cache = await worker.caches.open(worker.VERSION);
  await cache.put('js/main.js', new Response('cached module'));
  await (await worker.caches.open('pajaritos-files')).put('lib/runtime.js', new Response('cached runtime'));
  for (const [path, expected] of [['js/main.js', 'cached module'], ['lib/runtime.js', 'cached runtime']]) {
    const response = await worker.answer({ request: { url: SCOPE + path, mode: 'cors' } }, path);
    assert.equal(await response.text(), expected);
  }
  assert.equal(worker.state.requests.length, 0);
});

test('offline navigation returns the cached page', async () => {
  const worker = serviceWorker();
  await worker.complete();
  const pending = [];
  const response = await worker.answer({
    request: { url: SCOPE, mode: 'navigate' }, waitUntil: (promise) => pending.push(promise),
  }, '');
  assert.equal(await response.text(), 'synthetic page');
  await Promise.all(pending);
});

test('a repeat open on the site answers with the saved page without waiting for the network', async () => {
  const worker = serviceWorker();
  await worker.complete();
  worker.state.fetch = () => new Promise(() => {});
  const pending = [];
  const answer = worker.answer({
    request: { url: SCOPE, mode: 'navigate' }, waitUntil: (promise) => pending.push(promise),
  }, '');
  const late = new Promise((resolve) => setTimeout(() => resolve('waited for the network'), 200));
  const response = await Promise.race([answer, late]);
  assert.notEqual(response, 'waited for the network');
  assert.equal(await response.text(), 'synthetic page');
  assert.equal(worker.state.requests.length, 1, 'the update probe still asks the host');
  assert.equal(pending.length, 1);
});

for (const [address, waits] of [['', true], ['?diag', false]]) {
  test(`a page at the host root ${waits ? 'still yields to' : 'answers at once on'} ${address || '/'}`, async () => {
    const root = 'https://pajaritos.local/';
    const worker = serviceWorker(root);
    await worker.complete();
    const redirect = { type: 'opaqueredirect', ok: false, clone() { return this; }, text: async () => '' };
    let answerNetwork;
    worker.state.fetch = () => new Promise((resolve) => { answerNetwork = resolve; });
    let settled = false;
    const answer = worker.answer({ request: { url: root + address, mode: 'navigate' }, waitUntil() {} }, '')
      .then((response) => { settled = true; return response; });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(settled, !waits);
    answerNetwork(redirect);
    const response = await answer;
    if (waits) assert.equal(response, redirect);
    else assert.equal(await response.text(), 'synthetic page');
  });
}

for (const failure of ['offline', '404']) {
  test(`the ${failure} fallback ignores the cache of a release still installing`, async () => {
    const worker = serviceWorker();
    await worker.complete();
    if (failure === '404') worker.state.fetch = async () => new Response('', { status: 404 });
    const next = await worker.caches.open('pajaritos-v999.0.0');
    const previous = await worker.caches.open('pajaritos-v1');
    await previous.put('img/old.webp', new Response('previous'));
    await next.put('img/old.webp', new Response('unreleased'));
    await next.put('img/new.webp', new Response('unreleased'));
    const load = path => worker.answer({ request: { url: SCOPE + path, mode: 'cors' } }, path);
    assert.equal(await (await load('img/old.webp')).text(), 'previous');
    assert.equal((await load('img/new.webp')).status, failure === '404' ? 404 : 0);
  });
}

test('POST, cross-origin, home API, worker and downloaded-finder requests bypass offline interception', () => {
  const worker = serviceWorker();
  for (const [url, method] of [
    [SCOPE + 'js/main.js', 'POST'], ['https://example.invalid/js/main.js', 'GET'],
    [SCOPE + '_pairing/request', 'GET'], [SCOPE + '_visits', 'GET'],
    [SCOPE + 'sw.js', 'GET'], [SCOPE + 'models/buscador/synthetic.onnx', 'GET'],
  ]) {
    let intercepted = false;
    worker.handlers.get('fetch')({ request: { url, method }, respondWith: () => { intercepted = true; } });
    assert.equal(intercepted, false, `${method} ${url}`);
  }
});

test('activation retains downloaded finders and unrelated caches while removing obsolete version caches', async () => {
  const worker = serviceWorker();
  for (const name of ['pajaritos-v1', 'pajaritos-v2']) {
    await (await worker.caches.open(name)).put('./', new Response(name));
  }
  await (await worker.caches.open('pajaritos-finders')).put('models/buscador/synthetic.onnx', new Response('finder'));
  await (await worker.caches.open('synthetic-user-data')).put('visit', new Response('visit bytes'));
  await worker.activate();
  const names = await worker.caches.keys();
  assert.equal(names.includes('pajaritos-v1'), false);
  assert.equal(names.includes('pajaritos-v2'), true);
  assert.equal(await (await (await worker.caches.open('pajaritos-finders')).match('models/buscador/synthetic.onnx')).text(), 'finder');
  assert.equal(await (await (await worker.caches.open('synthetic-user-data')).match('visit')).text(), 'visit bytes');
  assert.equal(worker.state.claims, 1);
});

test('install failure reports its cause to app windows and still rejects the update', async () => {
  const worker = serviceWorker(), messages = [];
  worker.useManifest({ './': 'new page', 'index.html': 'new page' });
  await worker.complete();
  worker.state.clients = [
    { url: SCOPE, postMessage() { throw new Error('closed'); } },
    ...['?diag', 'index.html', 'multivista/', 'licencias.html'].map(path => ({
      url: SCOPE + path, postMessage: message => messages.push({path, ...message}),
    })),
  ];
  let saving;
  worker.handlers.get('install')({ waitUntil: promise => { saving = promise; } });
  await assert.rejects(saving, /higher number/);
  assert.deepEqual(messages.map(message => message.path), ['?diag', 'index.html']);
  for (const message of messages) {
    assert.equal(message.type, 'install-error');
    assert.equal(message.version, worker.VERSION);
    assert.match(message.reason, /higher number/);
  }
});
