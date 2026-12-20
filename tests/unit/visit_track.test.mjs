// app/js/track: a visit keeps every look with a box while it records (second of the video, box as fractions, score,
// sure or faint, the distance guessed on it); the bird's tag reads its name only, «Pajarito» for an unnamed visit; and
// the route paints on a canvas.
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';

globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
const { noteLookDistance, noteVisitLook, routeLooks } = await import('../../app/js/track/visit-looks.js');
const { birdTagLine, paintTrackMarker, trackMarkerAt } = await import('../../app/js/track/track-marker.js');
const { paintTrack, trackLayout } = await import('../../app/js/track/track-paint.js');

const LOOKS = [
  { t: 1.1, box: { x: 0.8, y: 0.3, w: 0.06, h: 0.08 }, score: 0.81, kind: 'sure' },
  { t: 2.3, box: { x: 0.6, y: 0.32, w: 0.06, h: 0.08 }, score: 0.74, kind: 'sure', dist: { m: 2.4 } },
  { t: 3.4, box: { x: 0.4, y: 0.35, w: 0.07, h: 0.08 }, score: 0.55, kind: 'faint' },
  { t: 4.6, box: { x: 0.3, y: 0.4, w: 0.07, h: 0.09 }, score: 0.92, kind: 'sure' },
];

test('a recording keeps each look with a box: its second, its box as fractions, its score and kind', () => {
  const visit = { started: 1000000 };
  noteVisitLook(visit, { x: 640, y: 360, w: 64, h: 36, score: 0.876 }, true, 1002345, 1280, 720);
  noteLookDistance(visit, 2.437);
  noteVisitLook(visit, { x: 0, y: 0, w: 128, h: 72, score: 0.31 }, false, 1003000, 1280, 720);
  noteVisitLook(visit, null, false, 1003500, 1280, 720);
  assert.deepEqual(visit.looks, [
    { t: 2.3, box: { x: 0.5, y: 0.5, w: 0.05, h: 0.05 }, score: 0.876, kind: 'sure', dist: { m: 2.44 } },
    { t: 3, box: { x: 0, y: 0, w: 0.1, h: 0.1 }, score: 0.31, kind: 'faint' },
  ]);
});

test('a distance reads as the screen writes it', () => {
  assert.equal(routeLooks(LOOKS, 'es-AR')[1].dist.text, '~2,4 m');
  assert.equal(routeLooks(LOOKS, 'en-US')[1].dist.text, '~2.4 m');
  assert.equal(routeLooks(undefined, 'es-AR').length, 0);
});

test('the bird tag names the visit, never the look\'s score; an unnamed visit is «Pajarito»', () => {
  assert.equal(birdTagLine('Benteveo', 'Pajarito'), 'Benteveo');
  assert.equal(birdTagLine('Sin identificar', 'Pajarito'), 'Pajarito');
  assert.equal(birdTagLine('', 'Bird'), 'Bird');
});

test('at a second near a look the marker is on that look; the route and the marker paint on a canvas', () => {
  const calls = [];
  const context = new Proxy(
    { measureText: (text) => ({ width: text.length * 7 }) },
    {
      get: (target, key) => (key in target ? target[key] : (...args) => calls.push(key)),
      set: (target, key, value) => ((target[key] = value), true),
    },
  );
  const looks = routeLooks(LOOKS, 'es-AR'),
    words = { name: 'Gorrión', unnamed: 'Pajarito', distance: (text) => 'a ' + text },
    marker = trackMarkerAt({}, looks, 2.5, 960, 540, words, context);
  assert.equal(marker.look, looks[1]);
  assert.deepEqual(marker.lines, ['Gorrión', 'a ~2,4 m']);
  assert.equal(trackMarkerAt({}, looks, 9, 960, 540, words, context).box, null, 'no look within 1.5 s');
  const layout = trackLayout({}, looks, 960, 540, context, marker, 'Llegó');
  assert.equal(layout.labels.start.text, 'Llegó');
  paintTrack(context, layout, 2.5, marker);
  paintTrackMarker(context, marker, 960, 540);
  assert.ok(calls.includes('stroke') && calls.includes('fillText') && calls.includes('arc'));
});
