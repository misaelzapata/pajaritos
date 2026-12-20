// Camera requests remain silent, respect explicit settings and recover from a removed selected camera.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

const { document } = installBrowserFixture();
const camera = await import('../../app/js/camera/camera.js');

beforeEach(() => {
  camera.chooseCamera('');
  document.getElementById('setting-sharp-photos').checked = false;
  document.getElementById('setting-slow-motion').checked = false;
  window.isSecureContext = true;
  navigator.mediaDevices = {};
});

test('the default request uses the rear camera in Full HD and never asks for audio', async () => {
  const stream = { synthetic: true };
  const requests = [];
  navigator.mediaDevices.getUserMedia = async (constraints) => { requests.push(constraints); return stream; };
  assert.equal(await camera.requestCameraStream(), stream);
  assert.deepEqual(requests, [{ video: {
    width: { ideal: 1920 }, height: { ideal: 1080 }, facingMode: 'environment',
  }, audio: false }]);
});

test('sharp photos and slow motion request 4K and 60 fps only when selected', () => {
  document.getElementById('setting-sharp-photos').checked = true;
  document.getElementById('setting-slow-motion').checked = true;
  assert.deepEqual(camera.cameraConstraints(), {
    width: { ideal: 3840 }, height: { ideal: 2160 }, frameRate: { ideal: 60 }, facingMode: 'environment',
  });
});

test('the selected camera is requested by exact id', () => {
  camera.chooseCamera('synthetic-camera');
  const constraints = camera.cameraConstraints();
  assert.deepEqual(constraints.deviceId, { exact: 'synthetic-camera' });
  assert.equal('facingMode' in constraints, false);
});

test('an unplugged selected camera falls back once while preserving resolution and audio privacy', async () => {
  camera.chooseCamera('synthetic-unplugged-camera');
  document.getElementById('setting-sharp-photos').checked = true;
  const requests = [];
  const stream = { synthetic: true };
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    requests.push(constraints);
    if (requests.length === 1) throw new DOMException('Synthetic removed camera', 'NotFoundError');
    return stream;
  };
  assert.equal(await camera.requestCameraStream(), stream);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1], { audio: false, video: {
    width: { ideal: 3840 }, height: { ideal: 2160 }, facingMode: 'environment',
  } });
});

test('permission refusal does not trigger a second camera permission request', async () => {
  camera.chooseCamera('synthetic-camera');
  let requests = 0;
  navigator.mediaDevices.getUserMedia = async () => {
    requests++;
    throw new DOMException('Synthetic permission refusal', 'NotAllowedError');
  };
  await assert.rejects(camera.requestCameraStream(), { name: 'NotAllowedError' });
  assert.equal(requests, 1);
});

test('a failed default camera request is surfaced without a retry loop', async () => {
  let requests = 0;
  navigator.mediaDevices.getUserMedia = async () => {
    requests++;
    throw new DOMException('Synthetic busy camera', 'NotReadableError');
  };
  await assert.rejects(camera.requestCameraStream(), { name: 'NotReadableError' });
  assert.equal(requests, 1);
});

function pendingRequest() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test('closing during camera permission stops the late track without playing it', async () => {
  const permission = pendingRequest();
  let stopped = 0, played = 0;
  navigator.mediaDevices.getUserMedia = () => permission.promise;
  camera.cameraVideo.play = async () => { played++; throw new Error('unexpected play'); };
  const opening = camera.openCamera();
  camera.closeCamera();
  permission.resolve({ getTracks: () => [{ stop() { stopped++; } }] });
  await assert.rejects(opening, { name: 'AbortError' });
  assert.equal(stopped, 1);
  assert.equal(played, 0);
  assert.equal(camera.cameraVideo.srcObject, null);
  assert.equal(camera.cameraStream, null);
});

test('closing during playback prevents setup and leaves a newer camera request intact', async () => {
  const playing = pendingRequest(), started = pendingRequest(), next = pendingRequest();
  const track = { stop() {} };
  navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [track] });
  camera.cameraVideo.play = () => { started.resolve(); return playing.promise; };
  const opening = camera.openCamera();
  await started.promise;
  camera.closeCamera();
  navigator.mediaDevices.getUserMedia = () => next.promise;
  const reopening = camera.openCamera();
  playing.resolve();
  await assert.rejects(opening, { name: 'AbortError' });
  assert.equal(camera.cameraOpening(), true);
  next.reject(new DOMException('denied', 'NotAllowedError'));
  await assert.rejects(reopening, { name: 'NotAllowedError' });
  assert.equal(camera.cameraOpening(), false);
});

test('disconnecting after a missing camera suppresses a second permission request', async () => {
  const permission = pendingRequest();
  camera.chooseCamera('removed');
  let requests = 0;
  navigator.mediaDevices.getUserMedia = () => { requests++; return permission.promise; };
  const opening = camera.openCamera();
  camera.closeCamera();
  permission.reject(new DOMException('removed', 'NotFoundError'));
  await assert.rejects(opening);
  assert.equal(requests, 1);
});

for (const [name, message] of [
  ['NotAllowedError', 'cameraError.cameraPermissionIsBlockedAllowAccessInThisSite'],
  ['NotFoundError', 'cameraError.iCouldnTFindAnyCameraConnectOneOr'],
  ['NotReadableError', 'cameraError.theCameraIsBusyOrNotRespondingCloseOther'],
  ['UnknownError', 'cameraError.iCouldnTOpenTheCameraCheckThatIt'],
]) {
  test(`${name} produces the localized recovery message for that failure`, () => {
    assert.equal(camera.cameraErrorMessage({ name }).messageId, message);
  });
}

test('an insecure context explains how to open the app before reporting a camera failure', () => {
  window.isSecureContext = false;
  assert.equal(camera.cameraErrorMessage({ name: 'NotAllowedError' }).messageId,
    'cameraError.toUseTheCameraOpenTheAppFromAn');
});
