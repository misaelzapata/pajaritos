// The live picture's encoding: the single and split presets as they were, a debug tuning of the single viewer's
// height and frame rate, a split tile never above it, a picture only ever scaled down from the camera, and never an
// odd side, at which the phone's browser leaves its hardware encoder.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const encodingUrl = new URL("../../app/js/multivista/live-encoding.js", import.meta.url);
const tuningStub = "export const tunedNumber = key => globalThis.liveTuning?.[key] ?? null;";
const { liveEncoding, liveNumbers } = await import(
  "data:text/javascript," +
    encodeURIComponent(
      readFileSync(encodingUrl, "utf8").replace(
        '"../state/tuning.js"',
        '"data:text/javascript,' + encodeURIComponent(tuningStub) + '"',
      ),
    )
);
const tuned = (numbers) => {
  globalThis.liveTuning = numbers;
};

test("untuned, a single viewer gets 720p at 15 fps and 1.5 Mbit/s, a split tile 360p at 10 fps and 0.5 Mbit/s", () => {
  tuned(undefined);
  assert.deepEqual(liveNumbers(), { liveHeightPx: 720, liveFrameRate: 15 });
  assert.deepEqual(liveEncoding(false, 1080, 1920), {
    maxBitrate: 1500000,
    maxFramerate: 15,
    scaleResolutionDownBy: 1.5,
  });
  assert.deepEqual(liveEncoding(true, 1080, 1920), { maxBitrate: 500000, maxFramerate: 10, scaleResolutionDownBy: 3 });
});

test("a tuned height and frame rate set the single viewer's picture, with the bits of its pixels a second", () => {
  tuned({ liveHeightPx: 480, liveFrameRate: 8 });
  assert.deepEqual(liveNumbers(), { liveHeightPx: 480, liveFrameRate: 8 });
  assert.deepEqual(liveEncoding(false, 1080, 1920), {
    maxBitrate: 355556,
    maxFramerate: 8,
    scaleResolutionDownBy: 1080 / 476,
  });
  tuned({ liveHeightPx: 1080, liveFrameRate: 30 });
  assert.equal(liveEncoding(false, 1080, 1920).maxBitrate, 6750000);
  tuned(undefined);
});

test("a split tile keeps its smaller preset and never goes above the tuned numbers", () => {
  tuned({ liveHeightPx: 1080, liveFrameRate: 30 });
  assert.deepEqual(liveEncoding(true, 1080, 1920), { maxBitrate: 500000, maxFramerate: 10, scaleResolutionDownBy: 3 });
  tuned({ liveHeightPx: 480, liveFrameRate: 5 });
  assert.deepEqual(liveEncoding(true, 1080, 1920), { maxBitrate: 250000, maxFramerate: 5, scaleResolutionDownBy: 3 });
  tuned(undefined);
});

test("a camera smaller than the asked height is sent as it is, never scaled up", () => {
  tuned({ liveHeightPx: 1080 });
  assert.equal(liveEncoding(false, 720, 1280).scaleResolutionDownBy, 1);
  assert.equal(liveEncoding(false, 720, 1280).maxFramerate, 15, "an untuned frame rate stays the preset's");
  tuned(undefined);
});

// The sides as the browser makes them from a scale, cut to whole numbers.
const sentSides = (sidePx, longPx, { scaleResolutionDownBy: scale }) => [
  Math.trunc(longPx / scale),
  Math.trunc(sidePx / scale),
];

test("a height that would give an odd side is lowered to the nearest one with two even sides", () => {
  tuned({ liveHeightPx: 480 });
  assert.deepEqual(sentSides(1080, 1920, liveEncoding(false, 1080, 1920)), [846, 476], "not 853x480");
  tuned({ liveHeightPx: 432 });
  assert.deepEqual(sentSides(1080, 1920, liveEncoding(false, 1080, 1920)), [768, 432], "an even size stays");
  tuned(undefined);
  assert.deepEqual(sentSides(1080, 1920, liveEncoding(false, 1080, 1920)), [1280, 720]);
  assert.deepEqual(sentSides(1080, 1920, liveEncoding(true, 1080, 1920)), [640, 360]);
  for (const [sidePx, longPx] of [
    [1080, 2336],
    [1440, 2560],
    [720, 1280],
    [1088, 1920],
  ]) {
    for (const liveHeightPx of [360, 432, 480, 540, 600, 720, 1080]) {
      tuned({ liveHeightPx });
      const sides = sentSides(sidePx, longPx, liveEncoding(false, sidePx, longPx));
      assert.ok(
        sides.every((side) => side % 2 === 0),
        `${longPx}x${sidePx} at ${liveHeightPx}: ${sides.join("x")}`,
      );
      const asked = Math.min(liveHeightPx, sidePx);
      assert.ok(sides[1] <= asked && sides[1] > asked - 40, `${sides[1]} near ${asked}`);
    }
  }
  tuned(undefined);
});
