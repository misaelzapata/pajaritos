// The bird confidence slider must never suppress the privacy guard during video imports.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

const { document } = installBrowserFixture();
document.createElement = () => ({ getContext: () => ({ drawImage() {} }) });
const url = new URL('../../app/js/video-scan/frame-look.js', import.meta.url);
const source = (await readFile(url, 'utf8'))
  .replace(/import .* from ".*finder\.js";/, `
    export const finder = {inputSize: 640};
    const lookWithTimeout = (image, limit, minimum) => {
      globalThis.onScanInput?.(image);
      return globalThis.frameDetections.filter(d => d.score >= minimum).slice(0, limit);
    };
  `)
  .replace(/from "([^"]+)";/g, (_, name) => `from "${new URL(name, url)}";`);
const { createFrameLook, finder } = await import('data:text/javascript,' + encodeURIComponent(source));
const frame = { timeSeconds: 1, canvas: { width: 640, height: 480 } };

test('the ONNX finder takes the current video frame without an intermediate canvas or draw', async t => {
  const canvases = t.mock.method(document, 'createElement');
  const inputs = [];
  globalThis.onScanInput = image => inputs.push(image);
  globalThis.frameDetections = [{ class: 'bird', score: 0.8, bbox: [128, 72, 256, 180] }];
  t.after(() => { delete globalThis.frameDetections; delete globalThis.onScanInput; });
  const canvas = { width: 1280, height: 720 };
  const scan = createFrameLook(0.5, true, assert.fail);
  for (let i = 0; i < 5; i++) {
    const look = await scan({ canvas, timeSeconds: i });
    assert.deepEqual(look.birdBox, { x: 0.1, y: 0.1, w: 0.2, h: 0.25 });
  }
  assert.equal(canvases.mock.callCount(), 0);
  assert.equal(inputs.length, 5);
  assert.ok(inputs.every(image => image === canvas));
});

test('the basic finder keeps its existing 640 pixel scale and reuses the same drawing surface', async t => {
  const canvases = t.mock.method(document, 'createElement');
  finder.inputSize = 0;
  globalThis.frameDetections = [{ class: 'bird', score: 0.8, bbox: [64, 36, 128, 90] }];
  t.after(() => { finder.inputSize = 640; delete globalThis.frameDetections; });
  const scan = createFrameLook(0.5, true, assert.fail);
  for (let i = 0; i < 5; i++) {
    const look = await scan({ canvas: { width: 1280, height: 720 }, timeSeconds: i });
    assert.deepEqual(look.birdBox, { x: 0.1, y: 0.1, w: 0.2, h: 0.25 });
  }
  assert.equal(canvases.mock.callCount(), 1);
});

for (const [label, score, field] of [['person', 0.5, 'person'], ['dog', 0.6, 'pet'], ['cat', 0.6, 'pet']]) {
  test(`a high bird threshold keeps the ${label} guard active at its own threshold`, async t => {
    globalThis.frameDetections = [
      { class: 'bird', score: 0.95, bbox: [10, 10, 35, 30] },
      { class: label, score, bbox: [220, 100, 150, 210] },
    ];
    t.after(() => { delete globalThis.frameDetections; });
    const look = await createFrameLook(0.85, true, assert.fail)(frame);
    assert.equal(look[field], true);
    assert.equal(look.birdCount, 1);
    assert.equal(look.birdScore, 0.95);
  });
}

test('a weaker bird in the same box cannot mask a pet at a high bird threshold', async t => {
  globalThis.frameDetections = [
    { class: 'bird', score: 0.66, bbox: [20, 20, 90, 90] },
    { class: 'dog', score: 0.64, bbox: [20, 20, 90, 90] },
  ];
  t.after(() => { delete globalThis.frameDetections; });
  const look = await createFrameLook(0.85, true, assert.fail)(frame);
  assert.equal(look.pet, true);
  assert.equal(look.birdBox, null);
  assert.equal(look.birdCount, 0);
});
