// Exercise the recording classifier and its shared square with synthetic pixels and model output.
import assert from "node:assert/strict";
import { test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const { document } = installBrowserFixture();
const species = await import("../../app/js/species/species-model.js");
const { classifyRegion } = await import("../../app/js/species/classify.js");
const { speciesModelInUse } = await import("../../app/js/species/model-update.js");

const region = { x: 5, y: 10, w: 90, h: 60 };
const labels = ["background", "edge", "below", "one", "two", "rare", "Spheniscus test", "three", "four", "away"].map(
  (name) => [name, name, name === "away" ? "" : name],
);
const scores = [0.1, 0.02, 0.0199, 0.09, 0.16, 0.14, 0.13, 0.16, 0.07, 0.1101];
const camera = [
  [4, 0.16],
  [7, 0.16],
  [3, 0.09],
  [8, 0.07],
  [1, 0.02],
];
const photo = [
  [4, 0.16],
  [7, 0.16],
  [5, 0.14],
  [6, 0.13],
  [3, 0.09],
];

// Use the normal model selection, queue, timeouts and release logic. No model files or hardware are needed.
window.tf = globalThis.tf = { getBackend: () => "cpu", ready: async () => {} };
window.tflite = globalThis.tflite = { setWasmPath() {}, loadTFLiteModel: async () => ({}) };
globalThis.fetch = async (path) => {
  assert.equal(path, "models/aves.json");
  return Response.json(labels);
};
document.getElementById("setting-species-model-id").value = "aiy";
document.getElementById("setting-argentina-only").checked = true;

async function scene(t) {
  const canvases = [];
  document.createElement = (tag) => {
    assert.equal(tag, "canvas");
    const canvas = {
      getContext: () => ({
        drawImage(source) {
          assert.ok(source.width && source.height, "cannot copy a released frame");
          canvas.frame = source.frame;
        },
      }),
    };
    canvases.push(canvas);
    return canvas;
  };
  const model = await species.loadSpeciesModel();
  t.after(() => species.resetSpeciesModel());
  model.obs = labels.map((_, i) => (i === 5 ? 9 : 10));
  model.inWorker = true;
  const square = species.speciesSquare;
  const copies = () => canvases.filter((canvas) => canvas !== square);
  function queue() {
    const video = { width: 1920, height: 1080 };
    const jobs = [1, 2, 3].map((frame) => {
      video.frame = frame;
      return classifyRegion(video, region, frame !== 2);
    });
    video.frame = 4;
    assert.equal(speciesModelInUse(), true);
    assert.deepEqual(
      copies().map((canvas) => canvas.width),
      [90, 90, 90],
    );
    return Promise.all(jobs);
  }
  function released() {
    assert.equal(speciesModelInUse(), false);
    assert.deepEqual(
      copies().map(({ width, height }) => [width, height]),
      [
        [0, 0],
        [0, 0],
        [0, 0],
      ],
    );
    assert.deepEqual([square.width, square.height], [model.size, model.size]);
  }
  return { model, square, copies, queue, released };
}

test("queued looks keep their own frame, ranking ties and camera-only species filters", async (t) => {
  const { model, square, copies, queue, released } = await scene(t);
  const seen = [];
  model.probs = async () => {
    const frame = square.frame;
    const widths = copies().map((canvas) => canvas.width);
    await Promise.resolve();
    seen.push([frame, square.frame, widths]);
    return frame === 3 ? [0.9601, 0.02, 0.0199] : scores;
  };
  const predictions = await queue();
  assert.deepEqual(seen, [
    [1, 1, [0, 90, 90]],
    [2, 2, [0, 0, 90]],
    [3, 3, [0, 0, 0]],
  ]);
  assert.deepEqual(predictions, [camera, photo, [[1, 0.02]]]);
  released();
});

for (const stage of ["before", "during"]) {
  test("a model reset " + stage + " the first look discards stale results and releases every crop", async (t) => {
    const { model, queue, released } = await scene(t);
    let calls = 0;
    model.probs = async () => {
      calls++;
      species.resetSpeciesModel();
      return scores;
    };
    const predictions = queue();
    if (stage === "before") species.resetSpeciesModel();
    assert.deepEqual(await predictions, [null, null, null]);
    assert.equal(calls, stage === "before" ? 0 : 1);
    released();
  });
}

test("a rejected worker look releases its crop and lets the next two classifications finish", async (t) => {
  const { model, square, queue, released } = await scene(t);
  model.probs = async () => {
    if (square.frame === 1) throw new Error("synthetic worker failure");
    return scores;
  };
  assert.deepEqual(await queue(), [null, photo, camera]);
  released();
});
