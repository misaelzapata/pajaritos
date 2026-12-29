// What the learned scene reports to the watch loop: bird-sized changes that persist, not light, flicker or wind.
import assert from "node:assert/strict";
import { test } from "node:test";
import "./app_modules.mjs";

const scene = await import("../../app/js/motion/scene-changes.js");
const CELLS = 64 * 48;
const FRAME = { width: 1920, height: 1080 };
let clock = 0;

// A grey yard with noise; painted cells take another colour.
function picture(level = 120, painted = [], colour = [200, 150, 90]) {
  const rgba = new Uint8ClampedArray(CELLS * 4);
  for (let cell = 0; cell < CELLS; cell++) rgba.fill(level + ((cell + clock / 250) % 3) - 1, cell * 4, cell * 4 + 3);
  for (const cell of painted) rgba.set(colour, cell * 4);
  return rgba;
}
function measure(rgba, options = {}) {
  clock += 250;
  return scene.measureSceneChanges(rgba, { at: clock, ...FRAME, ...options });
}
function learnedYard(pictures = 200, level = 120) {
  scene.resetSceneChanges();
  let result;
  for (let index = 0; index < pictures; index++) result = measure(picture(level));
  return result;
}
// A 2x2 bird at column 20, row 10.
const BIRD = [10 * 64 + 20, 10 * 64 + 21, 11 * 64 + 20, 11 * 64 + 21];

test("a young scene is not trusted, a learned still yard reports nothing", () => {
  scene.resetSceneChanges();
  for (let index = 1; index < scene.SCENE_READY_PICTURES; index++) assert.equal(measure(picture()).ready, false);
  const still = learnedYard();
  assert.deepEqual(
    { ready: still.ready, ratio: still.ratio, candidate: still.candidate, border: still.border },
    { ready: true, ratio: 0, candidate: null, border: null },
  );
});

test("a bird-sized change is a candidate from its second picture, at its cells", () => {
  learnedYard();
  assert.equal(measure(picture(120, BIRD)).candidate, null);
  const second = measure(picture(120, BIRD));
  assert.deepEqual(second.candidate, { x: 600, y: 225, w: 60, h: 45 });
  assert.equal(second.candidateFresh, true);
  assert.equal(second.ratio, 4 / CELLS);
});

test("a lone cell and a cell that blinks for one picture are never candidates", () => {
  learnedYard();
  for (let index = 0; index < 10; index++) assert.equal(measure(picture(120, [700])).candidate, null);
  for (let index = 0; index < 10; index++)
    assert.equal(measure(picture(120, index % 2 ? [900, 901] : [1500, 1501])).candidate, null);
});

test("the whole yard getting brighter or darker, as a cloud passes, is not a change", () => {
  learnedYard();
  for (const level of [150, 170, 95, 80, 120])
    for (let index = 0; index < 3; index++) {
      const result = measure(picture(level));
      assert.equal(result.ratio, 0, String(level));
      assert.equal(result.candidate, null);
    }
});

test("leaves waving between two colours are learned; a bird among them still shows", () => {
  learnedYard();
  const leaves = Array.from({ length: 40 }, (_, index) => 30 * 64 + index);
  let result;
  for (let index = 0; index < 400; index++)
    result = measure(picture(120, index % 2 ? leaves : [], [40, 90, 40]));
  assert.equal(result.candidate, null);
  measure(picture(120, BIRD));
  assert.deepEqual(measure(picture(120, BIRD)).candidate, { x: 600, y: 225, w: 60, h: 45 });
});

test("a protected bird is never learned as the yard; an unprotected still thing is absorbed", () => {
  learnedYard(600);
  const box = { x: 600, y: 225, w: 60, h: 45 };
  let result;
  for (let index = 0; index < 200; index++) result = measure(picture(120, BIRD), { protectedBoxes: [box, null] });
  assert.deepEqual(result.candidate, box);
  for (let index = 0; index < 200; index++) result = measure(picture(120, BIRD));
  assert.equal(result.candidate, null);
});

test("a look covers a change until it has been quiet for two seconds", () => {
  learnedYard();
  measure(picture(120, BIRD));
  measure(picture(120, BIRD));
  scene.noteSceneLook({ x: 500, y: 150, w: 300, h: 300 }, clock, FRAME.width, FRAME.height);
  assert.equal(measure(picture(120, BIRD)).candidateFresh, false);
  for (let index = 0; index < 9; index++) measure(picture(120));
  measure(picture(120, BIRD));
  assert.equal(measure(picture(120, BIRD)).candidateFresh, true);
});

test("a change that fits one crop is looked at whole, even when a look covered part of it", () => {
  learnedYard();
  measure(picture(120, BIRD));
  measure(picture(120, BIRD));
  scene.noteSceneLook({ x: 600, y: 225, w: 29, h: 45 }, clock, FRAME.width, FRAME.height);
  const result = measure(picture(120, BIRD));
  assert.deepEqual([result.candidate, result.candidateFresh], [{ x: 600, y: 225, w: 60, h: 45 }, true]);
});

test("a change near a box is remembered for the start rule; a young scene never blocks", () => {
  learnedYard();
  measure(picture(120, BIRD));
  measure(picture(120, BIRD));
  const near = { x: 590, y: 220, w: 80, h: 60 },
    far = { x: 1500, y: 800, w: 80, h: 60 };
  assert.equal(scene.hadSceneChangeIn(near, clock - 4000, FRAME.width, FRAME.height), true);
  assert.equal(scene.hadSceneChangeIn(far, clock - 4000, FRAME.width, FRAME.height), false);
  scene.resetSceneChanges();
  assert.equal(scene.hadSceneChangeIn(far, clock - 4000, FRAME.width, FRAME.height), true);
});

test("a wide change is looked at too, and every change gets its turn, the least recently looked first", () => {
  learnedYard();
  const wide = Array.from({ length: 30 * 20 }, (_, index) => (20 + Math.floor(index / 30)) * 64 + 30 + (index % 30));
  measure(picture(120, [...wide, ...BIRD]));
  const first = measure(picture(120, [...wide, ...BIRD]));
  assert.deepEqual(first.candidate, { x: 900, y: 450, w: 900, h: 450 });
  assert.equal(first.ratio, 604 / CELLS);
  scene.noteSceneLook(first.candidate, clock, FRAME.width, FRAME.height);
  const second = measure(picture(120, [...wide, ...BIRD]));
  assert.deepEqual([second.candidate, second.candidateFresh], [{ x: 600, y: 225, w: 60, h: 45 }, true]);
  scene.noteSceneLook(second.candidate, clock, FRAME.width, FRAME.height);
  assert.deepEqual(measure(picture(120, [...wide, ...BIRD])).candidate, first.candidate);
});

test("with a zone, changes outside it are counted, and a bird in the band around it is a border change", () => {
  const zone = { x: 0.5, y: 0.5, w: 0.25, h: 0.25 };
  scene.resetSceneChanges();
  for (let index = 0; index < 200; index++) measure(picture(), { zone });
  // The band around the zone spans columns 24 to 55 and rows 18 to 41; the bird is at column 26, row 20.
  const band = [20 * 64 + 26, 20 * 64 + 27, 21 * 64 + 26, 21 * 64 + 27];
  measure(picture(120, [...BIRD, ...band]), { zone });
  const result = measure(picture(120, [...BIRD, ...band]), { zone });
  assert.equal(result.candidate, null);
  assert.deepEqual(result.border, { x: 780, y: 450, w: 60, h: 45 });
  assert.equal(result.borderFresh, true);
  assert.equal(result.outsideCells, 8);
  assert.equal(result.ratio, 0);
});
