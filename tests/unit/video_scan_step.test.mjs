// A video scan cancels promptly even while an inference promise is still pending.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';

const { scanStep } = await import('../../app/js/video-scan/scan-step.js');

test('an already aborted scan never starts the pending operation', () => {
  const controller = new AbortController();
  controller.abort();
  let called = false;
  assert.throws(() => scanStep(() => { called = true; }, controller.signal), { name: 'AbortError' });
  assert.equal(called, false);
});

test('abort rejects before inference finishes and handles a later inference failure', async () => {
  const controller = new AbortController();
  let started, fail;
  const active = new Promise(resolve => { started = resolve; });
  const result = scanStep(() => {
    started();
    return new Promise((resolve, reject) => { fail = reject; });
  }, controller.signal);
  await active;
  controller.abort();
  await assert.rejects(result, { name: 'AbortError' });
  fail(new Error('Inference finished after cancellation'));
});

test('successful results and operation errors pass through with or without a signal', async () => {
  for (const signal of [undefined, new AbortController().signal]) {
    assert.equal(await scanStep(() => Promise.resolve(42), signal), 42);
    await assert.rejects(scanStep(() => { throw new Error('Inference failed'); }, signal), /Inference failed/);
  }
});
