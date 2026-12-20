// Bird-box normalization and Tenengrad use the same production path at every crop size.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';

const { birdSharpness } = await import('../../app/js/photos/sharpness.js');

// A synthetic grayscale picture sampled with bilinear interpolation like a canvas draw.
const bands = (position) => (Math.floor(position * 16) % 2 === 0 ? 230 : 26);
const softBands = (position) => {
  let sum = 0;
  for (let offset = -8; offset <= 8; offset++) sum += bands(position + offset / 256);
  return sum / 17;
};

function picture(side, brightness, offset = 0, boxWidth = side) {
  return {
    width: side + 2 * offset,
    height: side + 2 * offset,
    pixel(x, y) {
      return x >= offset && x < offset + boxWidth && y >= offset && y < offset + side
        ? brightness((x - offset + 0.5) / boxWidth, (y - offset + 0.5) / side)
        : (x + y) % 2 ? 255 : 0;
    },
  };
}

let drawn;
globalThis.document = {
  createElement() {
    const canvas = {};
    return {
      getContext() {
        return {
          canvas,
          drawImage(...draw) {
            drawn = draw;
          },
          getImageData(_x, _y, width, height) {
            const [source, x, y, w, h] = drawn;
            const data = new Uint8ClampedArray(width * height * 4);
            for (let row = 0; row < height; row++) {
              const sourceY = y + ((row + 0.5) / height) * h - 0.5;
              const top = Math.floor(sourceY),
                blendY = sourceY - top;
              for (let column = 0; column < width; column++) {
                const sourceX = x + ((column + 0.5) / width) * w - 0.5;
                const left = Math.floor(sourceX),
                  blendX = sourceX - left;
                const upper = source.pixel(left, top) * (1 - blendX) + source.pixel(left + 1, top) * blendX,
                  lower = source.pixel(left, top + 1) * (1 - blendX) + source.pixel(left + 1, top + 1) * blendX,
                  value = upper * (1 - blendY) + lower * blendY,
                  at = (row * width + column) * 4;
                data[at] = data[at + 1] = data[at + 2] = value;
                data[at + 3] = 255;
              }
            }
            return { data };
          },
        };
      },
    };
  },
};

test('sharp bands score above the same bands after blur', () => {
  const box = { x: 0, y: 0, w: 256, h: 256 };
  const sharp = birdSharpness(picture(256, bands), box);
  const soft = birdSharpness(picture(256, softBands), box);
  assert.ok(sharp > soft + 0.03, `sharp ${sharp}, blurred ${soft}`);
  assert.ok(soft >= 0 && sharp <= 1);
});

test('the same bird pattern at two crop sizes has nearly the same score', () => {
  const score = (size) => birdSharpness(picture(size, bands), { x: 0, y: 0, w: size, h: size });
  const small = score(96),
    large = score(320);
  assert.ok(Math.abs(small - large) < 0.05, `small ${small}, large ${large}`);
});

test('only the inner 70 percent is sampled and the short side becomes 128 pixels', () => {
  const source = picture(100, () => 128, 20, 80);
  assert.equal(birdSharpness(source, { x: 20, y: 20, w: 80, h: 100 }), 0);
  assert.deepEqual(drawn.slice(1), [32, 35, 56, 70, 0, 0, 128, 160]);
});

test('a missing or too-small visible crop has no sharpness measurement', () => {
  const source = picture(128, bands);
  assert.equal(birdSharpness(source, null), null);
  assert.equal(birdSharpness(source, { x: 0, y: 0, w: 68, h: 100 }), null);
  assert.equal(birdSharpness(source, { x: -50, y: 0, w: 80, h: 100 }), null);
  assert.ok(Number.isFinite(birdSharpness(source, { x: 0, y: 0, w: 69, h: 100 })));
});
