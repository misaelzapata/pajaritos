// Small frame reads for motion analysis.
import { IS_MULTIVISTA, READ_DELAY_MS, READ_ON_PAGE } from "../core/env.js";
import { IS_IOS } from "../core/device.js";
import { median } from "../core/geometry.js";
import { noteStepIfSlow } from "../core/steps.js";
import { log } from "../core/log.js";
import { watching } from "../state/activity.js";
import { cameraStream } from "../camera/camera.js";
import { frameSource } from "../camera/frame.js";
import { appendBuiltInTiming, dropOldestBuiltInTiming } from "../finder/built-in-finder.js";
const motionCanvas = document.createElement("canvas");
// Motion readback uses a 64x48 worker image where supported, keeping GPU readback off the recording thread.
// Unscaled createImageBitmap avoids a full-frame CPU copy; unsupported workers fall back to page reads.
// reportMotionReaderTiming reports the page and worker costs.
export function initMotionCanvas() {
  motionCanvas.width = 64;
  motionCanvas.height = 48;
}
const motionContext = motionCanvas.getContext("2d", { willReadFrequently: true });
export let motionFrameReader;
export function initMotionFrameReaderState() {
  motionFrameReader = {
    enabled:
      !IS_IOS &&
      !READ_ON_PAGE &&
      typeof Worker === "function" &&
      typeof createImageBitmap === "function" &&
      typeof OffscreenCanvas === "function",
    w: null,
    n: 0,
    pendingRequest: null,
    busy: false,
    failureCount: 0,
    ready: false,
    page: [],
    worker: [],
    roundTrip: [],
    reportedAt: 0,
  };
}
export function noteDuration(durationsMs, durationMs) {
  appendBuiltInTiming(durationsMs, durationMs);
  if (durationsMs.length > 300) dropOldestBuiltInTiming(durationsMs);
}
// Read on the page when a motion worker is unavailable.
export function readMotionFrameOnPage() {
  const readStartedAt = performance.now();
  motionContext.drawImage(frameSource(), 0, 0, 64, 48);
  const pixels = motionContext.getImageData(0, 0, 64, 48).data;
  if (READ_DELAY_MS) {
    const delayStartedAt = performance.now();
    while (performance.now() - delayStartedAt < READ_DELAY_MS);
  }
  noteDuration(motionFrameReader.page, performance.now() - readStartedAt);
  noteStepIfSlow("small frame", readStartedAt);
  return pixels;
}
// hasWorkerFailed disables retries immediately after a worker load failure or crash.
function noteMotionReaderFailure(reason, hasWorkerFailed) {
  if (++motionFrameReader.failureCount < 3 && !hasWorkerFailed) return;
  if (!motionFrameReader.enabled) return;
  motionFrameReader.enabled = false;
  if (motionFrameReader.w) {
    try {
      motionFrameReader.w.terminate();
    } catch (error) {}
    motionFrameReader.w = null;
  }
  log(`motion: the worker failed to read the image (${reason}), reading it on the page`);
}
// The small picture from the worker; null: an error, this tick reads it on the page; false: no answer within a second
// (the graphics chip busy: a read on the page now would wait for it too), this tick is skipped. After 3 failures in a
// row every tick reads it on the page.
export async function readMotionFrame() {
  motionFrameReader.busy = true;
  const readStartedAt = performance.now(),
    requestId = ++motionFrameReader.n,
    sourceStream = cameraStream;
  let timeoutTimer;
  let expired = false;
  const timedOut = {};
  // GPU capture can stop answering while the page sleeps, before a worker receives any request.
  // One deadline bounds both capture and readback; a late bitmap is released instead of reused.
  const deadline = new Promise((resolve) => {
    timeoutTimer = setTimeout(
      () => {
        expired = true;
        if (motionFrameReader.pendingRequest?.n === requestId) motionFrameReader.pendingRequest = null;
        resolve(timedOut);
      },
      motionFrameReader.ready ? 1000 : 5000,
    );
  });
  try {
    if (!motionFrameReader.w) {
      const worker = (motionFrameReader.w = new Worker("motion-worker.js"));
      worker.onmessage = (messageEvent) => {
        const pendingRequest = motionFrameReader.pendingRequest;
        if (pendingRequest && pendingRequest.n === messageEvent.data.n) {
          motionFrameReader.pendingRequest = null;
          pendingRequest.ok(messageEvent.data);
        }
      };
      worker.onerror = (errorEvent) => {
        if (errorEvent.preventDefault) errorEvent.preventDefault();
        const pendingRequest = motionFrameReader.pendingRequest;
        motionFrameReader.pendingRequest = null;
        noteMotionReaderFailure(errorEvent.message || "did not load or stopped", true);
        if (pendingRequest) pendingRequest.ok({ error: "stopped" });
      };
    }
    // (its copy is made right here, on the graphics chip)
    const frameCopyPromise = createImageBitmap(frameSource()).then((bitmap) => {
      if (expired) {
        bitmap.close();
        return null;
      }
      return bitmap;
    });
    const pageDurationMs = performance.now() - readStartedAt;
    noteStepIfSlow("small frame", readStartedAt);
    const bitmap = await Promise.race([frameCopyPromise, deadline]);
    if (bitmap === timedOut) {
      noteMotionReaderFailure("no captured image");
      return motionFrameReader.enabled ? false : null;
    }
    if (!motionFrameReader.w) {
      bitmap.close();
      return null;
    }
    if (sourceStream !== cameraStream) {
      bitmap.close();
      return false;
    }
    const response = await Promise.race([
      new Promise((resolve) => {
        motionFrameReader.pendingRequest = { n: requestId, ok: resolve };
        try {
          motionFrameReader.w.postMessage({ n: requestId, bmp: bitmap, w: 64, h: 48, delayMs: READ_DELAY_MS }, [bitmap]);
        } catch (error) {
          // A rejected transfer leaves the bitmap owned by the page.
          motionFrameReader.pendingRequest = null;
          bitmap.close();
          throw error;
        }
      }),
      deadline,
    ]);
    if (response === timedOut) {
      noteMotionReaderFailure("no answer");
      return motionFrameReader.enabled ? false : null;
    }
    if (response.error || !response.px) {
      noteMotionReaderFailure(response.error || "no image");
      return null;
    }
    motionFrameReader.failureCount = 0;
    motionFrameReader.ready = true;
    noteDuration(motionFrameReader.page, pageDurationMs);
    noteDuration(motionFrameReader.worker, response.ms);
    noteDuration(motionFrameReader.roundTrip, performance.now() - readStartedAt);
    return sourceStream === cameraStream ? new Uint8ClampedArray(response.px) : false;
  } catch (error) {
    noteMotionReaderFailure((error && error.message) || error);
    return null;
  } finally {
    clearTimeout(timeoutTimer);
    expired = true;
    motionFrameReader.busy = false;
  }
}
// In diagnostic mode, report small-frame timing after 100 reads and every ten minutes: median and maximum page,
// worker and round-trip durations from the last 300 reads.
export function reportMotionReaderTiming() {
  if (
    !IS_MULTIVISTA ||
    !watching ||
    (motionFrameReader.reportedAt && Date.now() - motionFrameReader.reportedAt < 600e3)
  )
    return;
  const medianDurationMs = (durationsMs) =>
      durationsMs.length ? Math.round(median(durationsMs.map((durationMs) => durationMs + 1e-3)) || 0) : "-",
    maximumDurationMs = (durationsMs) => (durationsMs.length ? Math.round(Math.max(...durationsMs)) : "-");
  if (motionFrameReader.page.length + motionFrameReader.worker.length < 100) return;
  motionFrameReader.reportedAt = Date.now();
  log(
    `small frame: ${motionFrameReader.enabled ? "in worker" : "on the page"} · page ${medianDurationMs(
      motionFrameReader.page,
    )} ms (max ${maximumDurationMs(motionFrameReader.page)})` +
      (motionFrameReader.worker.length
        ? ` · worker ${medianDurationMs(
            motionFrameReader.worker,
          )} ms (max ${maximumDurationMs(motionFrameReader.worker)}) · round trip ${medianDurationMs(
            motionFrameReader.roundTrip,
          )} ms (max ${maximumDurationMs(motionFrameReader.roundTrip)})`
        : ""),
  );
  motionFrameReader.page = [];
  motionFrameReader.worker = [];
  motionFrameReader.roundTrip = [];
}
