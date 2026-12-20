// app/js/recording/bitrate.js: a visit records Full HD at 8 Mb/s, other sizes at the same bits per pixel between a
// floor and a ceiling, and 1.4 times that above 40 fps.
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';

const { MAX_BITS_PER_SECOND, MIN_BITS_PER_SECOND, bytesPerMinute, videoBitsPerSecond } = await import(
  '../../app/js/recording/bitrate.js'
);

test('Full HD records at 8 Mb/s, held upright or sideways', () => {
  assert.equal(videoBitsPerSecond(1920, 1080, 30), 8_000_000);
  assert.equal(videoBitsPerSecond(1080, 1920, 30), 8_000_000);
  assert.equal(videoBitsPerSecond(1080, 1920, 40), 8_000_000);
});

test('above 40 fps the rate is 1.4 times higher', () => {
  assert.equal(videoBitsPerSecond(1920, 1080, 60), 11_200_000);
  assert.equal(videoBitsPerSecond(1280, 720, 60), 4_977_778);
});

test('smaller pictures keep the bits per pixel, down to the floor', () => {
  assert.equal(videoBitsPerSecond(1280, 720, 30), 3_555_556);
  assert.equal(videoBitsPerSecond(960, 540, 30), 2_000_000);
  assert.equal(videoBitsPerSecond(640, 480, 30), MIN_BITS_PER_SECOND);
  assert.equal(videoBitsPerSecond(320, 240, 15), MIN_BITS_PER_SECOND);
});

test('4K records above Full HD, at the ceiling', () => {
  assert.equal(videoBitsPerSecond(2560, 1440, 30), 14_222_222);
  assert.equal(videoBitsPerSecond(3840, 2160, 30), MAX_BITS_PER_SECOND);
  assert.equal(videoBitsPerSecond(4096, 2160, 60), MAX_BITS_PER_SECOND);
  assert.ok(videoBitsPerSecond(3840, 2160, 30) >= 2 * videoBitsPerSecond(1920, 1080, 30));
});

test('a larger picture never records at a lower rate', () => {
  const sizes = [[320, 240], [640, 480], [1280, 720], [1920, 1080], [2560, 1440], [3840, 2160], [4032, 3024]];
  for (const fps of [30, 60]) {
    const rates = sizes.map(([width, height]) => videoBitsPerSecond(width, height, fps));
    assert.deepEqual([...rates].sort((first, second) => first - second), rates);
  }
});

test('a minute of Full HD takes 60 MB', () => {
  assert.equal(bytesPerMinute(videoBitsPerSecond(1920, 1080, 30)), 60_000_000);
  assert.equal(bytesPerMinute(MAX_BITS_PER_SECOND), 120_000_000);
});
