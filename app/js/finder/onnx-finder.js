// ONNX bird finder loading and inference.
import { localizedError } from "../i18n/i18n.js";
import { debugEnabled } from "../core/flags.js";
import { IS_MULTIVISTA } from "../core/env.js";
import { log } from "../core/log.js";
import { takeModelTurn } from "../core/model-turns.js";
import { lookCanvas } from "../camera/look-frames.js";
import { cameraLoadForLook } from "../multivista/live-view.js";
import { monitorPage } from "../multivista/page-life.js";
import { noteLookMs, recoverStalledFinder } from "./finder.js";

// Each runtime owns its WebAssembly memory for its whole lifetime. A failed threaded
// session needs a fresh worker, including when initialization or a child worker stalls.
function openFinderWorker(threads, bytes, inputSize, isWatchingFinder) {
  const worker = new Worker("finder-worker.js");
  const pending = new Map();
  let serial = 0;
  let failure = null;
  let stopMonitor;

  function stop(error) {
    if (failure) return;
    failure = error;
    stopMonitor?.();
    worker.terminate();
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    pending.clear();
  }

  worker.onerror = (event) => {
    event.preventDefault?.();
    stop(event.message ? new Error(event.message) : localizedError("error.finderStopped"));
  };
  worker.onmessageerror = () => stop(localizedError("error.finderStopped"));
  worker.onmessage = ({ data }) => {
    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);
    clearTimeout(request.timer);
    if (data.ok && threads === 2 && data.threads !== 2) request.reject(new Error("Unexpected finder runtime"));
    else if (data.ok) request.resolve(data);
    else request.reject(new Error(data.error));
  };

  function send(message, buffer, timeoutMs) {
    if (failure) return Promise.reject(failure);
    return new Promise((resolve, reject) => {
      const id = ++serial;
      const timer = timeoutMs && setTimeout(() => stop(localizedError("error.prepareTimeout")), timeoutMs);
      pending.set(id, { resolve, reject, timer });
      // Keep the original bytes and the exact in-flight pixels available for one retry.
      // Single-thread inference keeps its zero-copy transfers.
      try {
        worker.postMessage({ ...message, id }, threads === 2 ? [] : [buffer]);
      } catch (error) {
        stop(error);
      }
    });
  }

  const loaded = send({ type: "load", bytes, inputSize, threads }, bytes, threads === 2 ? 20000 : 120000).catch(
    (error) => {
      stop(error);
      throw error;
    },
  );
  if (isWatchingFinder && IS_MULTIVISTA && debugEnabled !== false && !failure) stopMonitor = monitorPage(worker);
  return {
    threads,
    stop,
    loaded,
    stopped: () => !!failure,
    detect: (message) => send(message, message.px, threads === 2 ? 5000 : 0),
  };
}

// isWatchingFinder is false for the separate visit-confirmation finder. An abort of signal during the load ends its
// worker at once, which frees the memory the load was building up, and the call fails with the signal's reason.
export async function createOnnxFinder(finderEntry, bytes, isWatchingFinder = true, signal = null) {
  const inputSizePx = finderEntry.inputSize;
  const inputCanvas = document.createElement("canvas");
  inputCanvas.width = inputCanvas.height = inputSizePx;
  const inputContext = inputCanvas.getContext("2d", { willReadFrequently: true });
  let current;
  let released = false;

  function singleThread(previous, error) {
    if (released || previous?.threads === 1) throw error;
    // Concurrent failures share one replacement. Late replies cannot cross worker boundaries.
    if (current === previous) {
      previous?.stop(error);
      current = openFinderWorker(1, bytes, inputSizePx, isWatchingFinder);
    }
    return current;
  }

  function recover(error) {
    if (!released) {
      released = true;
      current.stop(error);
      bytes = null;
      if (isWatchingFinder) recoverStalledFinder(onnxFinder, "worker-stopped");
    }
    throw error;
  }

  async function look(active, message) {
    try {
      await active.loaded;
      return await active.detect(message);
    } catch (error) {
      if (released) throw error;
      if (active.threads === 1) {
        if (active.stopped()) recover(error);
        throw error;
      }
      let fallback;
      try {
        fallback = singleThread(active, error);
      } catch (startError) {
        recover(startError);
      }
      return look(fallback, message);
    }
  }

  // WebKit runs the threaded WebAssembly build about three times slower than the single-thread build, so two
  // threads are used only in Chromium, the one engine that exposes navigator.userAgentData.
  const twoThreads =
    globalThis.crossOriginIsolated === true &&
    typeof SharedArrayBuffer === "function" &&
    globalThis.navigator?.userAgentData !== undefined;
  // Browsers before AbortSignal.reason abort with none.
  const abortReason = () => signal.reason ?? localizedError("error.finderChanged");
  const abortLoad = () => {
    released = true;
    bytes = null;
    current?.stop(abortReason());
  };
  let ready;
  // The load waits until no other model is being prepared (core/model-turns.js); an abort ends that wait too.
  const release = await takeModelTurn(signal).catch(() => {
    throw abortReason();
  });
  try {
    if (signal?.aborted) throw abortReason();
    signal?.addEventListener("abort", abortLoad);
    try {
      current = openFinderWorker(twoThreads ? 2 : 1, bytes, inputSizePx, isWatchingFinder);
      ready = await current.loaded;
    } catch (error) {
      if (!twoThreads) throw error;
      ready = await singleThread(current, error).loaded;
    }
  } catch (error) {
    current?.stop(error);
    throw error;
  } finally {
    signal?.removeEventListener("abort", abortLoad);
    release();
  }
  if (isWatchingFinder) noteLookMs(ready.ms);
  const onnxFinder = {
    id: finderEntry.id,
    name: finderEntry.name,
    inputSize: inputSizePx,
    acceptsImageData: true,
    birdThreshold: +finderEntry.birdThreshold || 0,
    ms: ready.ms,
    get threads() {
      return current.threads;
    },
    async detect(image, maximumDetections = 20, minimumScore = 0.5) {
      if (released) throw localizedError("error.finderChanged");
      // Snapshot before the asynchronous call. A visit can end while the worker is busy.
      const cameraLoad = debugEnabled && IS_MULTIVISTA ? cameraLoadForLook() : null;
      const prepStartedAt = cameraLoad ? performance.now() : 0;
      const widthPx = image.videoWidth || image.width,
        heightPx = image.videoHeight || image.height;
      // The watch loop already drew its crop at model size. Other callers can supply a full photo,
      // a bitmap or a video. Scale those before the only pixel read and keep their original box units.
      const atSize = widthPx === inputSizePx && heightPx === inputSizePx;
      const scaled = atSize && image.getContext?.("2d");
      // A tracked crop has already been read for comparison. Transfer those very same bytes.
      const supplied = atSize && image.data instanceof Uint8ClampedArray && image.data;
      if (!scaled && !supplied) inputContext.drawImage(image, 0, 0, inputSizePx, inputSizePx);
      const pixels = supplied || (scaled || inputContext).getImageData(0, 0, inputSizePx, inputSizePx).data;
      const source = cameraLoad && (image === lookCanvas ? "watch" : supplied ? "pixels" : "other");
      const preparedAt = performance.now();
      const message = {
        type: "detect",
        queuedAt: performance.timeOrigin + preparedAt,
        px: pixels.buffer,
        width: widthPx,
        height: heightPx,
        min: minimumScore,
        max: maximumDetections,
      };
      const result = await look(current, message);
      if (IS_MULTIVISTA && cameraLoad)
        log(
          `finder ${finderEntry.id} look: inference ${result.inferenceMs} ms, queue ${result.queueMs} ms` +
            (result.threads ? `, threads ${result.threads}` : "") +
            `, input ${source}, prep ${Math.round(preparedAt - prepStartedAt)} ms, ${cameraLoad}`,
        );
      return result.boxes;
    },
    release() {
      released = true;
      bytes = null;
      current.stop(localizedError("error.finderChanged"));
    },
  };
  return onnxFinder;
}
