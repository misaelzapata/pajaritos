// The neighbour search has a hard upper bound. A fourth change in any block chooses that block instead.
import assert from "node:assert/strict";
import { test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";
installBrowserFixture();
const grid = await import("../../app/js/motion/motion.js");

function picture(cells, brightness = 230) {
  const rgba = new Uint8ClampedArray(64 * 48 * 4).fill(100);
  for (const i of cells) rgba.fill(brightness, 4 * i, 4 * i + 3);
  return grid.measureMotion(rgba);
}
function init() {
  grid.initMotionChangeTimes();
  grid.initMotionCellBuffers();
  grid.resetMotionBackground();
  picture([]);
}

test("the last neighbour pair counts at the 144-cell bound, including a sign change", () => {
  init();
  const sparse = [];
  for (let y = 0; y < 48; y += 8)
    for (let x = 0; x < 64; x += 8) {
      const base = y * 64 + x;
      sparse.push(base, base + 2, base + 4);
    }
  sparse[142] = 3070;
  sparse[143] = 3071;
  assert.equal(picture(sparse).birdBox, null);
  const moved = picture(sparse, 0);
  assert.equal(moved.ratio, 144 / 3072);
  assert.equal(moved.localRatio, 0);
  assert.deepEqual(moved.birdBox, { x: 1860, y: 1057.5, w: 60, h: 22.5 });
  const block = picture([...sparse, 3069]);
  assert.deepEqual(block.birdBox, { x: 1680, y: 900, w: 240, h: 180 });
});

test("a sole changed cell after a busy frame cannot reuse a stale block or neighbour", () => {
  init();
  picture(Array.from({ length: 3072 }, (_, i) => i));
  assert.equal(picture([64], 0).birdBox, null);
  assert.equal(picture([63, 64]).birdBox, null, "a new row cannot touch the last column");
  assert.deepEqual(picture([64, 65], 0).birdBox, { x: 0, y: 22.5, w: 30, h: 22.5 });
});
