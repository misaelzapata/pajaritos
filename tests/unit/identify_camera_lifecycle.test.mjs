import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

// Isolate the Photo controller from real hardware. Watch owns the shared camera and must keep it.
const code = readFileSync(new URL('../../app/js/screens/identify-camera.js', import.meta.url), 'utf8')
  .replace(/^import [^;]+;$/gm, '').replaceAll('export function', 'function');
function camera() {
  let stopped = 0;
  const track = { stop() { stopped++; }, addEventListener(type, callback) { this[type] = callback; } };
  return { getTracks: () => [track], getVideoTracks: () => [track], stopped: () => stopped };
}
function fixture() {
  const elements = new Map(), events = {}, errors = [], requests = [];
  const get = id => {
    if (!elements.has(id)) elements.set(id, { hidden: true, play: async () => {}, click() { this.clicked = true; } });
    return elements.get(id);
  };
  const listen = (type, handler) => { events[type] = handler; };
  const scope = {
    $: get, IS_MOBILE: false, window: { addEventListener: listen }, document: { addEventListener: listen },
    updateIfIdle() {}, renderCameraOptions() {}, cameraErrorMessage: String,
    cameraStream: null, isCameraRunning: () => !!scope.cameraStream,
    requestCameraStream: () => new Promise((resolve, reject) => requests.push({ resolve, reject })),
    failed: message => errors.push(message),
  };
  vm.runInNewContext(code + '\ninitIdentifyCamera(() => {}, failed);', scope);
  return { scope, errors, events, requests, get, open: () => get('identify-shoot').onclick() };
}

test('a stale camera grant after leaving Photo is released without changing a second request', async () => {
  const { scope, get, requests, open, errors } = fixture();
  const first = open();
  await open();
  assert.equal(requests.length, 1, 'repeated tap is ignored');
  scope.closeIdentifyCamera();
  const second = open();
  const stale = camera(), current = camera();
  requests[0].resolve(stale);
  await first;
  assert.equal(stale.stopped(), 1);
  assert.equal(get('identify-camera').hidden, true);
  assert.equal(get('identify-shoot').disabled, true);
  requests[1].resolve(current);
  await second;
  assert.equal(get('identify-preview').srcObject, current);
  assert.equal(get('identify-shutter').disabled, false);
  get('identify-choose').onclick();
  assert.equal(current.stopped(), 1);
  assert.equal(get('identify-file').clicked, true);
  assert.deepEqual(errors, []);
});

test('cancel, tab changes and pagehide release only a preview owned by Photo', async () => {
  const { scope, events, get, open, requests } = fixture();
  scope.cameraStream = camera();
  await open();
  assert.equal(requests.length, 0);
  assert.equal(get('identify-preview').srcObject, scope.cameraStream);
  events.pagehide();
  assert.equal(scope.cameraStream.stopped(), 0);
  assert.equal(get('identify-preview').srcObject, null);
  scope.cameraStream = null;
  const live = camera(), opened = open();
  requests[0].resolve(live);
  await opened;
  scope.document.hidden = true;
  events.visibilitychange();
  events.pagehide();
  assert.equal(live.stopped(), 1);
  assert.equal(get('identify-camera').hidden, true);
});

test('a late refusal stays silent, while an active refusal can be retried', async () => {
  const { open, events, errors, requests, get } = fixture();
  const first = open();
  events.pagehide();
  requests[0].reject(new Error('late'));
  await first;
  assert.deepEqual(errors, []);
  const second = open();
  requests[1].reject(new Error('active'));
  await second;
  assert.deepEqual(errors, ['photo.youCanAlsoUsePickPhoto']);
  assert.equal(get('identify-shoot').disabled, false);
});
