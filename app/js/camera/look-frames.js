// Frames retained during a camera look.
import { noteStepIfSlow } from "../core/steps.js";
import { frameHeight, frameSource, frameWidth } from "./frame.js";
export const lookCanvas = document.createElement("canvas"),
  lookContext = lookCanvas.getContext("2d", { willReadFrequently: true });
const keptFrames = [];
let frameSerial = 0;
// Retain the detection frame so photos and species crops use the bird position the finder saw. Reuse two full-frame
// buffers, or one above 2.5 MP, to bound memory; Full HD copies use about 8 MB and 1-2 ms each. Each box retains
// its buffer and generation; frameOf returns that frame until it is reused, then falls back to the live picture.
export function keepFrame() {
  const startedAt = performance.now(),
    frameWidthPx = frameWidth(),
    frameHeightPx = frameHeight(),
    bufferIndex = frameSerial++ % (frameWidthPx * frameHeightPx > 2.5e6 ? 1 : 2);
  const frameBuffer =
    keptFrames[bufferIndex] || (keptFrames[bufferIndex] = { cv: document.createElement("canvas"), n: 0 });
  if (frameBuffer.cv.width !== frameWidthPx || frameBuffer.cv.height !== frameHeightPx) {
    frameBuffer.cv.width = frameWidthPx;
    frameBuffer.cv.height = frameHeightPx;
  }
  frameBuffer.cv.getContext("2d").drawImage(frameSource(), 0, 0, frameWidthPx, frameHeightPx);
  frameBuffer.n = frameSerial;
  noteStepIfSlow("copy", startedAt);
  return { c: frameBuffer, n: frameBuffer.n };
}
export function frameOf(detectionBox) {
  return detectionBox && detectionBox.frame && detectionBox.frame.c.n === detectionBox.frame.n
    ? detectionBox.frame.c.cv
    : frameSource();
}

export function resizeLookCanvasHeight(value) {
  return (lookCanvas.height = value);
}
export function resizeLookCanvasWidth(value) {
  return (lookCanvas.width = value);
}
