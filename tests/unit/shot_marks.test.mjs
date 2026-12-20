// app/js/multivista/shot-marks.js: a picture sent to Multivista shows the look region as a thin white frame and every
// box the finder saw as the bird marker (rounded corners and a label pill), never as a plain square, sized for the
// picture's width.
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';

const { drawShotMarks, markerScaleFor } = await import('../../app/js/multivista/shot-marks.js');

// A canvas context that writes down what is drawn, with text 7 px a letter, and the stroke colour at each stroke.
function recordingContext() {
  const calls = [];
  const context = { calls, font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, textAlign: '', textBaseline: '' };
  for (const name of ['save', 'restore', 'beginPath', 'moveTo', 'lineTo', 'arcTo', 'arc', 'closePath', 'fill',
    'setLineDash', 'fillText', 'strokeRect'])
    context[name] = (...args) => calls.push([name, ...args]);
  context.stroke = () => calls.push(['stroke', context.strokeStyle, context.lineWidth]);
  context.measureText = (text) => ({ width: text.length * 7 });
  return context;
}
const named = (context, name) => context.calls.filter((call) => call[0] === name);
const BIRD_GREEN = '#46c07a', UNSURE_AMBER = '#ffbe2e', BLOCKER_BLUE = '#3b8fd9';

test('the look region stays a thin white frame with its word', () => {
  const context = recordingContext();
  drawShotMarks(context, [[{ x: 100, y: 50, w: 400, h: 300 }, 'region', 'mirando']], 0.5, 960, 540);
  assert.deepEqual(named(context, 'strokeRect'), [['strokeRect', 50, 25, 200, 150]]);
  assert.deepEqual(named(context, 'fillText'), [['fillText', 'mirando', 54, 43]]);
  assert.equal(named(context, 'save').length, named(context, 'restore').length);
});

test('a bird is the marker, not a square: rounded corners in green and a pill with its score', () => {
  const context = recordingContext();
  drawShotMarks(context, [[{ x: 800, y: 400, w: 200, h: 160 }, 'bird', '87 %']], 0.5, 960, 540);
  assert.equal(named(context, 'strokeRect').length, 0, 'no plain square');
  assert.ok(named(context, 'arcTo').length >= 8, 'four rounded corners');
  assert.ok(named(context, 'stroke').some(([, ink]) => ink === BIRD_GREEN), 'its colour is the bird green');
  assert.deepEqual(named(context, 'fillText').map((call) => call[1]), ['87 %']);
});

test('a bird it is not sure of is amber and dashed; a person stopping the recording is blue', () => {
  const unsure = recordingContext();
  drawShotMarks(unsure, [[{ x: 10, y: 10, w: 60, h: 60 }, 'unsure', '41 %']], 1, 960, 540);
  assert.ok(named(unsure, 'stroke').some(([, ink]) => ink === UNSURE_AMBER));
  assert.ok(named(unsure, 'setLineDash').length >= 2, 'dashed, and the dash put back');
  const blocker = recordingContext();
  drawShotMarks(blocker, [[{ x: 10, y: 10, w: 60, h: 60 }, 'blocker', 'persona 80 %']], 1, 960, 540);
  assert.ok(named(blocker, 'stroke').some(([, ink]) => ink === BLOCKER_BLUE));
  assert.equal(named(blocker, 'strokeRect').length, 0);
});

test('the marker grows with the picture: a 960 px picture gets it a quarter larger, a small one never smaller', () => {
  assert.equal(markerScaleFor(960), 1.25);
  assert.equal(markerScaleFor(480), 1);
  const context = recordingContext();
  drawShotMarks(context, [[{ x: 400, y: 200, w: 200, h: 160 }, 'bird', '90 %']], 1, 960, 540);
  assert.equal(context.font, '800 16.25px ui-rounded, system-ui, sans-serif');
});

test('several marks draw in order and leave the context as they found it', () => {
  const context = recordingContext();
  context.lineWidth = 3;
  drawShotMarks(
    context,
    [
      [{ x: 0, y: 0, w: 960, h: 540 }, 'region', 'mirando'],
      [{ x: 300, y: 200, w: 80, h: 60 }, 'bird', '92 %'],
      [{ x: 600, y: 100, w: 120, h: 300 }, 'blocker', 'persona'],
    ],
    1,
    960,
    540,
  );
  assert.deepEqual(named(context, 'fillText').map((call) => call[1]), ['mirando', '92 %', 'persona']);
  assert.equal(named(context, 'save').length, 3);
  assert.equal(named(context, 'restore').length, 3);
});
