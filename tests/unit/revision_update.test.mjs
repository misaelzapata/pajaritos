// A revision (v149.1) reaches every phone as a newer build: from the release it revises, from older releases in
// either layout, and from a phone that holds a build whose name was published twice with different files.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SCOPE, serviceWorker } from './service_worker_fixture.mjs';

// The same worker code under another build name, as the release tooling would write it.
const written = readFileSync(new URL('../../app/sw.js', import.meta.url), 'utf8');
const workerNamed = version => serviceWorker(SCOPE, {
  source: written.replace(/const VERSION = 'pajaritos-[^']+'/, `const VERSION = 'pajaritos-${version}'`),
});

const REVISION = 'v149.1';
const ENTRY = 'js/main.js', SETTINGS = 'js/screens/settings-screen.js', STYLE = 'css/shared.css';
const UNCHANGED_ENTRY = 'entry module, unchanged since v147';

// The assembled revision: its code lives under its own folder, as the site builder publishes it.
function revision() {
  const worker = workerNamed(REVISION);
  const prefix = worker.releasePrefix;
  const files = {
    './': 'page of v149.1',
    'index.html': 'page of v149.1',
    [prefix + ENTRY]: UNCHANGED_ENTRY,
    [prefix + SETTINGS]: 'Settings of v149.1',
    [prefix + STYLE]: 'style of v149.1',
  };
  worker.useManifest(files);
  for (const [path, hash] of worker.CORE) if (path.startsWith(prefix)) worker.releaseHashes.set(path, hash);
  return { worker, prefix, files };
}

// What a phone holds from an installed build: its complete cache, page included.
async function hold(worker, name, files) {
  const cache = await worker.caches.open('pajaritos-' + name);
  for (const [path, bytes] of Object.entries(files)) await cache.put(path, new Response(bytes));
  return cache;
}

const build = (name, folder, entry = UNCHANGED_ENTRY) => ({
  './': 'page of ' + name,
  'index.html': 'page of ' + name,
  [folder + ENTRY]: entry,
  [folder + SETTINGS]: 'Settings of ' + name,
  [folder + STYLE]: 'style of ' + name,
});

async function load(worker, path, mode) {
  const request = new Request(SCOPE + path);
  if (mode) Object.defineProperty(request, 'mode', { value: mode });
  const pending = [];
  const response = await worker.answer({ request, waitUntil: promise => pending.push(promise) }, path);
  await Promise.allSettled(pending);
  return response;
}
const textOf = async response => response.text();
const fetched = worker => worker.state.requests.map(row => (typeof row.request === 'string' ? row.request : row.request.url));

// Installs the revision over what the phone holds, lets it take over, then reloads twice and once more offline.
async function update(held) {
  const { worker, prefix } = revision();
  const previous = await hold(worker, held.name, held.files);
  await worker.saveVersion();
  const current = await worker.caches.open('pajaritos-' + REVISION);
  assert.equal(await textOf(await current.match('./')), 'page of v149.1', 'the revision is saved whole');
  assert.equal(await textOf(await previous.match('./')), held.files['./'], 'the installed page stays until takeover');
  const installRequests = fetched(worker);
  await worker.activate();
  assert.equal(await previous.match('./'), undefined, 'the older page can no longer be opened');
  for (const reload of ['first', 'second']) {
    assert.equal(await textOf(await load(worker, '', 'navigate')), 'page of v149.1', reload + ' reload');
    assert.equal(await textOf(await load(worker, prefix + SETTINGS)), 'Settings of v149.1', reload + ' reload');
  }
  worker.state.fetch = undefined;
  assert.equal(await textOf(await load(worker, '', 'navigate')), 'page of v149.1', 'offline page');
  assert.equal(await textOf(await load(worker, prefix + ENTRY)), UNCHANGED_ENTRY, 'offline entry');
  assert.equal(await textOf(await load(worker, prefix + STYLE)), 'style of v149.1', 'offline style');
  return { worker, prefix, previous, installRequests };
}

// A worker removes the page of every older build when it takes over, and leaves a newer build alone.
async function pageAfterTakeover(running, held) {
  const worker = workerNamed(running);
  worker.useManifest(build(running, ''));
  const cache = await hold(worker, held, build(held, ''));
  await worker.saveVersion();
  await worker.activate();
  return cache.match('./');
}

test('build names order as numbers on both parts, a release before its revisions', async () => {
  const ordered = ['v148', 'v149', 'v149.1', 'v149.9', 'v149.10', 'v150'];
  for (let index = 1; index < ordered.length; index++) {
    const older = ordered[index - 1], newer = ordered[index];
    assert.equal(await pageAfterTakeover(newer, older), undefined, newer + ' sees ' + older + ' as older');
    assert.ok(await pageAfterTakeover(older, newer), older + ' sees ' + newer + ' as newer');
  }
  const worker = workerNamed('v149.10');
  worker.useManifest(build('v149.10', ''));
  for (const name of ['v148', 'v149', 'v149.9', 'v149.2']) await hold(worker, name, build(name, ''));
  await worker.saveVersion();
  await worker.activate();
  assert.deepEqual((await worker.caches.keys()).sort(), ['pajaritos-files', 'pajaritos-v149.10', 'pajaritos-v149.9'],
    'the newest older build is v149.9, not v149.2');
});

test('a revision keeps its whole name in its cache and its code folder', () => {
  const { worker, prefix } = revision();
  assert.equal(worker.VERSION, 'pajaritos-v149.1');
  assert.equal(prefix, 'v149.1/');
});

test('v149 updates to v149.1, reusing unchanged code and keeping the open page on its own folder', async () => {
  const held = { name: 'v149', files: build('v149', 'v149/') };
  const { worker, prefix, installRequests } = await update(held);
  assert.ok(!installRequests.includes(prefix + ENTRY), 'the unchanged entry is copied from the v149 cache');
  assert.ok(installRequests.includes(prefix + SETTINGS), 'changed code is fetched');
  assert.equal(await textOf(await load(worker, 'v149/' + SETTINGS)), 'Settings of v149', 'the open v149 page offline');
  assert.deepEqual((await worker.caches.keys()).sort(), ['pajaritos-files', 'pajaritos-v149', 'pajaritos-v149.1']);
});

test('the v148 release updates to v149.1 from its unversioned layout', async () => {
  const held = { name: 'v148', files: build('v148', '') };
  const { worker, prefix, installRequests } = await update(held);
  assert.ok(!installRequests.includes(prefix + ENTRY), 'the unchanged entry is copied from the v148 cache');
  assert.equal(await textOf(await load(worker, SETTINGS)), 'Settings of v148', 'the open v148 page offline');
});

test('the v148 debug build, same name with other files, updates to v149.1', async () => {
  const debug = { ...build('v148 debug', '', 'entry module of the debug build'), 'js/core/error-report.js': 'debug only' };
  const { worker, prefix, installRequests } = await update({ name: 'v148', files: debug });
  assert.ok(installRequests.includes(prefix + ENTRY), 'code that differs from the held copy is fetched and verified');
  assert.equal(await textOf(await load(worker, 'js/core/error-report.js')), 'debug only', 'the open debug page offline');
});

test('a phone holding one v148 build refuses the other build of that name, which is why a revision takes a new name', async () => {
  const worker = workerNamed('v148');
  worker.useManifest(build('v148 debug', ''));
  const held = await hold(worker, 'v148', build('v148', ''));
  await assert.rejects(worker.saveVersion(), /pajaritos-v148 is already saved with another page/);
  assert.equal(worker.state.requests.length, 0);
  assert.equal(await textOf(await held.match('./')), 'page of v148');
});

test('v147 updates to v149.1', async () => {
  const { worker, installRequests, prefix } = await update({ name: 'v147', files: build('v147', '') });
  assert.ok(!installRequests.includes(prefix + ENTRY));
  assert.equal(await textOf(await load(worker, SETTINGS)), 'Settings of v147');
});

test('a phone with v149 waiting behind v148 updates to v149.1 and keeps only the newest older build', async () => {
  const { worker } = revision();
  await hold(worker, 'v148', build('v148', ''));
  await hold(worker, 'v149', build('v149', 'v149/'));
  await worker.saveVersion();
  await worker.activate();
  assert.deepEqual((await worker.caches.keys()).sort(), ['pajaritos-files', 'pajaritos-v149', 'pajaritos-v149.1']);
  worker.state.fetch = undefined;
  assert.equal(await textOf(await load(worker, '', 'navigate')), 'page of v149.1');
});

test('v149.1 never goes back to v149: its caches, its pages and its fallback ignore the older release', async () => {
  const release = workerNamed('v149');
  release.useManifest(build('v149', ''));
  const newer = await hold(release, REVISION, build('v149.1', 'v149.1/'));
  await release.saveVersion();
  await release.activate();
  assert.equal(await textOf(await newer.match('./')), 'page of v149.1', 'an older worker leaves the revision whole');
  release.state.fetch = async () => new Response('', { status: 404 });
  assert.equal((await load(release, 'img/absent.webp')).status, 404, 'no fallback to a newer build');

  const { worker } = revision();
  await hold(worker, 'v149', build('v149', 'v149/'));
  await worker.saveVersion();
  await worker.activate();
  worker.state.fetch = async () => new Response('<html lang="es" data-version="v149">');
  assert.equal(await textOf(await load(worker, '', 'navigate')), 'page of v149.1', 'the network page of v149 is not shown');
});

test('a waiting revision asks every page under its whole name', async () => {
  const { worker } = revision();
  const asked = [];
  worker.state.clients = [{
    url: SCOPE,
    postMessage(message, [port]) {
      asked.push(message);
      port.postMessage({ busy: false });
    },
  }];
  assert.equal((await worker.takeOverIfAllAgree()).type, 'activating');
  assert.deepEqual(asked.map(message => message.version), ['pajaritos-v149.1']);
});

test('a served page of the same build needs no update check, and any other build name asks for one', async () => {
  const { worker } = revision();
  await worker.saveVersion();
  // Only a same-origin page is read, which the browser marks as a basic response.
  const serve = version => {
    worker.state.fetch = async () => Object.defineProperty(
      new Response(`<html class="is-untranslated" lang="es-AR" data-version="${version}">`), 'type', { value: 'basic' });
  };
  serve('v149.1');
  assert.equal(await textOf(await load(worker, '', 'navigate')), 'page of v149.1');
  assert.equal(worker.state.updates ?? 0, 0);
  for (const [count, version] of [[1, 'v149'], [2, 'v149.2'], [3, 'v150']]) {
    serve(version);
    assert.equal(await textOf(await load(worker, '', 'navigate')), 'page of v149.1', 'the saved page is shown');
    assert.equal(worker.state.updates, count, version);
  }
});
