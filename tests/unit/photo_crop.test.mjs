// app/js/photos/photo-crop.js: a visit photo is a 4:3 crop that holds the whole bird wherever it is in the frame: at
// the top or bottom edge, in a corner, wide or tall, in a landscape or a portrait frame; a crop too tall for the frame
// is padded, never cut; and a bird away from the edges gets the same crop as before (2.2 times its longer side).
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';

const { drawPhotoCrop, photoCropAround, photoCropRectangles } = await import('../../app/js/photos/photo-crop.js');

const contains = (crop, box) =>
  crop.x <= box.x + 1e-9 &&
  crop.y <= box.y + 1e-9 &&
  crop.x + crop.w >= box.x + box.w - 1e-9 &&
  crop.y + crop.h >= box.y + box.h - 1e-9;
const isFourByThree = (crop) => Math.abs(crop.w / crop.h - 4 / 3) < 1e-9;
const insideFrame = (crop, width, height) =>
  crop.x >= -1e-9 && crop.y >= -1e-9 && crop.x + crop.w <= width + 1e-9 && crop.y + crop.h <= height + 1e-9;

test('a small bird touching the top or the bottom of the frame is inside its photo', () => {
  // the two boxes a square clamped to the frame and then trimmed to 4:3 lost entirely
  for (const box of [
    { x: 600, y: 0, w: 10, h: 10 },
    { x: 600, y: 710, w: 10, h: 10 },
  ]) {
    const crop = photoCropAround(box, 1280, 720);
    assert.ok(contains(crop, box), JSON.stringify({ box, crop }));
    assert.ok(isFourByThree(crop) && insideFrame(crop, 1280, 720));
  }
});

test('in every corner, and in a portrait frame, the bird stays whole and the photo 4:3 inside the frame', () => {
  for (const [width, height] of [
    [1280, 720],
    [1920, 1080],
    [720, 1280],
    [1080, 1920],
  ])
    for (const box of [
      { x: 0, y: 0, w: 10, h: 10 },
      { x: width - 10, y: 0, w: 10, h: 10 },
      { x: 0, y: height - 10, w: 10, h: 10 },
      { x: width - 10, y: height - 10, w: 10, h: 10 },
      { x: width / 2, y: height - 60, w: 80, h: 60 },
    ]) {
      const crop = photoCropAround(box, width, height);
      assert.ok(contains(crop, box), JSON.stringify({ width, height, box, crop }));
      assert.ok(isFourByThree(crop) && insideFrame(crop, width, height), JSON.stringify({ width, height, box, crop }));
    }
});

test('a bird away from the edges gets the crop it always had: 2.2 times its longer side wide, centred on it', () => {
  const box = { x: 304, y: 310, w: 84, h: 56 },
    crop = photoCropAround(box, 1280, 720);
  // the old square: max(84 * 2.2, 720 * 0.25) = 184.8 wide, its middle three quarters high
  assert.deepEqual(
    Object.fromEntries(Object.entries(crop).map(([key, value]) => [key, Math.round(value * 100) / 100])),
    { x: 253.6, y: 268.7, w: 184.8, h: 138.6 },
  );
});

test('a small bird far away still gets a quarter of the frame around it', () => {
  const crop = photoCropAround({ x: 1211, y: 663, w: 29, h: 20 }, 1920, 1080);
  assert.equal(crop.w, 270);
  assert.ok(contains(crop, { x: 1211, y: 663, w: 29, h: 20 }));
});

test('a wide bird and a tall bird are whole; a bird too tall for a 4:3 crop in the frame gets a padded photo', () => {
  const wide = { x: 40, y: 300, w: 1200, h: 100 };
  assert.ok(contains(photoCropAround(wide, 1280, 720), wide));
  const tall = { x: 300, y: 100, w: 80, h: 500 },
    tallCrop = photoCropAround(tall, 1280, 720);
  assert.ok(contains(tallCrop, tall) && isFourByThree(tallCrop) && insideFrame(tallCrop, 1280, 720));
  // a portrait frame 720 wide: a 4:3 crop that holds a 1100 px tall bird is wider than the frame
  const tallInPortrait = { x: 260, y: 90, w: 200, h: 1100 },
    paddedCrop = photoCropAround(tallInPortrait, 720, 1280);
  assert.ok(contains(paddedCrop, tallInPortrait) && isFourByThree(paddedCrop), JSON.stringify(paddedCrop));
  assert.ok(paddedCrop.w > 720 && paddedCrop.x < 0 && paddedCrop.x + paddedCrop.w > 720, 'padded on both sides');
});

test('only the part of a crop inside the frame is drawn, where it belongs on the photo', () => {
  const crop = { x: -100, y: 0, w: 400, h: 300 },
    place = photoCropRectangles(crop, 200, 300, 800, 600);
  assert.deepEqual(place, {
    sourceX: 0,
    sourceY: 0,
    sourceWidth: 200,
    sourceHeight: 300,
    targetX: 200,
    targetY: 0,
    targetWidth: 400,
    targetHeight: 600,
  });
  const drawn = [];
  drawPhotoCrop({ canvas: { width: 800, height: 600 }, drawImage: (...args) => drawn.push(args) }, 'frame', crop, 200, 300);
  assert.deepEqual(drawn, [['frame', 0, 0, 200, 300, 200, 0, 400, 600]]);
});

test('a crop inside the frame is drawn whole, over the whole photo', () => {
  const crop = photoCropAround({ x: 304, y: 310, w: 84, h: 56 }, 1280, 720),
    place = photoCropRectangles(crop, 1280, 720, 185, 139);
  assert.equal(place.targetX, 0);
  assert.equal(place.targetY, 0);
  assert.ok(Math.abs(place.targetWidth - 185) < 1e-9 && Math.abs(place.targetHeight - 139) < 1e-9);
  assert.ok(Math.abs(place.sourceWidth - crop.w) < 1e-9);
});
