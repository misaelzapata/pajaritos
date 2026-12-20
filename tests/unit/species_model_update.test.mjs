import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import './app_modules.mjs';
import { createModelUpdates, holdSpeciesModel } from '../../app/js/species/model-update.js';
import { createSpeciesLoader } from '../../app/js/species/model-loader.js';
import { regionForCountry, weightName } from '../../app/js/species/regions.js';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const model = version => ({
  kind: 'onnx', file: `birds_ar_v${version}.onnx`, modelName: `birds_ar_v${version}`,
  released: 0, release() { this.released++; },
});

async function fixture(t, country = 'AR') {
  const previous = model(4), next = model(5);
  const region = regionForCountry(country);
  if (country !== 'AR') {
    for (const [target, version] of [[previous, 4], [next, 5]]) {
      target.region = region;
      target.file = weightName(region, version);
      target.modelName = region.base.replace('bird-species-', 'birds_') + '_v' + version;
    }
  }
  const metadata = {
    name: next.modelName, model_version: 5, file: next.file, input: { size: 256, layout: 'NHWC' },
    output: { kind: 'logits' }, labels: [['a', 'b', 'c']],
  };
  const entry = { name: next.modelName, version: 5, file: next.file, bytes: 3, input_px: 256,
    sha256: hash('new'), metadata_sha256: hash(JSON.stringify(metadata)) };
  const state = { previous, next, entry, metadata, prepared: 0, urls: [], body: 'new', busy: false };
  const loader = createSpeciesLoader(async () => previous, loaded => {
    state.active?.release();
    state.active = loaded;
  });
  await loader.load('auto');
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    state.urls.push([url, init.cache, init.mode]);
    if (url.endsWith('.versions.json')) return Response.json({ current: 5, versions: [entry] });
    if (url.endsWith('.json')) return Response.json(metadata);
    return new Response(state.body, { status: state.status || 200 });
  });
  const updates = createModelUpdates({
    current: () => state.active, busy: () => state.busy, replace: loader.replace,
    prepare: async (description, bytes, selected, row) => {
      assert.deepEqual(selected, region);
      assert.deepEqual(row, entry);
      state.prepared++;
      state.downloaded = new TextDecoder().decode(bytes);
      await state.preparing?.();
      return next;
    },
  });
  return Object.assign(state, { loader, ...updates });
}

test('one same-origin check, verified weights and the same replacement for repeat loads', async t => {
  const f = await fixture(t);
  const checking = f.check();
  assert.equal(checking, f.check());
  await checking;
  assert.equal(f.prepared, 1);
  assert.equal(f.downloaded, 'new');
  assert.equal(f.active, f.next);
  assert.equal(f.previous.released, 1);
  assert.equal(await f.loader.load('auto'), f.next);
  await f.check();
  assert.deepEqual(f.urls, ['birds_ar.json', 'birds_ar.versions.json', f.next.file, 'birds_ar.json']
    .map(file => ['models/' + file, 'no-cache', 'same-origin']));
});

test('an Irish feeder checks only the UK package and discards a candidate after a country change', async t => {
  const f = await fixture(t, 'IE');
  f.preparing = () => { f.busy = true; };
  await f.check();
  assert.equal(f.prepared, 1);
  assert.equal(f.active, f.previous);
  assert.deepEqual(f.urls, ['bird-species-uk.json', 'bird-species-uk.versions.json', 'bird-species-uk-v5.onnx']
    .map(file => ['models/' + file, 'no-cache', 'same-origin']));
  f.loader.reset();
  f.busy = false;
  await f.check();
  assert.equal(f.next.released, 1);
  assert.equal(f.active, null);
});

test('a recording starting during preparation, queued looks and whole visits all delay the swap', async t => {
  const f = await fixture(t);
  f.preparing = () => { f.busy = true; };
  await f.check();
  assert.equal(f.active, f.previous);
  const endVisit = holdSpeciesModel(), endLook = holdSpeciesModel();
  f.busy = false;
  endLook();
  await f.check();
  assert.equal(f.previous.released, 0);
  endVisit();
  await f.check();
  assert.equal(f.active, f.next);
  assert.equal(f.prepared, 1);
});

test('reset during warmup discards only the staged worker and respects the new choice', async t => {
  const f = await fixture(t);
  f.preparing = () => f.loader.reset();
  await f.check();
  assert.equal(f.active, null);
  assert.equal(f.previous.released, 1);
  assert.equal(f.next.released, 1);
  await f.check();
  assert.equal(f.urls.length, 3);
});

test('offline, truncation, corrupt bytes, mismatched descriptions and failed warmups keep the active worker', async t => {
  const f = await fixture(t);
  f.status = 503;
  await f.check();
  f.status = 200;
  for (const body of ['ne', 'old']) {
    f.body = body;
    await f.check();
  }
  f.body = 'new';
  f.metadata.prior = 0.5;
  await f.check();
  delete f.metadata.prior;
  assert.equal(f.prepared, 0);
  f.preparing = () => { throw new Error('warm-up'); };
  await f.check();
  assert.equal(f.previous.released, 0);
  assert.equal(f.active, f.previous);
  f.preparing = null;
  await f.check();
  assert.equal(f.active, f.next);
});

test('the interval and returning to a visible page revalidate even when only the name changed', async t => {
  const f = await fixture(t);
  const original = globalThis.document;
  t.after(() => { globalThis.document = original; });
  let visibility, periodic, period;
  globalThis.document = { visibilityState: 'hidden', addEventListener(type, fn) {
    assert.equal(type, 'visibilitychange');
    visibility = fn;
  } };
  t.mock.method(globalThis, 'setInterval', (fn, ms) => { periodic = fn; period = ms; });
  f.previous.file = f.next.file;
  f.start();
  assert.equal(period, 1800000);
  visibility();
  assert.equal(f.urls.length, 0);
  document.visibilityState = 'visible';
  visibility();
  await f.check();
  assert.equal(f.active, f.next);
  await periodic();
  assert.equal(f.urls.length, 4);
});
