// The species worker is prepared again after a failure: a few times with growing waits, and when the page is shown.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';

const { FRONT_RETRY_MIN_GAP_MS, WORKER_RETRY_DELAYS_MS, createWorkerRetry } = await import(
  '../../app/js/species/worker-retry.js'
);

// A clock and timers the test moves by hand, and a prepare() that answers as the test says.
function harness(outcomes) {
  let nowAt = 0,
    nextTimerId = 1;
  const timers = new Map(),
    ready = [],
    terminated = [],
    attempts = [];
  const retry = createWorkerRetry({
    prepare: () => {
      attempts.push(nowAt);
      const worker = { terminate: () => terminated.push(worker) };
      return outcomes.shift() ? Promise.resolve(worker) : Promise.reject(new Error('Failed to fetch'));
    },
    onReady: (worker) => ready.push(worker),
    now: () => nowAt,
    setTimer: (callback, delayMs) => {
      timers.set(nextTimerId, { callback, at: nowAt + delayMs });
      return nextTimerId++;
    },
    clearTimer: (timerId) => timers.delete(timerId),
  });
  async function advance(milliseconds) {
    nowAt += milliseconds;
    for (const [timerId, timer] of [...timers])
      if (timer.at <= nowAt) {
        timers.delete(timerId);
        timer.callback();
      }
    await new Promise((resolve) => setImmediate(resolve));
  }
  return { retry, advance, attempts, ready, terminated, timers };
}

test('a failed start is tried again after growing waits, a few times per session', async () => {
  const { retry, advance, attempts, ready } = harness(Array(10).fill(false));
  retry.failed();
  for (const delayMs of WORKER_RETRY_DELAYS_MS) await advance(delayMs);
  await advance(60 * 60e3);
  let expectedAt = 0;
  assert.deepEqual(
    attempts,
    WORKER_RETRY_DELAYS_MS.map((delayMs) => (expectedAt += delayMs)),
  );
  assert.equal(ready.length, 0);
});

test('the worker that starts is handed over and no more attempts follow', async () => {
  const { retry, advance, attempts, ready, timers } = harness([false, true]);
  retry.failed();
  await advance(WORKER_RETRY_DELAYS_MS[0]);
  await advance(WORKER_RETRY_DELAYS_MS[1]);
  assert.equal(attempts.length, 2);
  assert.equal(ready.length, 1);
  assert.equal(timers.size, 0);
  retry.pageShown();
  assert.equal(attempts.length, 2);
});

test('the page coming back to the front tries at once, at most once per 30 seconds after the last try', async () => {
  const { retry, advance, attempts, ready } = harness([false, false, true]);
  retry.failed();
  await advance(1000);
  retry.pageShown();
  await advance(0);
  retry.pageShown();
  assert.deepEqual(attempts, [1000]);
  // the waiting timed try was not spent: it comes its full wait after the try on the front
  await advance(WORKER_RETRY_DELAYS_MS[0]);
  assert.deepEqual(attempts, [1000, 1000 + WORKER_RETRY_DELAYS_MS[0]]);
  await advance(FRONT_RETRY_MIN_GAP_MS - 1);
  retry.pageShown();
  assert.equal(attempts.length, 2);
  await advance(1);
  retry.pageShown();
  await advance(0);
  assert.equal(attempts.length, 3);
  assert.equal(ready.length, 1);
});

test('nothing is tried while the worker works', async () => {
  const { retry, advance, attempts } = harness([true]);
  retry.pageShown();
  await advance(60 * 60e3);
  assert.equal(attempts.length, 0);
});

test('a released model stops trying and lets a worker that starts late go', async () => {
  const { retry, advance, attempts } = harness([true]);
  retry.failed();
  retry.stop();
  await advance(60 * 60e3);
  assert.equal(attempts.length, 0);

  let startWorker;
  const worker = { terminated: false, terminate: () => (worker.terminated = true) },
    ready = [];
  const released = createWorkerRetry({
    prepare: () => new Promise((resolve) => (startWorker = resolve)),
    onReady: (readyWorker) => ready.push(readyWorker),
    setTimer: (callback) => (callback(), 1),
    clearTimer: () => {},
  });
  released.failed();
  released.stop();
  startWorker(worker);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(worker.terminated, true);
  assert.equal(ready.length, 0);
});
