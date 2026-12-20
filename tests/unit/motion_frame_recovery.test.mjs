// Motion capture cannot keep the watching loop busy after a suspended GPU capture or worker readback.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

installBrowserFixture();
const reader = await import('../../app/js/motion/frame-reader.js');

const settle = async () => {
  for (let index = 0; index < 12; index++) await Promise.resolve();
};
let workers;
class MotionWorker {
  constructor() { workers.push(this); }
  postMessage(message) {
    this.messages ??= [];
    this.messages.push(message);
    if (this.silent) return;
    queueMicrotask(() => this.onmessage({ data: {
      n: message.n, px: new Uint8ClampedArray(64 * 48 * 4).buffer, ms: 1,
    } }));
  }
  terminate() { this.terminated = true; }
}

beforeEach(() => {
  workers = [];
  globalThis.Worker = MotionWorker;
  globalThis.OffscreenCanvas = class {};
  globalThis.createImageBitmap = async () => ({ close() {} });
  reader.initMotionFrameReaderState();
});

test('a capture that never answers releases the busy flag and the next read succeeds', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let finishCapture;
  globalThis.createImageBitmap = () => new Promise((resolve) => { finishCapture = resolve; });
  let settled = false;
  const pending = reader.readMotionFrame().then((value) => { settled = true; return value; });
  await settle();
  assert.equal(reader.motionFrameReader.busy, true);
  t.mock.timers.tick(5000);
  await settle();
  assert.equal(settled, true, 'an unanswered GPU capture must have a deadline');
  assert.equal(await pending, false);
  assert.equal(reader.motionFrameReader.busy, false);
  let closes = 0;
  finishCapture({ close() { closes++; } });
  await settle();
  assert.equal(closes, 1, 'the obsolete bitmap must be released when capture finally answers');
  assert.equal(workers[0].messages?.length ?? 0, 0, 'an obsolete frame must never reach the worker');
  globalThis.createImageBitmap = async () => ({ close() {} });
  assert.ok(await reader.readMotionFrame() instanceof Uint8ClampedArray);
  assert.equal(reader.motionFrameReader.busy, false);
  assert.equal(reader.motionFrameReader.failureCount, 0);
});

test('capture and worker response share one deadline rather than extending each other', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  reader.motionFrameReader.ready = true;
  let finishCapture;
  globalThis.createImageBitmap = () => new Promise((resolve) => { finishCapture = resolve; });
  const pending = reader.readMotionFrame();
  await settle();
  workers[0].silent = true;
  t.mock.timers.tick(750);
  finishCapture({ close() {} });
  await settle();
  assert.ok(reader.motionFrameReader.pendingRequest);
  t.mock.timers.tick(250);
  await settle();
  assert.equal(await pending, false);
  assert.equal(reader.motionFrameReader.pendingRequest, null);
  assert.equal(reader.motionFrameReader.busy, false);
});

test('a rejected bitmap transfer releases the frame and pending request before retry', async t => {
  let closed = 0;
  globalThis.createImageBitmap = async () => ({ close() { closed++; } });
  const transfer = t.mock.method(MotionWorker.prototype, 'postMessage', () => {
    throw new DOMException('transfer failed', 'DataCloneError');
  });
  assert.equal(await reader.readMotionFrame(), null);
  assert.equal(closed, 1);
  assert.equal(reader.motionFrameReader.pendingRequest, null);
  assert.equal(reader.motionFrameReader.busy, false);
  transfer.mock.restore();
  assert.ok(await reader.readMotionFrame() instanceof Uint8ClampedArray);
  assert.equal(closed, 1, 'successful transfer passes ownership to the worker');
});

test('repeated lost captures fall back to page reads without holding the loop', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.createImageBitmap = () => new Promise(() => {});
  for (let attempt = 1; attempt <= 3; attempt++) {
    const pending = reader.readMotionFrame();
    await settle();
    t.mock.timers.tick(5000);
    await settle();
    assert.equal(await pending, attempt < 3 ? false : null);
    assert.equal(reader.motionFrameReader.busy, false);
  }
  assert.equal(reader.motionFrameReader.enabled, false);
  assert.equal(reader.motionFrameReader.w, null);
  assert.equal(workers[0].terminated, true);
});
