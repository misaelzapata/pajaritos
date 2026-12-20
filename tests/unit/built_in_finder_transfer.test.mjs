// An ImageBitmap belongs to the page until transfer to the basic finder succeeds.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../../app/js/finder/built-in-finder.js', import.meta.url), 'utf8');
async function fixture() {
  const sent = [];
  const frame = { width: 480, height: 480 };
  const scope = vm.createContext({
    document: { createElement: () => ({ getContext: () => ({}) }) },
    Worker: class {
      postMessage({ type, id, bmp }) {
        if (bmp?.fail) throw new Error('transfer failed');
        sent.push(type);
        queueMicrotask(() => this.onmessage({ data: { id, ok: true, ps: [], ms: 1 } }));
      }
      terminate() {}
    },
    IS_IOS: false, setTimeout, clearTimeout, lookCanvas: frame, createImageBitmap: async () => ({}),
    DISPATCH_DELAY_MS: 0, localizedError: key => new Error(key), noteDuration() {}, withTimeout: operation => operation,
    resizeLookCanvasHeight() {}, resizeLookCanvasWidth() {},
  });
  vm.runInContext(source.replace(/^import [^;]+;/gm, '').replace(/^export /gm, ''), scope);
  const finder = await scope.createBuiltInFinderInWorker({});
  sent.length = 0;
  return { finder, scope, frame, sent };
}

test('a rejected transfer closes its bitmap and leaves subsequent looks usable', async () => {
  const { finder, scope, frame, sent } = await fixture();
  let closed = 0;
  scope.createImageBitmap = async () => ({ fail: true, close() { closed++; } });
  await assert.rejects(finder.detect(frame), /transfer failed/);
  assert.equal(closed, 1);
  scope.createImageBitmap = async () => ({ close() { closed++; } });
  await finder.detect(frame);
  assert.equal(closed, 1);
  assert.deepEqual(sent, ['detect']);
  finder.release();
});

test('a capture that finishes after release never transfers to the terminated worker', async () => {
  const { finder, scope, frame, sent } = await fixture();
  let closed = 0;
  scope.createImageBitmap = async () => ({ close() { closed++; } });
  const result = finder.detect(frame);
  finder.release();
  await assert.rejects(result, /finderChanged/);
  assert.equal(closed, 1);
  assert.deepEqual(sent, []);
});
