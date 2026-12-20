// A turn of the picture is noted for the standby recorders, and the turned copy is freed once the image is upright.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const { document } = installBrowserFixture();
const canvases = [];
document.createElement = () => {
  const canvas = {
    width: 300,
    height: 150,
    getContext: () => ({ setTransform() {}, rotate() {}, drawImage() {} }),
  };
  canvases.push(canvas);
  return canvas;
};
globalThis.screen = { orientation: { angle: 90 } };
globalThis.testVideo = { videoWidth: 1920, videoHeight: 1080, clientWidth: 390, clientHeight: 669 };
const mocks = {
  "../core/log.js": "export const log = () => {};",
  "./camera.js": "export const cameraVideo = globalThis.testVideo, applyCameraPreviewTransform = () => {};",
  "./zone.js": "export const syncZoneWithOrientation = () => {};",
  "../motion/motion.js": "export const resetMotionBackground = () => {};",
  "../detection/bird-track.js": "export const resetWeakHits = () => {};",
  "../recording/recorder.js": "export const finishVisit = () => {};",
  "../screens/watch-overlay.js": "export const drawOverlay = () => {};",
};
const url = new URL("../../app/js/camera/frame.js", import.meta.url);
const source = readFileSync(url, "utf8").replace(/(from\s+")([^"]+)"/g, (_, prefix, path) => {
  const mock = mocks[path];
  return prefix + (mock ? "data:text/javascript," + encodeURIComponent(mock) : new URL(path, url).href) + '"';
});
const frame = await import(
  "data:text/javascript," +
    encodeURIComponent(source + "\nexport function holdDevice(angle) { deviceAngle = angle; gravitySign = 1; }")
);
// frame.js runs after its imports, so its turned copy is the last canvas made while it loads
const turnedCopy = canvases.at(-1);
const rotationChange = await import("../../app/js/camera/rotation-change.js");

test("a turn is noted, and the turned copy is emptied when the image is upright again", (t) => {
  t.after(() => rotationChange.forgetRotationChange());
  frame.holdDevice(0);
  frame.checkRotation();
  assert.equal(frame.rotation, 90);
  assert.equal(rotationChange.isRotationSettling(), true);
  assert.equal(frame.frameSource(), turnedCopy);
  assert.deepEqual([turnedCopy.width, turnedCopy.height], [1080, 1920]);
  rotationChange.forgetRotationChange();
  frame.holdDevice(90);
  frame.checkRotation();
  assert.equal(frame.rotation, 0);
  assert.equal(rotationChange.isRotationSettling(), true);
  assert.equal(frame.frameSource(), globalThis.testVideo);
  assert.deepEqual([turnedCopy.width, turnedCopy.height], [0, 0]);
});
