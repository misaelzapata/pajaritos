// A visit can adopt preroll only after full-frame looks cover motion outside the feeder zone.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

installBrowserFixture();
const guard = await import('../../app/js/privacy/people-guard.js');
const recorder = await import('../../app/js/recording/recorder.js');
const camera = await import('../../app/js/camera/camera.js');
const clip = () => ({ state: 'recording', stream: camera.cameraStream, clip: { started: 10000, rotationDegrees: 0 } });

beforeEach(() => {
  guard.trimNobodySeenTimes([]);
  guard.trimOutsideMotionTimes([]);
});

test('preroll with no outside motion is verified', () => {
  assert.equal(recorder.isPrerollVerified(clip(), 2000), true);
});

test('motion before the preroll started does not require a later look', () => {
  guard.noteMotionOutsideZone(9999);
  assert.equal(recorder.isPrerollVerified(clip(), 2000), true);
});

test('outside motion during preroll requires a clean full-frame look after it', () => {
  guard.noteMotionOutsideZone(11000);
  guard.noteNobodySeenAt(10999);
  assert.equal(recorder.isPrerollVerified(clip(), 2000), false);
  guard.noteNobodySeenAt(11000);
  assert.equal(recorder.isPrerollVerified(clip(), 2000), true);
});

test('a clean look at the coverage deadline verifies motion but a later look cannot', () => {
  guard.noteMotionOutsideZone(11000);
  guard.noteNobodySeenAt(13001);
  assert.equal(recorder.isPrerollVerified(clip(), 2000), false);
  guard.noteNobodySeenAt(13000);
  assert.equal(recorder.isPrerollVerified(clip(), 2000), true);
});

test('every separate outside motion must be covered', () => {
  guard.noteMotionOutsideZone(11000);
  guard.noteMotionOutsideZone(15000);
  guard.noteNobodySeenAt(12000);
  assert.equal(recorder.isPrerollVerified(clip(), 2000), false);
  guard.noteNobodySeenAt(16000);
  assert.equal(recorder.isPrerollVerified(clip(), 2000), true);
});

test('a stopped recorder, another stream, a different rotation and a blocker cannot be adopted', () => {
  assert.equal(recorder.isPrerollUsable(clip()), true);
  for (const changed of [
    { ...clip(), state: 'inactive' },
    { ...clip(), stream: {} },
    { ...clip(), clip: { ...clip().clip, rotationDegrees: 90 } },
    { ...clip(), clip: { ...clip().clip, hasBlocker: true } },
  ]) assert.equal(recorder.isPrerollUsable(changed), false);
});
