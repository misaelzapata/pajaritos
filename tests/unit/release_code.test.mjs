// Drive the real install and fetch handlers with two page generations and no network after takeover.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { digest, SCOPE, serviceWorker } from './service_worker_fixture.mjs';

const prefix = serviceWorker().releasePrefix;
const main = 'js/main.js';
const settings = 'js/screens/settings-screen.js';
const world = 'js/species/world-model.js';

async function setup(previousPrefix) {
  const files = {
    './': 'new page',
    'index.html': 'new page',
    [prefix + main]: 'unchanged entry',
    [prefix + settings]: 'new Settings',
    [prefix + 'finder-worker.js']: 'new worker',
  };
  const worker = serviceWorker();
  worker.useManifest(files);
  worker.WORLD.splice(0, worker.WORLD.length, [prefix + world, digest('world code')]);
  worker.optionalHashes.set(prefix + world, digest('world code'));
  for (const [path, hash] of [...worker.CORE, ...worker.WORLD]) {
    if (path.startsWith(prefix)) worker.releaseHashes.set(path, hash);
  }
  const previous = await worker.caches.open('pajaritos-v2');
  await previous.put('./', new Response('previous page'));
  await previous.put('index.html', new Response('previous page'));
  await previous.put(previousPrefix + main, new Response('unchanged entry'));
  await previous.put(previousPrefix + settings, new Response('old Settings'));
  // Same bytes without the isolation header cannot be used by the next generation of workers.
  await previous.put(previousPrefix + 'finder-worker.js', new Response('new worker'));
  const load = async path => {
    const pending = [];
    const response = await worker.answer({ request: new Request(SCOPE + path), waitUntil: promise => pending.push(promise) }, path);
    await Promise.all(pending);
    return response;
  };
  return { worker, previous, files, load };
}

for (const old of ['', 'v2/']) {
  test('a ' + (old || 'legacy') + ' tab keeps its original Settings across takeover, even offline', async () => {
    const { worker, previous, load } = await setup(old);
    const shared = await worker.caches.open('pajaritos-files');
    await shared.put('lib/engine-wire.js', new Response('original protocol'));
    await worker.saveVersion();
    const fetched = worker.state.requests.map(row => row.request);
    assert.ok(!fetched.includes(prefix + main));
    assert.ok(fetched.includes(prefix + settings));
    assert.ok(fetched.includes(prefix + 'finder-worker.js'));
    assert.ok(!fetched.includes(prefix + world));
    await worker.activate();
    worker.state.fetch = undefined;
    assert.equal(await previous.match('./'), undefined);
    assert.equal(await previous.match('index.html'), undefined);
    assert.equal(await (await load(old + settings)).text(), 'old Settings');
    assert.equal(await (await load(prefix + settings)).text(), 'new Settings');
    assert.equal(await (await load(prefix + main)).text(), 'unchanged entry');
    if (!old) assert.equal(await (await load('lib/engine-wire.js')).text(), 'original protocol');
    assert.equal(worker.state.requests.length, fetched.length);
  });
}

test('missing legacy code cannot fall through to a live module of another release', async () => {
  const { worker, load } = await setup('');
  await worker.saveVersion();
  await worker.activate();
  worker.state.fetch = () => new Response('a different build');
  const count = worker.state.requests.length;
  for (const address of ['js/absent.js', 'locales/en.js', 'css/screens.css', 'motion-worker.js',
    prefix + 'js/absent.js', prefix + main + '?v=2']) {
    assert.equal((await load(address)).type, 'error', address);
  }
  assert.equal(worker.state.requests.length, count);
});

test('an older published URL can fetch its own archived file and cannot follow a redirect', async () => {
  const { worker, load } = await setup('v2/');
  await worker.saveVersion();
  await worker.activate();
  worker.state.fetch = (request, init) => {
    assert.equal(request.url, SCOPE + 'v2/' + world);
    assert.equal(init.redirect, 'error');
    return new Response('older world code');
  };
  assert.equal(await (await load('v2/' + world)).text(), 'older world code');
});

test('a corrupt release never completes and leaves the installed page untouched', async () => {
  const { worker, previous, files } = await setup('');
  files[prefix + settings] = 'wrong bytes';
  await assert.rejects(worker.saveVersion(), /not the bytes/);
  assert.equal(await (await previous.match('./')).text(), 'previous page');
  assert.equal(await (await previous.match(settings)).text(), 'old Settings');
  assert.equal(await (await worker.caches.open(worker.VERSION)).match('./'), undefined);
});

test('a missing current entry is verified again and never served from the old directory', async () => {
  const { worker, load, files } = await setup('v2/');
  await worker.saveVersion();
  await worker.activate();
  const current = await worker.caches.open(worker.VERSION);
  await current.delete(prefix + settings);
  files[prefix + settings] = 'old Settings';
  await assert.rejects(load(prefix + settings), /not the bytes/);
  assert.equal(worker.state.requests.at(-1).init.redirect, 'error');
  assert.equal(await current.match(prefix + settings), undefined);
  files[prefix + settings] = 'new Settings';
  assert.equal(await (await load(prefix + settings)).text(), 'new Settings');
  worker.state.fetch = undefined;
  assert.equal(await (await load(prefix + settings)).text(), 'new Settings');
});

test('the optional world script is cached at its release URL only when requested', async () => {
  const { worker, files, load } = await setup('');
  files[prefix + world] = 'world code';
  await worker.saveVersion();
  await worker.activate();
  const current = await worker.caches.open(worker.VERSION);
  assert.equal(await current.match(prefix + world), undefined);
  assert.equal(await (await load(prefix + world)).text(), 'world code');
  worker.state.fetch = undefined;
  assert.equal(await (await load(prefix + world)).text(), 'world code');
  assert.equal(await current.match(world), undefined);
});

const denied = async () => { throw new DOMException('Cache temporarily unavailable', 'UnknownError'); };

test('a later cache failure still checks Settings and leaves readable shared files available offline', async () => {
  for (const failure of ['open', 'match']) {
    const { worker, files, load } = await setup('v2/');
    await worker.saveVersion();
    assert.equal(await (await load(prefix + main)).text(), 'unchanged entry');
    const open = worker.caches.open;
    await (await open('pajaritos-files')).put('lib/runtime.js', new Response('offline runtime'));
    if (failure === 'match') (await open(worker.VERSION)).match = denied;
    else worker.caches.open = name => name === worker.VERSION ? denied() : open(name);
    assert.equal(await (await load(prefix + settings)).text(), 'new Settings');
    const { request, init } = worker.state.requests.at(-1);
    assert.equal(request, prefix + settings);
    assert.equal(init.redirect, 'error');
    assert.equal(init.mode, 'same-origin');
    const viewer = prefix + 'multivista/js/connection.js';
    files[viewer] = 'public viewer';
    assert.equal(await (await load(viewer)).text(), 'public viewer');
    files[prefix + settings] = 'wrong Settings';
    await assert.rejects(load(prefix + settings), /not the bytes/);
    files[prefix + world] = 'wrong optional script';
    await assert.rejects(load(prefix + world), /not the bytes/);
    worker.state.fetch = undefined;
    const count = worker.state.requests.length;
    assert.equal((await load(prefix + settings + '?v=2')).type, 'error');
    assert.equal(await (await load('lib/runtime.js')).text(), 'offline runtime');
    assert.equal(worker.state.requests.length, count);
  }
});

test('an unreadable previous cache only permits the numbered archive URL', async () => {
  for (const failure of ['keys', 'open', 'match']) {
    const { worker, previous, load } = await setup('v2/');
    if (failure === 'match') previous.match = denied;
    else worker.caches[failure] = denied;
    worker.state.fetch = (request, init) => {
      assert.equal(request.url, SCOPE + 'v2/' + settings);
      assert.equal(init.redirect, 'error');
      return new Response('archived Settings');
    };
    assert.equal((await load(settings)).type, 'error');
    assert.equal(await (await load('v2/' + settings)).text(), 'archived Settings');
    assert.equal(worker.state.requests.length, 1);
  }
});

test('a readable completion marker does not strand a later navigation when page reads fail', async () => {
  const { worker, load } = await setup('v2/');
  await worker.saveVersion();
  await load(prefix + main);
  const cache = await worker.caches.open(worker.VERSION);
  cache.match = denied;
  worker.state.fetch = async request => {
    assert.equal(request.url, SCOPE);
    return new Response('new page');
  };
  const request = new Request(SCOPE);
  Object.defineProperty(request, 'mode', { value: 'navigate' });
  const pending = [];
  const response = await worker.answer({ request, waitUntil: task => pending.push(task) }, '');
  assert.equal(await response.text(), 'new page');
  await Promise.all(pending);
});
