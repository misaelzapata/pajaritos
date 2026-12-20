// Screen locks can be lost, refused and granted asynchronously while a watch starts or stops.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../../app/js/watch/screen-lock.js', import.meta.url), 'utf8');
const NOTICE = 'status.theScreenWillTurnOffByItselfPlugIn';

function fixture({ refuse = false } = {}) {
  const timers = [], locks = [], listeners = [];
  const status = { id: 'status.watchingWaitingForBirds' };
  const scope = vm.createContext({
    document: {
      visibilityState: 'visible',
      addEventListener(type, handler, options) { listeners.push({ type, handler, options }); },
    },
    watching: true, battery: null, batteryTag: () => '', log: () => {},
    $: () => status, textIdOf: element => element.id, showStatus: id => { status.id = id; },
    setTimeout: task => timers.push(task),
    navigator: { wakeLock: { async request() {
      if (scope.refuse) throw Object.assign(new Error('refused'), { name: 'NotAllowedError' });
      const lock = {
        released: false,
        addEventListener(event, handler) { this.onRelease = handler; },
        async release() { this.released = true; this.onRelease?.(); },
      };
      locks.push(lock);
      return lock;
    } } },
    refuse,
  });
  vm.runInContext(source.replace(/^import [^;]+;/gm, '').replace(/^export /gm, ''), scope);
  return { scope, timers, locks, listeners, status };
}

test('simultaneous visibility events share one screen lock request', async () => {
  const { scope, locks } = fixture();
  await Promise.all([scope.requestWakeLock(), scope.requestWakeLock()]);
  assert.equal(locks.length, 1);
});

test('a screen lock granted after the watch stops is immediately released', async () => {
  const { scope, locks } = fixture();
  const request = scope.requestWakeLock();
  scope.watching = false;
  await request;
  assert.equal(locks[0].released, true);
});

test('a queued screen lock retry observes a stopped watch', async () => {
  const { scope, locks, timers } = fixture();
  await scope.requestWakeLock();
  await locks[0].release();
  assert.equal(timers.length, 1);
  scope.watching = false;
  await timers[0]();
  assert.equal(locks.length, 1);
});

test('a refusal shows the notice in the status line and retries on the next tap only once', async () => {
  const { scope, listeners, status, locks } = fixture({ refuse: true });
  await scope.requestWakeLock();
  await scope.requestWakeLock();
  assert.equal(status.id, NOTICE);
  assert.equal(listeners.length, 1);
  assert.equal(listeners[0].type, 'pointerdown');
  assert.equal(listeners[0].options.once, true);
  scope.refuse = false;
  listeners[0].handler();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(locks.length, 1);
  assert.equal(status.id, 'status.watchingWaitingForBirds');
});

test('a refusal during the start countdown waits for the countdown to end', async () => {
  const { scope, status } = fixture({ refuse: true });
  status.id = 'status.startsInS';
  await scope.requestWakeLock();
  assert.equal(status.id, 'status.startsInS');
  status.id = 'status.watchingWaitingForBirds';
  scope.showScreenLockRefusal();
  assert.equal(status.id, NOTICE);
});

test('the countdown end shows nothing once the lock was granted', async () => {
  const { scope, status } = fixture();
  await scope.requestWakeLock();
  scope.showScreenLockRefusal();
  assert.equal(status.id, 'status.watchingWaitingForBirds');
});
