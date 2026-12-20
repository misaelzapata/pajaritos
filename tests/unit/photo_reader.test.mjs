// app/js/identify/photo-reader.js: a picked photo is read at a bounded size whatever its size, a big one is turned
// away before it is decoded whole, and a cut file (drawn partly transparent) counts as unreadable.
//
//   node --test tests/unit/*.test.mjs
import './app_modules.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { WORK_SIDE_PX, boundedSize, isMostlyEmpty, mostPixels } = await import('../../app/js/identify/photo-reader.js');

test('the work copy of every photo size is at most 1600 px on its longer side, never enlarged', () => {
  for (const [width, height] of [
    [4032, 3024],
    [6000, 4000],
    [8000, 6000],
    [12240, 8160],
    [16320, 12240],
    [16000, 2000],
    [3024, 4032],
  ]) {
    const size = boundedSize(width, height, WORK_SIDE_PX, Infinity);
    assert.equal(Math.max(size.width, size.height), 1600, `${width}x${height}`);
    assert.ok(Math.abs(size.width / size.height - width / height) < 0.01, `${width}x${height} keeps its shape`);
  }
  assert.deepEqual(boundedSize(1280, 720, WORK_SIDE_PX, Infinity), { width: 1280, height: 720, scale: 1 });
});

test('the detail copy keeps a 12 MP photo whole and brings bigger ones to 13 MP and 8192 px at most', () => {
  assert.equal(boundedSize(4032, 3024, 8192, 13e6).scale, 1);
  assert.equal(boundedSize(4080, 3072, 8192, 13e6).scale, 1);
  for (const [width, height] of [
    [6000, 4000],
    [8000, 6000],
    [16320, 12240],
  ]) {
    const size = boundedSize(width, height, 8192, 13e6);
    assert.ok(size.width * size.height <= 13e6 + 8000, `${width}x${height}: ${size.width}x${size.height}`);
    assert.ok(Math.max(size.width, size.height) <= 8192);
  }
  const panorama = boundedSize(16000, 2000, 8192, 13e6);
  assert.deepEqual([panorama.width, panorama.height], [8192, 1024], 'a panorama keeps the detail of its short side');
});

test('a JPEG in Chromium may have 250 MP; any other picture, or any engine that decodes it whole, 100 MP', () => {
  assert.equal(mostPixels(true, true), 250e6);
  assert.equal(mostPixels(false, true), 100e6);
  assert.equal(mostPixels(true, false), 100e6);
  assert.ok(16320 * 12240 < mostPixels(true, true), 'a 200 MP camera photo is read in Chrome');
  assert.ok(16320 * 12240 > mostPixels(true, false), 'and turned away where it would be decoded whole');
});

test('a sample more than a quarter fully transparent is a cut file', () => {
  const sample = (transparentShare) => {
    const pixels = new Uint8ClampedArray(32 * 32 * 4).fill(200);
    for (let pixel = 0; pixel < 32 * 32 * transparentShare; pixel++) pixels[pixel * 4 + 3] = 0;
    return pixels;
  };
  assert.equal(isMostlyEmpty(sample(0)), false);
  assert.equal(isMostlyEmpty(sample(0.2)), false);
  assert.equal(isMostlyEmpty(sample(0.67)), true);
});
