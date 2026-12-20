// app/js/photos/video-cover.js: when a visit's cover is doubtful, the idle re-check's video frames give a new cover:
// the sharpest eligible bird in any frame, never a box at the doubtful cover's place, nothing when no
// frame has a sure bird. The frame's numbers are the real visit's (tests/fixtures/cover/still_speck_visit.json): the
// speck at the right of the floor, the sparrow at the left.
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import './app_modules.mjs';

const { videoCoverSearch } = await import('../../app/js/photos/video-cover.js');
const SPECK_VISIT = JSON.parse(
  fs.readFileSync(new URL('../fixtures/cover/still_speck_visit.json', import.meta.url), 'utf8'),
);
const SURE_SCORE = 0.5;

// A frame as photo-recheck.js gives it: 640 x 360 for the 1920 x 1080 video, and a photo maker that writes down its box.
function frameAt(seconds, sharpness = null) {
  const made = [], measured = [];
  return {
    made,
    measured,
    sharpnessOf: (box) => {
      measured.push(box);
      return sharpness;
    },
    seconds,
    width: 640,
    height: 360,
    photoAround: (box) => {
      made.push(box);
      return { canvas: { seconds }, box: { x: 10, y: 10, w: box.w * 3, h: box.h * 3 } };
    },
  };
}
const speckInFrame = (score) => ({ x: 1212 / 3, y: 663 / 3, w: 30 / 3, h: 20 / 3, score });

test('the sparrow at the left becomes the cover; the speck at the doubtful place does not, however sure', () => {
  const search = videoCoverSearch(SPECK_VISIT.recordBox, SURE_SCORE);
  search.consider([speckInFrame(0.9)], frameAt(2.1));
  assert.equal(search.best, null, 'the speck again, at the doubtful place');
  const sparrow = { x: 80, y: 200, w: 24, h: 17, score: 0.82 };
  search.consider([speckInFrame(0.45), sparrow], frameAt(6.2));
  assert.equal(search.best.seconds, 6.2);
  assert.equal(search.best.birdScore, 0.82);
  assert.equal(search.best.birds, 2);
  assert.deepEqual(search.best.place, { x: 80 / 640, y: 200 / 360, w: 24 / 640, h: 17 / 360 });
  assert.deepEqual(search.best.canvas, { seconds: 6.2 });
});

test('a smaller sharper sighting wins, and losing sightings need no full-size crop', () => {
  const search = videoCoverSearch(SPECK_VISIT.recordBox, SURE_SCORE);
  search.consider([{ x: 60, y: 210, w: 40, h: 30, score: 0.9 }], frameAt(6.2, 0.3));
  search.consider([{ x: 80, y: 200, w: 24, h: 17, score: 0.82 }], frameAt(18.5, 0.7));
  assert.equal(search.best.seconds, 18.5);
  const tiny = frameAt(22.7);
  search.consider([{ x: 100, y: 200, w: 12, h: 9, score: 0.98 }], tiny);
  assert.equal(search.best.seconds, 18.5);
  assert.equal(tiny.measured.length, 1);
  assert.equal(tiny.made.length, 0);
});

test('a faint box is never a cover, and a frame is only cut for a sighting that wins', () => {
  const search = videoCoverSearch(null, SURE_SCORE),
    faint = frameAt(4);
  search.consider([{ x: 80, y: 200, w: 24, h: 17, score: 0.4 }], faint);
  assert.equal(search.best, null);
  assert.equal(faint.measured.length, 0);
  assert.equal(faint.made.length, 0);
});

test('without a doubtful place (the photos simply showed no bird), any sure bird can be the cover', () => {
  const search = videoCoverSearch(null, SURE_SCORE);
  search.consider([speckInFrame(0.6)], frameAt(3));
  assert.equal(search.best.seconds, 3);
});
