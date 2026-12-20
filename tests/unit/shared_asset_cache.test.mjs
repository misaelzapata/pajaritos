import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../../app/sw.js', import.meta.url), 'utf8');
const path = 'models/birds_ar_v3.onnx';
const model = 'expected model';
const hash = createHash('sha256').update(model).digest('hex');

function serviceWorker(httpCopy, networkCopy) {
  const fetches = [];
  const files = new Map();
  const cache = {
    match: async (name) => files.get(name),
    put: async (name, response) => files.set(name, await response.text()),
  };
  const context = vm.createContext({
    URL,
    Response,
    crypto: webcrypto,
    Uint8Array,
    caches: { keys: async () => [] },
    self: { registration: { scope: 'https://example.test/' }, addEventListener() {} },
    location: new URL('https://example.test/sw.js'),
    async fetch(name, { cache: mode }) {
      assert.equal(name, path);
      fetches.push(mode);
      return new Response(mode === 'force-cache' ? httpCopy : networkCopy);
    },
  });
  vm.runInContext(source, context);
  return { fetches, files, save: () => context.saveShared(cache, path, hash) };
}

test('a verified model already fetched by the page is reused during installation', async () => {
  const { fetches, files, save } = serviceWorker(model, 'unused');
  await save();
  await save();
  assert.deepEqual(fetches, ['force-cache']);
  assert.equal(files.get(path), model);
});

test('a stale HTTP copy is bypassed and only the verified network model is saved', async () => {
  const { fetches, files, save } = serviceWorker('stale', model);
  await save();
  assert.deepEqual(fetches, ['force-cache', 'no-store']);
  assert.equal(files.get(path), model);
});

test('an incorrect network model fails installation and leaves the shared cache empty', async () => {
  const { fetches, files, save } = serviceWorker('stale', 'wrong');
  await assert.rejects(save(), /not the bytes this version lists/);
  assert.deepEqual(fetches, ['force-cache', 'no-store']);
  assert.equal(files.has(path), false);
});
