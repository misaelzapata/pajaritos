// Reading QR codes (app/js/ui/qr-grid.js, qr-reader.js): every frozen code is read back to its text, the app's and
// Core Image's at all four error correction levels (tests/fixtures/qr_codes.json); damage within what a code can
// correct is corrected and damage beyond it gives no text, never a wrong one; and a join link's code is read in
// camera-like pictures: small, turned, tilted, blurred, noisy, unevenly lit, and all of it at once.
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import './app_modules.mjs';

const fixture = JSON.parse(fs.readFileSync(new URL('../fixtures/qr_codes.json', import.meta.url), 'utf8'));
const { readGrid } = await import('../../app/js/ui/qr-grid.js');
const { readQrCode } = await import('../../app/js/ui/qr-reader.js');
const gridOf = (rows) => rows.map((row) => [...row].map((module) => module === '1'));
const JOIN_LINK = fixture.codes[1];

test('every frozen code is read back to its text, at every level', () => {
  for (const { text, rows } of fixture.codes) assert.equal(readGrid(gridOf(rows)), text);
  for (const { level, version, text, rows } of fixture.coreImage) {
    assert.equal(readGrid(gridOf(rows)), text, `Core Image's level ${level}, version ${version}`);
  }
});

test('damage a code can correct is corrected, and more gives no text rather than a wrong one', () => {
  const grid = gridOf(JOIN_LINK.rows);
  const size = grid.length;
  // a column of the data area, away from the function patterns
  const damaged = (count) => {
    const copy = grid.map((row) => row.slice());
    for (let i = 0; i < count; i++) copy[9 + i][size - 10] = !copy[9 + i][size - 10];
    return copy;
  };
  assert.equal(readGrid(damaged(12)), JOIN_LINK.text);
  const wrecked = grid.map((row, y) => row.map((dark, x) => (x > 8 && y > 8 && x < size - 9 && (x * 7 + y * 3) % 4 === 0 ? !dark : dark)));
  assert.equal(readGrid(wrecked), null);
  assert.equal(readGrid([[true]]), null);
});

// A camera-like picture of a code: `side` pixels wide with its quiet zone, turned by `turn`, tilted by `tilt` (the
// scale grows down the picture, as a phone held at an angle sees a screen), blurred, noisy and unevenly lit, over a
// background with its own shapes.
function picture(rows, { width = 640, height = 480, side = 300, turn = 0, tilt = 0, blur = false, noise = 0, light = 0 }) {
  const modules = gridOf(rows);
  const size = modules.length;
  const total = size + 8;
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const scale = 1 + (tilt * (y + 0.5 - height / 2)) / height;
      const dx = (x + 0.5 - width / 2) / scale;
      const dy = (y + 0.5 - height / 2) / scale;
      const u = ((Math.cos(turn) * dx + Math.sin(turn) * dy) / side) * total + total / 2;
      const v = ((-Math.sin(turn) * dx + Math.cos(turn) * dy) / side) * total + total / 2;
      const [mx, my] = [Math.floor(u) - 4, Math.floor(v) - 4];
      let value = 235;
      if (u < 0 || v < 0 || u >= total || v >= total) value = 120 + 60 * Math.sin(x / 37) * Math.cos(y / 23);
      else if (mx >= 0 && my >= 0 && mx < size && my < size && modules[my][mx]) value = 25;
      value += light * (x / width - 0.5) * 255 + noise * (random() - 0.5) * 255;
      data.fill(value, (y * width + x) * 4, (y * width + x) * 4 + 3);
      data[(y * width + x) * 4 + 3] = 255;
    }
  }
  if (blur) {
    const copy = Uint8ClampedArray.from(data);
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        let sum = 0;
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) sum += copy[((y + a) * width + x + b) * 4];
        data.fill(sum / 9, (y * width + x) * 4, (y * width + x) * 4 + 3);
      }
    }
  }
  return { width, height, data };
}

test("a join link's code is read in camera-like pictures", () => {
  for (const [why, options] of [
    ['plain', {}],
    ['small', { side: 200 }],
    ['turned', { turn: 0.35 }],
    ['sideways', { turn: Math.PI / 2 }],
    ['upside down', { turn: Math.PI }],
    ['tilted', { tilt: 0.3 }],
    ['tilted and turned', { tilt: 0.25, turn: -0.3 }],
    ['blurred', { blur: true }],
    ['noisy', { noise: 0.25 }],
    ['unevenly lit', { light: 0.5 }],
    ['all at once', { side: 260, turn: 0.2, tilt: 0.2, blur: true, noise: 0.15, light: 0.3 }],
  ]) {
    assert.equal(readQrCode(picture(JOIN_LINK.rows, options)), JOIN_LINK.text, why);
  }
  for (const { level, version, text, rows } of fixture.coreImage) {
    assert.equal(readQrCode(picture(rows, { turn: 0.2 })), text, `Core Image's level ${level}, version ${version}`);
  }
});

test('a picture without a code gives no text', () => {
  const empty = picture(['0'], { side: 1 });
  assert.equal(readQrCode(empty), null);
});
