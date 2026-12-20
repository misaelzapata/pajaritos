// app/js/screens/bird-marker.js: the marker's corners stay short of each other, its label sits above the box, below
// it at the top edge, inside it when neither fits, and always inside the picture from side to side; a label's width
// is measured once, so the watch loop's redraws measure nothing.
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';

const { cornerArm, drawMarker, nameTag, placeLabel } = await import('../../app/js/screens/bird-marker.js');

// A canvas context that writes down what is drawn, with text 7 px a letter.
function recordingContext() {
  const calls = [];
  const record =
    (name) =>
    (...args) =>
      calls.push([name, ...args]);
  const context = { calls, font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, textAlign: '', textBaseline: '' };
  for (const name of [
    'save',
    'restore',
    'beginPath',
    'moveTo',
    'lineTo',
    'arcTo',
    'arc',
    'closePath',
    'stroke',
    'fill',
    'setLineDash',
    'fillText',
  ])
    context[name] = record(name);
  context.measureText = (text) => {
    calls.push(['measureText', text]);
    return { width: text.length * 7 };
  };
  return context;
}
const named = (context, name) => context.calls.filter((call) => call[0] === name);

test('a corner is 18 px long on a big box, a third of the short side on a small one', () => {
  assert.equal(cornerArm(200, 120, 1), 18);
  assert.equal(cornerArm(30, 40, 1), 30 * 0.34);
  assert.equal(cornerArm(200, 120, 2), 36);
});

test('the label is centred above the box when there is room', () => {
  const place = placeLabel({}, 100, 200, 80, 60, 60, 24, 8, 390, 700);
  assert.deepEqual(place, { x: 110, y: 168 });
});

test('a box that touches the top has its label below it', () => {
  const place = placeLabel({}, 100, 10, 80, 60, 60, 24, 8, 390, 700);
  assert.deepEqual(place, { x: 110, y: 78 });
});

test('a box as tall as the picture has its label inside its top edge', () => {
  const place = placeLabel({}, 100, 0, 80, 700, 60, 24, 8, 390, 700);
  assert.deepEqual(place, { x: 110, y: 8 });
});

test('at the sides the label stays inside the picture', () => {
  assert.equal(placeLabel({}, -20, 200, 40, 40, 100, 24, 8, 390, 700).x, 4);
  assert.equal(placeLabel({}, 360, 200, 40, 40, 100, 24, 8, 390, 700).x, 390 - 100 - 4);
  assert.equal(placeLabel({}, 0, 200, 40, 40, 500, 24, 8, 390, 700).x, 4);
});

test('a marker label reads as a name tag and never carries a score', () => {
  assert.equal(nameTag('Chingolo'), 'Chingolo');
  assert.equal(nameTag('persona'), 'Persona');
  assert.equal(nameTag('persona'), 'Persona');
});

test('a marker draws its corners, then its pill with the label above the box', () => {
  const context = recordingContext();
  drawMarker(context, 'bird', 100, 200, 80, 60, 'Chingolo', 390, 700);
  const [text] = named(context, 'fillText');
  const pillWidth = 'Chingolo'.length * 7 + 21 + 11;
  assert.deepEqual(text, ['fillText', 'Chingolo', 100 + (80 - pillWidth) / 2 + 21, 200 - 8 - 24 + 12 + 1]);
  assert.equal(named(context, 'save').length, 1);
  assert.equal(named(context, 'restore').length, 1);
  assert.equal(named(context, 'setLineDash').length, 0, 'only a bird it is not sure of is dashed');
});

test('a bird it is not sure of yet also gets a dashed outline, and the dash is put back', () => {
  const context = recordingContext();
  drawMarker(context, 'unsure', 100, 200, 80, 60, '', 390, 700);
  assert.deepEqual(
    named(context, 'setLineDash').map((call) => call[1]),
    [[6, 5], []],
  );
  assert.equal(named(context, 'fillText').length, 0, 'no label, no pill');
});

test('a label is measured once, however many times it is drawn', () => {
  const context = recordingContext();
  for (let draw = 0; draw < 5; draw++) drawMarker(context, 'blocker', 10, 300, 90, 120, 'Persona', 390, 700);
  assert.equal(named(context, 'measureText').length, 1);
});

test('a photo shown scaled down gets a marker sized for the screen', () => {
  const context = recordingContext();
  drawMarker(context, 'bird', 400, 600, 300, 200, '1', 1600, 1200, 2);
  assert.equal(context.font, '800 26px ui-rounded, system-ui, sans-serif');
  const [text] = named(context, 'fillText');
  assert.equal(text[3], 600 - 16 - 48 + 24 + 2);
});

test('edge birds and long names fit inside a narrow picture and dash lengths follow the display scale', () => {
  const context = recordingContext();
  drawMarker(context, 'bird', -80, 23, 30, 25, 'Outside', 204, 250);
  drawMarker(context, 'unsure', 80, 23, 0, 25, 'Empty', 204, 250);
  assert.equal(context.calls.length, 0);
  drawMarker(context, 'unsure', -8, 190, 285, 80, 'Long name on a portrait picture', 204, 250, 2);
  assert.deepEqual(named(context, 'setLineDash')[0][1], [12, 10]);
  for (const key of ['moveTo', 'lineTo', 'arcTo']) {
    for (const [, x, y] of named(context, key)) assert.ok(x >= 0 && x <= 204 && y >= 0 && y <= 250);
  }
  const [, , left, , room] = named(context, 'fillText')[0];
  assert.ok(room > 0 && left + room <= 204);
});

test('photo tags leave a crest clear, avoid neighbours and return on a larger canvas', async () => {
  const { drawPhoto } = await import('../../app/js/identify/photo-view.js');
  const photo = { width: 1200, height: 660 };
  const birds = [
    { x: 148, y: 271, w: 281, h: 310, label: 'Hornero' },
    { x: 678, y: 70, w: 440, h: 489, label: 'Paroaria coronata' },
  ];
  const draw = (width) => {
    const context = recordingContext();
    context.drawImage = () => {};
    const canvas = { ...photo, clientWidth: width, clientHeight: width * 0.55, getContext: () => context };
    drawPhoto(canvas, photo, birds, 1);
    assert.ok(named(context, 'stroke').length >= 6);
    assert.equal(birds.length, 2);
    return named(context, 'fillText').map((call) => call[1]);
  };
  assert.deepEqual(draw(296), ['Hornero']);
  assert.deepEqual(draw(358), ['Hornero']);
  assert.deepEqual(draw(1200), ['Hornero', 'Paroaria coronata']);
  assert.deepEqual(draw(296), ['Hornero']);
});

test('an adjacent bird or another label moves a photo name below its box, while live alerts stay visible', () => {
  const occupied = [{ x: 90, y: 40, w: 110, h: 50 }, { x: 100, y: 100, w: 80, h: 40 }];
  const context = recordingContext();
  drawMarker(context, 'choice', 100, 100, 80, 40, 'A', 320, 300, 1, occupied);
  assert.equal(named(context, 'fillText')[0][3], 161);
  assert.equal(occupied.length, 3);
  drawMarker(context, 'bird', 100, 100, 80, 40, 'B', 320, 300, 1, occupied);
  assert.equal(named(context, 'fillText').length, 1);
  drawMarker(context, 'blocker', 0, 0, 320, 300, 'Persona', 320, 300);
  assert.equal(named(context, 'fillText').at(-1)[1], 'Persona');
});

test('a manual square temporarily reserves space and releasing it restores the photo label', async () => {
  const { drawPhoto } = await import('../../app/js/identify/photo-view.js');
  const photo = { width: 320, height: 160 };
  const context = recordingContext();
  context.drawImage = () => {};
  const canvas = { ...photo, clientWidth: 320, clientHeight: 160, getContext: () => context };
  const birds = [{ x: 95, y: 80, w: 90, h: 60, label: 'Hornero' }];
  drawPhoto(canvas, photo, birds, 0, { x: 98, y: 30, w: 50, h: 50 });
  assert.equal(named(context, 'fillText').length, 0);
  drawPhoto(canvas, photo, birds, 0);
  assert.equal(named(context, 'fillText')[0][1], 'Hornero');
});
