// The visit-cover ordering, including still spots learned during recording.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import './app_modules.mjs';

const { orderCoverCandidates } = await import('../../app/js/photos/cover-choice.js');
const { overlap } = await import('../../app/js/core/geometry.js');
const SPECK_VISIT = JSON.parse(
  fs.readFileSync(new URL('../fixtures/cover/still_speck_visit.json', import.meta.url), 'utf8'),
);

function candidatesOf(looks) {
  const [x, y, w, h] = SPECK_VISIT.stillSpot.box;
  const spot = { x, y, w, h };
  return looks.map(([time, birdScore, x, y, w, h]) => {
    const box = { x, y, w, h },
      area = w * h,
      spotArea = spot.w * spot.h;
    return { time, birdScore, sharpness: null, suspect: overlap(spot, box) > 0.6 && area < 2 * spotArea && area > 0.5 * spotArea };
  });
}

test('real visit candidates are all suspect once the floor speck is learned as still', () => {
  const candidates = candidatesOf(SPECK_VISIT.looks);
  const ordered = orderCoverCandidates(candidates);
  assert.equal(ordered.length, candidates.length);
  assert.ok(ordered.every((candidate) => candidate.suspect));
});

test('a sparrow at another place outranks the floor speck even with a lower finder score', () => {
  const sparrowLook = [12, 0.4, 240, 600, 28, 20];
  const ordered = orderCoverCandidates(candidatesOf([...SPECK_VISIT.looks, sparrowLook]));
  assert.equal(ordered[0].time, 12);
  assert.equal(ordered[0].suspect, false);
});

test('known still or marked places go last, even with the strongest measurements', () => {
  const marked = { suspect: true, sharpness: 0.95, birdScore: 0.99 };
  const bird = { sharpness: null, birdScore: 0.5 };
  assert.deepEqual(orderCoverCandidates([marked, bird]), [bird, marked]);
  assert.deepEqual(orderCoverCandidates([]), []);
});

test('sharpness outranks size and finder score, with stable ties', () => {
  const large = { box: { w: 250, h: 250 }, sharpness: 0.2, birdScore: 0.99 },
    sharp = { box: { w: 80, h: 90 }, sharpness: 0.7, birdScore: 0.65 },
    surer = { sharpness: 0.7, birdScore: 0.8 },
    tied = { ...surer };
  const ordered = orderCoverCandidates([large, sharp, surer, tied]);
  [surer, tied, sharp, large].forEach((candidate, index) => assert.equal(ordered[index], candidate));
});

test('even a flat measurable crop outranks unmeasurable crops, which fall back to the finder', () => {
  const flat = { sharpness: 0, birdScore: 0.5 },
    tiny = { sharpness: null, birdScore: 0.9 },
    legacy = { birdScore: 0.85 };
  assert.deepEqual(orderCoverCandidates([tiny, legacy, flat]), [flat, tiny, legacy]);
});

test('the re-check threshold gates sharpness, including when a video cover competes', () => {
  const faintPhoto = { sharpness: 0.95, birdScore: 0.34 },
    faintestPhoto = { sharpness: 1, birdScore: 0.2 },
    video = { sharpness: 0.4, birdScore: 0.9, fromVideo: true },
    sharperPhoto = { sharpness: 0.5, birdScore: 0.35 },
    tinyPhoto = { sharpness: null, birdScore: 0.8 };
  assert.deepEqual(
    orderCoverCandidates([faintPhoto, faintestPhoto, video, sharperPhoto, tinyPhoto], 0.35),
    [sharperPhoto, video, tinyPhoto, faintPhoto, faintestPhoto],
  );
});

test('a video cover can qualify at its own finder threshold', () => {
  const faintPhoto = { sharpness: 0.95, birdScore: 0.34 };
  const eligibleVideo = { sharpness: 0.4, birdScore: 0.32, eligible: true };
  assert.deepEqual(orderCoverCandidates([faintPhoto, eligibleVideo], 0.35), [eligibleVideo, faintPhoto]);
});
