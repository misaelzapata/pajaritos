import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../../app/coco-ssd-worker.js', import.meta.url), 'utf8');

function workerWithBackend(backendReady) {
  const replies = [];
  const events = [];
  const self = {
    location: { href: 'https://example.test/coco-ssd-worker.js' },
    postMessage(response) { replies.push(response); },
  };
  const environment = {
    self,
    URL,
    importScripts() {},
    createImageBitmap: async () => ({ close() {} }),
    ImageData: class {},
    performance,
    cocoSsd: {
      async load() {
        events.push('model');
        return { detect: async () => [] };
      },
    },
    tf: {
      env: () => ({ set() {}, getNumber: () => 2, getBool: () => false }),
      async setBackend() {
        events.push('backend');
        return backendReady;
      },
      getBackend: () => 'webgl',
      ready: async () => {},
      backend: () => ({ gpgpu: { gl: { isContextLost: () => false } } }),
      io: { http() {} },
    },
  };
  const context = vm.createContext(environment);
  vm.runInContext(source, context);
  return {
    events,
    async send(message) {
      self.onmessage({ data: message });
      // Wait for the worker's serial request queue to settle.
      await vm.runInContext('requestQueue', context);
      return replies.at(-1);
    },
  };
}

test('a worker without WebGL fails the setup request before any model transfer', async () => {
  const worker = workerWithBackend(false);
  const answer = await worker.send({ id: 1, type: 'prepare' });
  assert.equal(answer.id, 1);
  assert.equal(answer.ok, false);
  assert.equal(answer.error, 'no WebGL in the worker');
  assert.deepEqual(worker.events, ['backend']);
});

test('the worker checks the backend once, then loads and warms the model', async () => {
  const worker = workerWithBackend(true);
  const setup = await worker.send({ id: 1, type: 'prepare' });
  assert.equal(setup.ok, true);
  assert.deepEqual(worker.events, ['backend']);
  const loaded = await worker.send({ id: 2, type: 'load', files: {} });
  assert.equal(loaded.id, 2);
  assert.equal(loaded.ok, true);
  assert.equal(loaded.backend, 'webgl');
  assert.deepEqual(worker.events, ['backend', 'model']);
});

test('a page with the earlier worker protocol can still load the model directly', async () => {
  const worker = workerWithBackend(true);
  const loaded = await worker.send({ id: 1, type: 'load', files: {} });
  assert.equal(loaded.ok, true);
  assert.deepEqual(worker.events, ['backend', 'model']);
});
