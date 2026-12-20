// app/js/screens/video-controls.js: the visit player's own controls write the time as «m:ss», slow motion is a
// quarter of the speed at 50 frames a second or more and a half below, a frame step is one recorded frame, and the
// timeline's place follows the video from its start to its end.
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';

const { frameSeconds, playTimeText, slowRate, timelinePlace } = await import('../../app/js/screens/video-controls.js');

test('the time reads «m:ss», whole seconds, never negative or unknown', () => {
  assert.deepEqual([0, 9.9, 61, 754.2, -3, NaN, Infinity].map(playTimeText), ['0:00', '0:09', '1:01', '12:34', '0:00', '0:00', '0:00']);
});

test('slow motion and frame steps follow the recorded frames per second', () => {
  assert.equal(slowRate(60), 0.25);
  assert.equal(slowRate(30), 0.5);
  assert.equal(frameSeconds(30), 1 / 30);
  assert.equal(frameSeconds(60), 1 / 60);
  assert.equal(frameSeconds(undefined), 1 / 30);
});

test('the timeline goes from 0 at the start to its last step at the end, 0 while the length is unknown', () => {
  assert.equal(timelinePlace(0, 20), 0);
  assert.equal(timelinePlace(10, 20), 1000);
  assert.equal(timelinePlace(20, 20), 2000);
  assert.equal(timelinePlace(25, 20), 2000);
  assert.equal(timelinePlace(5, NaN), 0);
  assert.equal(timelinePlace(5, Infinity), 0);
});
