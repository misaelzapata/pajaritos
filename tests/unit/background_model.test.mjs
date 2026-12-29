// The per-cell Gaussian mixture (Zivkovic, OpenCV's MOG2) on the motion grid: the behaviour its papers describe.
import assert from "node:assert/strict";
import { test } from "node:test";
import "./app_modules.mjs";

const { createBackgroundModel, BACKGROUND, FOREGROUND, SHADOW } = await import(
  "../../app/js/motion/background-model.js"
);
const CELLS = 64 * 48;

// A grey picture with optional cells painted another colour.
function picture(level = 120, painted = {}) {
  const rgba = new Uint8ClampedArray(CELLS * 4).fill(level);
  for (const [cell, colour] of Object.entries(painted)) rgba.set([...colour, 255], Number(cell) * 4);
  return rgba;
}
const count = (mask, value) => mask.reduce((total, entry) => total + (entry === value), 0);
function learned(frames = 200, level = 120) {
  const model = createBackgroundModel(CELLS);
  for (let frame = 0; frame < frames; frame++) model.apply(picture(level + (frame % 3) - 1));
  return model;
}

test("a still yard with sensor noise has no foreground", () => {
  const model = learned();
  for (let frame = 0; frame < 50; frame++) assert.equal(count(model.apply(picture(120 + (frame % 3) - 1)), FOREGROUND), 0);
});

test("a new thing stands out at once, in its own cells only", () => {
  const mask = learned().apply(picture(120, { 1000: [200, 150, 90], 1001: [200, 150, 90] }));
  assert.equal(mask[1000], FOREGROUND);
  assert.equal(mask[1001], FOREGROUND);
  assert.equal(count(mask, FOREGROUND), 2);
});

test("a leaf waving between two looks becomes background, a third colour still stands out", () => {
  const model = learned();
  const leaf = (frame) => picture(120, { 500: frame % 2 ? [40, 90, 40] : [120, 120, 120] });
  const late = [];
  for (let frame = 0; frame < 300; frame++) late.push(model.apply(leaf(frame))[500]);
  assert.ok(late.slice(-100).every((value) => value === BACKGROUND));
  assert.equal(model.apply(picture(120, { 500: [230, 60, 60] }))[500], FOREGROUND);
});

test("a thing that stays still is absorbed after about a tenth of the history", () => {
  const model = learned(600);
  const marks = [];
  for (let frame = 0; frame < 120; frame++) marks.push(model.apply(picture(120, { 42: [30, 30, 30] }))[42]);
  const absorbedAt = marks.indexOf(BACKGROUND);
  // log(1 - 0.1) / log(1 - 1 / 500) is about 53 pictures.
  assert.ok(absorbedAt > 45 && absorbedAt < 60, String(absorbedAt));
});

test("a frozen cell is classified without learning, so a still bird there is never absorbed", () => {
  const model = learned(600);
  const frozen = new Uint8Array(CELLS);
  frozen[42] = 1;
  for (let frame = 0; frame < 200; frame++)
    assert.equal(model.apply(picture(120, { 42: [30, 30, 30] }), { frozen })[42], FOREGROUND);
  assert.equal(model.apply(picture(120), { frozen })[42], BACKGROUND);
});

test("the gain divides the picture first: the same scene at another exposure is background", () => {
  const model = learned();
  assert.equal(count(model.apply(picture(156)), FOREGROUND), CELLS);
  const again = learned();
  assert.equal(count(again.apply(picture(156), { gain: 1.3 }), FOREGROUND), 0);
});

test("with shadows on, a darker copy of the background is a shadow, another colour is not", () => {
  const model = createBackgroundModel(CELLS, { shadows: true });
  for (let frame = 0; frame < 200; frame++) model.apply(picture(160 + (frame % 3) - 1));
  const mask = model.apply(picture(160, { 7: [110, 110, 110], 8: [40, 40, 40], 9: [160, 60, 60] }));
  assert.equal(mask[7], SHADOW);
  assert.equal(mask[8], FOREGROUND);
  assert.equal(mask[9], FOREGROUND);
});

test("the brightness of the strongest mode is the empty scene's", () => {
  const model = learned(200, 90);
  model.apply(picture(90, { 3: [250, 250, 250] }));
  assert.ok(Math.abs(model.backgroundBrightness(3) - 90) < 2);
  assert.equal(createBackgroundModel(CELLS).backgroundBrightness(3), 0);
  model.reset();
  assert.equal(model.frames(), 0);
  assert.equal(model.backgroundBrightness(3), 0);
});
