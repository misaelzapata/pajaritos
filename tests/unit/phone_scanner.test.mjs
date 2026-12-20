// Phone scanner feedback and modal teardown. The camera, permission prompts and DOM are synthetic.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

const { document } = installBrowserFixture();
const notices = [];
let cancel;
globalThis.MutationObserver = class { observe() {} disconnect() {} };
globalThis.cancelAnimationFrame = () => {};
window.addEventListener = window.removeEventListener = () => {};
document.addEventListener = document.removeEventListener = () => {};
const create = document.createElement;
document.createElement = () => ({
  ...create(),
  setAttribute(key, value) { this[key] = value; },
  remove() { this.removed = true; },
});
const original = document.getElementById;
const get = document.getElementById = (id) => {
  const element = original(id);
  if (element.classList) return element;
  const classes = new Set();
  return Object.assign(element, {
    classList: { add:name => classes.add(name), remove:name => classes.delete(name), contains:name => classes.has(name) },
    setAttribute(key, value) { this[key] = value; },
    querySelector: () => ({ pause() {} }),
    style: { removeProperty() {} },
    focus() { document.activeElement = this; },
    addEventListener(name, callback) {
      if (id === 'qr-scanner-cancel' && name === 'click') cancel = callback;
    },
    removeEventListener() {},
    closest() { return this.inert ? this : null; },
    isConnected: true, getClientRects: () => [{}],
    after(notice) { notices.push({ opener:id, notice }); },
    inert: false, contains(child) { return child === this; },
  });
};
const scanner = get('qr-scanner');
const opener = get('scan-computer-code');
const untouched = get('unrelated');
untouched.inert = true;
document.body = { children:[opener, get('more-scan'), get('joining-scan'), scanner, untouched] };
const { openJoinScanner } = await import('../../app/js/multivista/scan-entry.js');
const { dialogStack, inertBefore } = await import('../../app/js/ui/dialogs.js');
const { t } = await import('../../app/js/i18n/i18n.js');
const camera = await import('../../app/js/camera/camera.js');
const denied = 'cameraError.cameraPermissionIsBlockedAllowAccessInThisSite';
const currentNotices = () => notices.filter(item => !item.notice.removed);
const deniedRequest = async () => { throw new DOMException('Synthetic refusal', 'NotAllowedError'); };

function checkNotice(id, message) {
  const entries = currentNotices();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].opener, id);
  assert.equal(entries[0].notice.role, 'status');
  assert.equal(entries[0].notice.textContent, t(message));
}

function checkReleased(button) {
  assert.equal(scanner.classList.contains('is-on'), false);
  assert.equal(dialogStack.length, 0);
  assert.equal(inertBefore.size, 0);
  assert.equal(untouched.inert, true);
  assert.equal(opener.inert, false);
  assert.equal(document.activeElement, button);
}

beforeEach(() => {
  notices.length = 0;
  opener.focus();
  get('status').textContent = '';
  navigator.mediaDevices.getUserMedia = deniedRequest;
});

test('permission errors appear beside the requesting control, previous feedback is removed on retry', async () => {
  for (const id of ['scan-computer-code', 'more-scan', 'joining-scan']) {
    const button = get(id);
    button.focus();
    await openJoinScanner(button);
    checkNotice(id, denied);
    checkReleased(button);
    assert.equal(get('status').textContent, '');
  }
  await openJoinScanner();
  assert.equal(currentNotices().length, 0);
  assert.equal(get('status').textContent, t(denied));
});

test('a scan that times out reports the reason without leaving an inert document', async () => {
  const originalTimer = globalThis.setTimeout;
  let timeout;
  globalThis.setTimeout = (fn, delay, ...args) => {
    if (delay !== 120000) return originalTimer(fn, delay, ...args);
    timeout = fn;
    return null;
  };
  try {
    navigator.mediaDevices.getUserMedia = () => {
      queueMicrotask(() => timeout());
      return new Promise(() => {});
    };
    await openJoinScanner(opener);
    checkReleased(opener);
    checkNotice(opener.id, 'scan.noCodeFound');
  } finally {
    globalThis.setTimeout = originalTimer;
  }
});

test('cancellation releases the page and a late grant closes the QR track without starting playback', async () => {
  let grant;
  let stopped = 0;
  navigator.mediaDevices.getUserMedia = () => {
    queueMicrotask(() => cancel());
    return new Promise(resolve => { grant = resolve; });
  };
  await openJoinScanner(opener);
  checkReleased(opener);
  assert.equal(currentNotices().length, 0);
  grant({ getTracks:() => [{ stop() { stopped++; } }] });
  await new Promise(setImmediate);
  assert.equal(stopped, 1);
});

test('cancel frees controls before a pending watch-camera restore fails, then another scan works', async () => {
  globalThis.Option = class { constructor(_, value) { this.value = value; } };
  Object.assign(get('setting-camera-id'), { options:[], add(option) { this.options.push(option); } });
  Object.assign(camera.cameraVideo, { videoWidth:0, play:async () => {} });
  const track = {
    readyState:'live', getSettings:() => ({deviceId:'synthetic'}),
    stop() { this.readyState = 'ended'; }, addEventListener() {},
  };
  const stream = { getTracks:() => [track], getVideoTracks:() => [track] };
  navigator.mediaDevices.getUserMedia = async () => stream;
  await camera.openCamera();
  let rejectRestore, started;
  const restoring = new Promise(resolve => { started = resolve; });
  const requests = [];
  navigator.mediaDevices.getUserMedia = constraints => {
    requests.push(constraints);
    if (requests.length === 1) {
      // iOS may end the first camera when the dedicated QR camera opens.
      track.readyState = 'ended';
      assert.equal(opener.inert, true);
      queueMicrotask(() => cancel());
      return new Promise(() => {});
    }
    started();
    return new Promise((_, reject) => { rejectRestore = reject; });
  };
  const scan = openJoinScanner(opener);
  try {
    await restoring;
    checkReleased(opener);
    await openJoinScanner(opener);
    checkNotice(opener.id, 'scan.restoringCamera');
    checkReleased(opener);
    assert.equal(requests.length, 2);
    assert.ok(requests.every(request => request.audio === false));
    assert.equal(requests[0].video.facingMode.ideal, 'environment');
    assert.equal(requests[1].video.facingMode, 'environment');
  } finally {
    rejectRestore(new DOMException('Synthetic camera busy', 'NotReadableError'));
    await scan;
    camera.closeCamera();
  }
  checkReleased(opener);
  checkNotice(opener.id, 'cameraError.theCameraIsBusyOrNotRespondingCloseOther');
  navigator.mediaDevices.getUserMedia = deniedRequest;
  await openJoinScanner(opener);
  checkNotice(opener.id, denied);
  checkReleased(opener);
});

test('a late scanner module after a tab change cannot open the QR camera', async () => {
  let requests = 0;
  navigator.mediaDevices.getUserMedia = async () => { requests++; return deniedRequest(); };
  const originalRects = opener.getClientRects;
  try {
    const opening = openJoinScanner(opener);
    opener.getClientRects = () => [];
    await opening;
    assert.equal(requests, 0, 'camera after switching tabs');
    assert.equal(dialogStack.length, 0);
    assert.equal(currentNotices().length, 0);
  } finally {
    opener.getClientRects = originalRects;
  }
});

test('a page hidden before the scanner module resolves does not ask to use the camera', async () => {
  let requests = 0;
  navigator.mediaDevices.getUserMedia = async () => { requests++; return deniedRequest(); };
  try {
    const opening = openJoinScanner();
    document.hidden = true;
    await opening;
    assert.equal(requests, 0, 'camera on hidden page');
    assert.equal(dialogStack.length, 0);
  } finally {
    document.hidden = false;
  }
});

for (const event of ['pointerdown', 'click', 'keydown', 'visibilitychange', 'pagehide']) {
  test('an abandoned scan remains cancelled when returning before import resolves, ' + event, async () => {
    const surface = event === 'pagehide' ? window : document;
    const target = new EventTarget();
    const add = surface.addEventListener;
    const remove = surface.removeEventListener;
    surface.addEventListener = target.addEventListener.bind(target);
    surface.removeEventListener = target.removeEventListener.bind(target);
    let requests = 0;
    navigator.mediaDevices.getUserMedia = async () => { requests++; return deniedRequest(); };
    try {
      const opening = openJoinScanner(opener);
      target.dispatchEvent(Object.assign(new Event(event), { key:'Escape' }));
      await opening;
      assert.equal(requests, 0);
      assert.equal(currentNotices().length, 0);
      assert.equal(dialogStack.length, 0);
      assert.equal(opener.inert, false);
    } finally {
      surface.addEventListener = add;
      surface.removeEventListener = remove;
    }
  });
}

test('a double tap before the scanner opens asks for the camera only once', async () => {
  let requests = 0;
  navigator.mediaDevices.getUserMedia = async () => { requests++; return deniedRequest(); };
  await Promise.all([openJoinScanner(opener), openJoinScanner(opener)]);
  assert.equal(requests, 1);
  checkReleased(opener);
  checkNotice(opener.id, denied);
});

test('a delayed scanner displays progress, times out beside the QR button and can be retried', async () => {
  const button = get('joining-scan');
  button.focus();
  let requests = 0;
  navigator.mediaDevices.getUserMedia = async () => { requests++; return deniedRequest(); };
  const timer = globalThis.setTimeout;
  const waits = new Map();
  globalThis.setTimeout = (fn, delay, ...args) => {
    if (delay !== 300 && delay !== 8000) return timer(fn, delay, ...args);
    waits.set(delay, fn);
    return null;
  };
  try {
    const opening = openJoinScanner(button);
    waits.get(300)();
    checkNotice(button.id, 'watch.gettingReady');
    waits.get(8000)();
    await opening;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requests, 0);
    checkReleased(button);
    checkNotice(button.id, 'status.couldNotOpenScreen');
  } finally {
    globalThis.setTimeout = timer;
  }
  await openJoinScanner(button);
  checkReleased(button);
  checkNotice(button.id, denied);
  assert.equal(requests, 1);
});
