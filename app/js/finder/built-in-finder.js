// Built-in bird finder loading and inference.
import { localizedError } from "../i18n/i18n.js";
import { BUILT_IN_ON_PAGE, DISPATCH_DELAY_MS, IS_MULTIVISTA } from "../core/env.js";
import { IS_IOS } from "../core/device.js";
import { loadScript, sleep, withTimeout, yieldToPage } from "../core/timing.js";
import { takeModelTurn } from "../core/model-turns.js";
import { median } from "../core/geometry.js";
import { log } from "../core/log.js";
import { loadTf, prepareTf } from "../core/tf-backend.js";
import { fetchModelFiles } from "../core/fetch-progress.js";
import { watching } from "../state/activity.js";
import { lookCanvas, resizeLookCanvasHeight, resizeLookCanvasWidth } from "../camera/look-frames.js";
import { noteDuration } from "../motion/frame-reader.js";
import { configureFinderDetect, finder, noteFinderId, noteFinderName, recoverStalledFinder } from "./finder.js";
import { compileInSteps } from "./stepped-compile.js";
export let builtInWorker;
export function initBuiltInWorkerState() {
  builtInWorker = {
    enabled:
      (IS_IOS
        ? !IS_MULTIVISTA && typeof globalThis.WebGL2RenderingContext === "function"
        : !/Apple Computer/.test(navigator.vendor || "")) &&
      !BUILT_IN_ON_PAGE &&
      typeof Worker === "function" &&
      typeof OffscreenCanvas === "function" &&
      typeof createImageBitmap === "function",
    failureCount: 0,
  };
}
// Run the basic finder in a worker where WebGL 2 is supported and the browser permits it.
// GPU dispatch can block camera delivery on the page. The worker checks WebGL before taking the model.
// Limit the iOS trial to the public app. Apple desktop and paired iOS keep the original page path.
// Fall back to the page if worker preparation fails or two looks fail; see recoverStalledFinder.
// reportBuiltInFinderTiming logs the selected path in diagnostic mode.
// onPrepareProgress(fraction) follows the page path's compile once the files are here (see stepped-compile.js).
export async function loadBuiltInFinder(onDownloadProgress, skipBasic, onPrepareProgress) {
  let modelFiles = await downloadBuiltInModel(onDownloadProgress);
  if (skipBasic?.()) return null;
  // The download goes on beside other work; the preparation waits until no other model is being prepared.
  const release = await takeModelTurn();
  try {
    if (skipBasic?.()) return null;
    if (builtInWorker.enabled) {
      try {
        return await createBuiltInFinderInWorker(modelFiles, skipBasic);
      } catch (error) {
        builtInWorker.enabled = false;
        log(`basic finder: the worker failed to start (${(error && error.message) || error})`);
        if (skipBasic?.()) return null;
        // A failed startup check leaves the model on the page. Only a failure after transfer requires another read.
        if (Object.values(modelFiles).some((bytes) => !bytes.byteLength)) {
          modelFiles = await downloadBuiltInModel(onDownloadProgress);
          if (skipBasic?.()) return null;
        }
      }
    }
    return await createBuiltInFinderOnPage(modelFiles, skipBasic, onPrepareProgress);
  } finally {
    release();
  }
}
// The basic finder's model description; tf.js reads the weight files it lists from the same folder. Phones keep a
// file of models/coco/ by its name, so new weights take a folder of their own (the same path as in the worker).
const BUILT_IN_MODEL_URL = "models/coco/round34/model.json";
// The page downloads the model itself, so the status line can show a first download's progress, and hands the bytes
// to tf.js (see readFrom). Returns every file's bytes by its absolute URL, under the page's base address: the app's
// folder, also when the site serves the page at its root.
async function downloadBuiltInModel(onDownloadProgress) {
  const modelUrl = new URL(BUILT_IN_MODEL_URL, document.baseURI).href;
  // The small description is not shown: the files it lists, and so the total, are known only once it is read.
  const [description] = await fetchModelFiles([modelUrl]);
  const weightUrls = JSON.parse(new TextDecoder().decode(description))
    .weightsManifest.flatMap((group) => group.paths)
    .map((path) => new URL(path, modelUrl).href);
  const weightFiles = await fetchModelFiles(weightUrls, onDownloadProgress);
  return Object.fromEntries([[modelUrl, description], ...weightUrls.map((url, index) => [url, weightFiles[index]])]);
}
// tf.js asks for the model's files by URL and gets the bytes the page downloaded, as in coco-ssd-worker.js.
function readFrom(modelFiles) {
  return async (url, requestInit) => {
    const bytes = modelFiles[new URL(url, document.baseURI).href];
    return bytes ? new Response(bytes) : fetch(url, requestInit);
  };
}
// The worker receives a 480x480 ImageBitmap of the lookAtRegion frame, matching createBuiltInFinderOnPage.
// It returns COCO-SSD {bbox, class, score} boxes in image pixels, including people and pets for the privacy guard.
// Timeouts, recoverStalledFinder and the 4K guard work on both paths; lost worker messages report GPU context loss.
// modelFiles (from downloadBuiltInModel) move to the worker.
function createBuiltInFinderInWorker(modelFiles, skipBasic) {
  return new Promise((resolve, reject) => {
    let worker;
    try {
      worker = new Worker("coco-ssd-worker.js");
    } catch (error) {
      reject(error);
      return;
    }
    const inputCanvas = document.createElement("canvas");
    inputCanvas.width = inputCanvas.height = 480;
    const inputContext = inputCanvas.getContext("2d");
    const pendingRequests = new Map();
    let releaseError = null,
      requestSerial = 0,
      failureCount = 0;
    const rejectPendingRequests = (failure) => {
      for (const pendingRequest of pendingRequests.values()) pendingRequest.rej(failure);
      pendingRequests.clear();
    };
    const sendRequest = (message, transferables) =>
      new Promise((resolveRequest, rejectRequest) => {
        const id = ++requestSerial;
        try {
          // Bitmap capture can finish after release. A terminated worker never replies.
          if (releaseError) throw releaseError;
          pendingRequests.set(id, { res: resolveRequest, rej: rejectRequest });
          worker.postMessage({ ...message, id }, transferables || []);
        } catch (error) {
          pendingRequests.delete(id);
          message.bmp?.close();
          rejectRequest(error);
        }
      });
    // (after the look that noticed it ends)
    const noteStalledFinder = (reason, detail) => setTimeout(() => recoverStalledFinder(workerFinder, reason, detail));
    const workerFinder = {
      id: "basic",
      name: "Rápido",
      inWorker: true,
      gpuLost: false,
      ready: false,
      gl: "-",
      backend: "-",
      detect(image, maximumDetections = 20, minimumScore = 0.5) {
        if (releaseError) return Promise.reject(releaseError);
        const widthPx = image.videoWidth || image.width,
          heightPx = image.videoHeight || image.height,
          scaleX = widthPx / 480,
          scaleY = heightPx / 480;
        let source = image;
        // (the copy is made right here)
        if (widthPx !== 480 || heightPx !== 480) {
          inputContext.drawImage(image, 0, 0, 480, 480);
          source = inputCanvas;
        }
        return createImageBitmap(source)
          .then((bitmap) =>
            sendRequest(
              { type: "detect", bmp: bitmap, max: maximumDetections, min: minimumScore, delayMs: DISPATCH_DELAY_MS },
              [bitmap],
            ),
          )
          .then(
            (lookResult) => {
              failureCount = 0;
              noteDuration(builtInFinderTimings.worker, lookResult.ms);
              return lookResult.ps.map((detection) => ({
                ...detection,
                bbox: [
                  detection.bbox[0] * scaleX,
                  detection.bbox[1] * scaleY,
                  detection.bbox[2] * scaleX,
                  detection.bbox[3] * scaleY,
                ],
              }));
            },
            (error) => {
              // a lost graphics chip, or 3 failed looks in a row: prepared again (once, then on the page)
              if (workerFinder.gpuLost) noteStalledFinder("gpu-lost");
              else if (workerFinder.ready && ++failureCount >= 3) {
                failureCount = 0;
                noteStalledFinder("worker-failed", (error && error.message) || error);
              }
              throw error;
            },
          );
      },
      release() {
        if (releaseError) return;
        releaseError = localizedError("error.finderChanged");
        rejectPendingRequests(releaseError);
        worker.terminate();
      },
    };
    worker.onmessage = (inputEvent) => {
      const reply = inputEvent.data;
      if (reply.type === "lost") {
        workerFinder.gpuLost = true;
        rejectPendingRequests(localizedError("error.noGpu"));
        if (workerFinder.ready) noteStalledFinder("gpu-lost");
        return;
      }
      const pendingRequest = pendingRequests.get(reply.id);
      if (!pendingRequest) return;
      pendingRequests.delete(reply.id);
      if (reply.ok) pendingRequest.res(reply);
      else {
        if (reply.gpuLost) workerFinder.gpuLost = true;
        pendingRequest.rej(new Error(reply.error));
      }
    };
    worker.onerror = (inputEvent) => {
      if (inputEvent.preventDefault) inputEvent.preventDefault();
      rejectPendingRequests(
        inputEvent.message ? new Error(inputEvent.message) : localizedError("error.finderLoadStopped"),
      );
      if (workerFinder.ready) noteStalledFinder("worker-stopped");
    };
    worker.onmessageerror = () => rejectPendingRequests(localizedError("error.unreadableMessage"));
    // A silent iOS worker may never reject its first request. Bound setup like a stalled look.
    const startupLimit = IS_IOS && !IS_MULTIVISTA ? 3000 : 60000;
    const timeoutTimer = setTimeout(() => {
      workerFinder.release();
      reject(localizedError("error.prepareTimeout"));
    }, startupLimit);
    sendRequest({ type: "prepare" })
      .then(async () => {
        // Recheck before handing off the weights. A finished download can skip the basic model entirely.
        if (skipBasic?.()) {
          clearTimeout(timeoutTimer);
          workerFinder.release();
          resolve(null);
          return;
        }
        const loadResult = await sendRequest(
          { type: "load", files: modelFiles },
          Object.values(modelFiles).map((bytes) => bytes.buffer),
        );
        workerFinder.backend = loadResult.backend;
        workerFinder.gl = loadResult.gl + (loadResult.fences ? " with fences" : " without fences");
        // one look the way they will come (a picture of the page, sent): if that can't work here, the page path now
        resizeLookCanvasWidth(resizeLookCanvasHeight(64));
        // warm-up
        await withTimeout(workerFinder.detect(lookCanvas), Math.min(30000, startupLimit));
        clearTimeout(timeoutTimer);
        workerFinder.ready = true;
        resolve(workerFinder);
      })
      .catch((error) => {
        clearTimeout(timeoutTimer);
        workerFinder.release();
        reject(error);
      });
  });
}
// About this many GPU programs make the basic finder's first runs on WebGL 2 (counted in Chromium). Only the progress
// line uses it.
const BUILT_IN_PROGRAM_COUNT = 265;
// Use the page finder when worker inference is unavailable or disabled for the browser.
async function createBuiltInFinderOnPage(modelFiles, skipBasic, onPrepareProgress) {
  await loadTf();
  if (skipBasic?.()) return null;
  // Read COCO-SSD results asynchronously through lib/coco-ssd-async-v2.min.js (data rather than dataSync).
  // Keeping the page thread free while the GPU runs prevents camera frame delivery from stalling.
  if (!window.cocoSsd) await loadScript("lib/coco-ssd-async-v2.min.js");
  if (skipBasic?.()) return null;
  await prepareTf();
  if (skipBasic?.()) return null;
  const loadModel = () =>
    cocoSsd.load({
      base: "lite_mobilenet_v2",
      modelUrl: tf.io.http(BUILT_IN_MODEL_URL, { fetchFunc: readFrom(modelFiles) }),
    });
  // cocoSsd.load runs the model once, and the warm-up below looks at a 480 px picture: their programs are compiled in
  // steps first, so the page keeps answering taps. While watching, the species list may be using tf.js on the page,
  // which compile-only mode would leave without results: a finder prepared again then (a lost GPU) loads as before.
  const pageFinder = watching
    ? await loadModel()
    : await compileInSteps(
        tf,
        async () => {
          const loaded = await loadModel();
          if (skipBasic?.()) return loaded;
          const picture = document.createElement("canvas");
          picture.width = picture.height = 480;
          await loaded.detect(picture);
          return loaded;
        },
        { onProgress: onPrepareProgress, expectedCount: BUILT_IN_PROGRAM_COUNT, yieldToPage, sleep },
      );
  if (skipBasic?.()) {
    pageFinder.dispose?.();
    return null;
  }
  // Use a fixed 480x480 input (internally resized to 300x300) so changing crops do not accumulate
  // TensorFlow GPU textures and compiled shaders for many input sizes.
  const inputCanvas = document.createElement("canvas");
  inputCanvas.width = inputCanvas.height = 480;
  const inputContext = inputCanvas.getContext("2d");
  const detectImage = pageFinder.detect.bind(pageFinder);
  // the picture is read by the model right away, before any await
  const runLook = (source, argumentsList) => {
    const rawLookPromise =
      (source.videoWidth || source.width) === 480 && (source.videoHeight || source.height) === 480
        ? detectImage(source, ...argumentsList)
        : (inputContext.drawImage(source, 0, 0, 480, 480), detectImage(inputCanvas, ...argumentsList));
    // ?diag&dispatchDelayMs=N simulates a blocked dispatch.
    if (DISPATCH_DELAY_MS) {
      const dispatchStartedAt = performance.now();
      while (performance.now() - dispatchStartedAt < DISPATCH_DELAY_MS);
    }
    return rawLookPromise;
  };
  // Serialize looks because photo identification, device checks and idle rechecks share this finder.
  // Queued looks retain their input frame. Release the queue after 30 seconds if a lost GPU leaves a look pending;
  // recovery then creates a new finder and queue.
  let lookQueuePromise = Promise.resolve(),
    queuedLookCount = 0;
  configureFinderDetect(pageFinder, (image, ...argumentsList) => {
    const widthPx = image.videoWidth || image.width,
      heightPx = image.videoHeight || image.height,
      scaleX = widthPx / 480,
      scaleY = heightPx / 480;
    let lookPromise;
    if (!queuedLookCount) {
      try {
        lookPromise = Promise.resolve(runLook(image, argumentsList));
      } catch (error) {
        lookPromise = Promise.reject(error);
      }
    } else {
      const frameCopy = document.createElement("canvas");
      frameCopy.width = frameCopy.height = 480;
      frameCopy.getContext("2d").drawImage(image, 0, 0, 480, 480);
      lookPromise = lookQueuePromise.then(() => runLook(frameCopy, argumentsList));
    }
    queuedLookCount++;
    const lookSettledPromise = lookPromise
      .catch(() => {})
      .finally(() => {
        queuedLookCount--;
      });
    lookQueuePromise = withTimeout(lookSettledPromise, 30000).catch(() => {});
    return lookPromise.then((detections) =>
      detections.map((detection) => ({
        ...detection,
        bbox: [
          detection.bbox[0] * scaleX,
          detection.bbox[1] * scaleY,
          detection.bbox[2] * scaleX,
          detection.bbox[3] * scaleY,
        ],
      })),
    );
  });
  resizeLookCanvasWidth(resizeLookCanvasHeight(64));
  // warm-up
  await withTimeout(pageFinder.detect(lookCanvas), 30000);
  noteFinderId(pageFinder);
  noteFinderName(pageFinder);
  return pageFinder;
}
// Record basic-finder page, worker and round-trip timing samples for diagnostic reports.
export const builtInFinderTimings = { page: [], worker: [], roundTrip: [], n: 0, startedAt: 0, reportedAt: 0 };
// In diagnostic mode, report built-in finder timing after about 25 seconds and every ten minutes. Page time covers
// cropping and GPU dispatch; worker time covers inference; round-trip time covers the whole look. Report medians
// and maxima since the previous line.
export function reportBuiltInFinderTiming() {
  if (!IS_MULTIVISTA || !watching || !finder || finder.inputSize) return;
  if (
    Date.now() - (builtInFinderTimings.reportedAt || builtInFinderTimings.startedAt) <
      (builtInFinderTimings.reportedAt ? 600e3 : 25e3) ||
    !builtInFinderTimings.roundTrip.length
  )
    return;
  builtInFinderTimings.reportedAt = Date.now();
  const medianDurationMs = (durationsMs) => Math.round(median(durationsMs.map((durationMs) => durationMs + 1e-3)) || 0),
    maximumDurationMs = (durationsMs) => Math.round(Math.max(...durationsMs));
  log(
    `basic finder: ${finder.inWorker ? "in worker" : "on the page"} · page ${medianDurationMs(
      builtInFinderTimings.page,
    )} ms (max ${maximumDurationMs(builtInFinderTimings.page)})` +
      (finder.inWorker && builtInFinderTimings.worker.length
        ? ` · worker ${medianDurationMs(
            builtInFinderTimings.worker,
          )} ms (max ${maximumDurationMs(builtInFinderTimings.worker)})`
        : "") +
      ` · round trip ${medianDurationMs(builtInFinderTimings.roundTrip)} ms (max ${maximumDurationMs(
        builtInFinderTimings.roundTrip,
      )}) · ${builtInFinderTimings.n} looks`,
  );
  builtInFinderTimings.page = [];
  builtInFinderTimings.worker = [];
  builtInFinderTimings.roundTrip = [];
  builtInFinderTimings.n = 0;
}
export function appendBuiltInTiming(target, item) {
  return target.push(item);
}
export function countBuiltInLook() {
  return builtInFinderTimings.n++;
}
export function disableBuiltInWorker() {
  return (builtInWorker.enabled = false);
}
export function dropOldestBuiltInTiming(target) {
  return target.shift();
}
export function noteBuiltInReportedAt() {
  return (builtInFinderTimings.reportedAt = 0);
}
export function noteBuiltInStartedAt() {
  return (builtInFinderTimings.startedAt = Date.now());
}
export function noteBuiltInWorkerFailure() {
  return ++builtInWorker.failureCount;
}
export function resetBuiltInLookCount() {
  return (builtInFinderTimings.n = 0);
}
export function resetBuiltInPageSamples() {
  return (builtInFinderTimings.page = []);
}
export function resetBuiltInRoundTripSamples() {
  return (builtInFinderTimings.roundTrip = []);
}
export function resetBuiltInWorkerSamples() {
  return (builtInFinderTimings.worker = []);
}
