// Species model loading and inference setup.
import { localizedError } from "../i18n/i18n.js";
import { loadScript, withTimeout } from "../core/timing.js";
import { inModelTurn } from "../core/model-turns.js";
import { log } from "../core/log.js";
import { readDescription, readWeights, verifyDescription } from "./regional-package.js";
import { recording, storingCount } from "../state/activity.js";
import { createModelUpdates, holdSpeciesModel } from "./model-update.js";
import { declaredClearConfidence } from "./naming-rule.js";
import { createWorkerRetry } from "./worker-retry.js";
import { createSpeciesLoader } from "./model-loader.js";
import { selectedList } from "./selected-list.js";
import { currentCountry } from "../country/selection.js";
import { regionForCountry } from "./regions.js";
import { forgetLooks } from "./preroll-looks.js";
// speciesModel holds the loaded classifier and its probs and release methods.
// Classification reads the speciesSquare canvas in species/species-model.js.
export let speciesModel = null,
  speciesLabels = null;
export let speciesSquare, speciesSquareContext;
function softmax(logits) {
  let maximumLogit = -Infinity;
  for (let logitIndex = 0; logitIndex < logits.length; logitIndex++)
    if (logits[logitIndex] > maximumLogit) maximumLogit = logits[logitIndex];
  const probabilities = new Float32Array(logits.length);
  let probabilitySum = 0;
  for (let logitIndex = 0; logitIndex < logits.length; logitIndex++)
    probabilitySum += probabilities[logitIndex] = Math.exp(logits[logitIndex] - maximumLogit);
  for (let logitIndex = 0; logitIndex < probabilities.length; logitIndex++) probabilities[logitIndex] /= probabilitySum;
  return probabilities;
}
export let regionalModelError = null;
let loader;
let updates;
export function initSpeciesUpdates() {
  updates = createModelUpdates({
    current: () => speciesModel,
    busy: () => recording || storingCount > 0,
    prepare: (metadata, weights, region, entry) => loadRegionalModel(region, undefined, metadata, weights, entry),
    replace: (previous, next) => loader.replace(previous, next),
  });
  updates.start();
}
export function checkSpeciesUpdate() {
  return updates?.check();
}
export function speciesModelParameter() {
  return "&speciesModel=" + encodeURIComponent(speciesModel?.modelName || "none");
}
function installSpeciesModel(model) {
  if (model && !speciesSquare) {
    speciesSquare = document.createElement("canvas");
    speciesSquareContext = speciesSquare.getContext("2d", { willReadFrequently: true });
  }
  if (model) speciesSquare.width = speciesSquare.height = model.size;
  if (speciesModel !== model) {
    // Preroll predictions contain numeric indexes into the outgoing label list.
    forgetLooks();
    speciesModel?.release();
  }
  const firstLoad = model?.kind === "onnx" && !speciesModel;
  speciesModel = model;
  speciesLabels = model?.labels || null;
  if (firstLoad) checkSpeciesUpdate();
}
export function loadSpeciesModel(onDownloadProgress) {
  const choice = selectedList();
  loader ||= createSpeciesLoader(prepareSpeciesModel, installSpeciesModel);
  return loader.load(choice, onDownloadProgress);
}
export function resetSpeciesModel() {
  regionalModelError = null;
  loader?.reset();
}
async function prepareSpeciesModel(choice, onDownloadProgress, isCurrent) {
  if (!isCurrent()) return null;
  if (choice !== "world") {
    try {
      const region = regionForCountry(currentCountry);
      const description = await readDescription(region);
      if (!isCurrent()) return null;
      const entry = await verifyDescription(region, description);
      if (!isCurrent()) return null;
      const model = await loadRegionalModel(region, onDownloadProgress, description.metadata, null, entry);
      if (isCurrent()) regionalModelError = null;
      return model;
    } catch (error) {
      if (!isCurrent()) return null;
      // A missing file must never trigger a second download or silently name birds from a different list.
      regionalModelError = String(error && (error.message || error)).slice(0, 300);
      log("Regional model did not load: " + regionalModelError);
      throw error;
    }
  }
  const { prepareWorldModel } = await import("./world-model.js");
  return isCurrent() ? inModelTurn(() => prepareWorldModel(() => speciesSquare)) : null;
}
// Each load of the model, in its worker or on the page, is a model preparation and waits for its turn
// (core/model-turns.js).
function createSpeciesWorker(configuration, downloadedFiles) {
  return inModelTurn(() => openSpeciesWorker(configuration, downloadedFiles));
}
function createSpeciesRunnerOnPage(modelBytes, metadata, inputSizePx) {
  return inModelTurn(() => openSpeciesRunnerOnPage(modelBytes, metadata, inputSizePx));
}
// Run species inference in a worker to keep camera frame delivery responsive; transfer only the square RGBA pixels.
// The interface provides requests, termination and inference timing. Reject if worker creation or model loading fails.
// A replacement worker receives verified bytes too. The previous transfer detached the first buffer.
function openSpeciesWorker(configuration, downloadedFiles = {}) {
  return new Promise((resolve, reject) => {
    let worker;
    try {
      worker = new Worker("species-worker.js");
    } catch (error) {
      reject(error);
      return;
    }
    const pendingRequests = new Map();
    let requestSerial = 0;
    const rejectPendingRequests = (failure) => {
      for (const pendingRequest of pendingRequests.values()) pendingRequest.rej(failure);
      pendingRequests.clear();
    };
    const sendRequest = (message, transferables) =>
      new Promise((resolveRequest, rejectRequest) => {
        const id = ++requestSerial;
        pendingRequests.set(id, { res: resolveRequest, rej: rejectRequest });
        worker.postMessage({ ...message, id }, transferables || []);
      });
    worker.onmessage = (inputEvent) => {
      const pendingRequest = pendingRequests.get(inputEvent.data.id);
      if (!pendingRequest) return;
      pendingRequests.delete(inputEvent.data.id);
      if (inputEvent.data.ok) pendingRequest.res(inputEvent.data);
      else pendingRequest.rej(new Error(inputEvent.data.error));
    };
    worker.onerror = (inputEvent) => {
      if (inputEvent.preventDefault) inputEvent.preventDefault();
      rejectPendingRequests(
        inputEvent.message ? new Error(inputEvent.message) : localizedError("error.speciesStopped"),
      );
    };
    worker.onmessageerror = () => rejectPendingRequests(localizedError("error.unreadableMessage"));
    const terminate = () => {
      rejectPendingRequests(localizedError("error.terminated"));
      worker.terminate();
    };
    const timeoutTimer = setTimeout(() => {
      terminate();
      reject(localizedError("error.prepareTimeout"));
    }, 120000);
    sendRequest(
      { type: "load", ...configuration, ...downloadedFiles },
      Object.values(downloadedFiles).map((bytes) => bytes.buffer),
    ).then(
      (loadResult) => {
        clearTimeout(timeoutTimer);
        resolve({ request: sendRequest, terminate, ms: loadResult.ms });
      },
      (error) => {
        clearTimeout(timeoutTimer);
        terminate();
        reject(error);
      },
    );
  });
}
// The same model on the page: only while its worker is down, and never while a visit records.
// Returns px (RGBA of the SxS square) -> the probabilities before the prior weights.
async function openSpeciesRunnerOnPage(modelBytes, metadata, inputSizePx) {
  // Use ONNX Runtime Web 1.18's single-thread build: shared WebAssembly memory can fail on iOS,
  // and the app has no cross-origin isolation for threads.
  if (!window.ort) await loadScript("lib/ort/ort.wasm-core.min.js");
  // The page's base address is the app's folder, also when the site serves the page at its root.
  ort.env.wasm.wasmPaths = new URL("lib/ort/", document.baseURI).href;
  // Keep the single-thread WebAssembly path for iOS compatibility.
  ort.env.wasm.numThreads = 1;
  const session = await ort.InferenceSession.create(modelBytes, { executionProviders: ["wasm"] });
  const inputName = metadata.input.name || session.inputNames[0],
    outputName = metadata.output.name || session.outputNames[0];
  const inputValues = new Float32Array(inputSizePx * inputSizePx * 3);
  // model input: NHWC RGB 0-255; normalization happens inside the model
  const runClassification = async (pixels) => {
    for (let pixelOffset = 0, channelOffset = 0; pixelOffset < pixels.length; pixelOffset += 4) {
      inputValues[channelOffset++] = pixels[pixelOffset];
      inputValues[channelOffset++] = pixels[pixelOffset + 1];
      inputValues[channelOffset++] = pixels[pixelOffset + 2];
    }
    const output = await session.run({
      [inputName]: new ort.Tensor("float32", inputValues, [1, inputSizePx, inputSizePx, 3]),
    });
    return metadata.output.kind === "probs" ? output[outputName].data : softmax(output[outputName].data);
  };
  // warm-up, so the first real bird isn't slow
  const warmup = await runClassification(new Uint8ClampedArray(inputSizePx * inputSizePx * 4));
  if (warmup.length !== metadata.labels.length || !warmup.every(Number.isFinite)) {
    await session.release();
    throw new Error("Species output does not match its labels");
  }
  runClassification.release = () => {
    try {
      session.release();
    } catch (error) {}
  };
  return runClassification;
}
async function loadRegionalModel(region, onDownloadProgress, metadata, replacementBytes, entry) {
  const reloadBytes = () => readWeights(entry);
  let classifyMs = 200;
  const modelUrl = "models/" + metadata.file,
    inputSizePx = metadata.input.size;
  // Weight predictions by this region's observation frequency. Each count belongs to the label at the same index.
  // Rare species need stronger visual evidence to outrank common visitors.
  const priorWeights =
    Array.isArray(metadata.obs) && metadata.obs.length === metadata.labels.length && metadata.prior > 0
      ? Float32Array.from(metadata.obs, (observationCount) => Math.pow((+observationCount || 0) + 1, metadata.prior))
      : null;
  const applyPriorWeights = (probabilities) => {
    if (!priorWeights) return probabilities;
    const weightedProbabilities = new Float32Array(probabilities.length);
    let probabilitySum = 0;
    for (let speciesIndex = 0; speciesIndex < probabilities.length; speciesIndex++) {
      weightedProbabilities[speciesIndex] = probabilities[speciesIndex] * priorWeights[speciesIndex];
      probabilitySum += weightedProbabilities[speciesIndex];
    }
    for (let speciesIndex = 0; speciesIndex < weightedProbabilities.length; speciesIndex++)
      weightedProbabilities[speciesIndex] /= probabilitySum;
    return weightedProbabilities;
  };
  // The worker; when it can't start, or fails on an error or a look that never ends, it is prepared again in the
  // background (worker-retry.js: the loop never waits for it, that look just goes without a species). Meanwhile the
  // model runs on the page (createSpeciesRunnerOnPage), but not while a visit records: there each look would hold the
  // camera and the recorders for a quarter second, so those looks go without a species until the worker is back.
  const configuration = {
    modelUrl: new URL(modelUrl, document.baseURI).href,
    S: inputSizePx,
    labelCount: metadata.labels.length,
    inputName: metadata.input.name || "",
    outputName: metadata.output.name || "",
    probs: metadata.output.kind === "probs",
  };
  // Count the model download here. The worker loads the runtime from its own same-origin URL.
  const modelBytes = replacementBytes || (await readWeights(entry, onDownloadProgress));
  let speciesWorker = null,
    pageRunner = null,
    modelPreparePromise = null,
    isReleased = false;
  try {
    speciesWorker = await createSpeciesWorker(configuration, { modelBytes });
    classifyMs = speciesWorker.ms;
  } catch (error) {
    if (replacementBytes) throw error;
    log(
      "species: the worker failed to start (" +
        ((error && error.message) || error) +
        "), classifying on the page while no visit records",
    );
  }
  if (!speciesWorker) pageRunner = await createSpeciesRunnerOnPage(await reloadBytes(), metadata, inputSizePx);
  const loadedSpeciesModel = {
    kind: "onnx",
    name: region.id,
    region,
    modelName: metadata.name || metadata.file,
    file: metadata.file,
    clearConfidence: declaredClearConfidence(metadata.clear_confidence),
    size: inputSizePx,
    labels: metadata.labels,
    inWorker: !!speciesWorker,
    // this model classifies only in its worker while a visit records (the watch loop skips its looks meanwhile)
    workerOnlyWhileRecording: true,
    obs: Array.isArray(metadata.obs) ? metadata.obs : null,
    taxa: Array.isArray(metadata.taxon_ids) ? metadata.taxon_ids : null,
    async probs() {
      const done = holdSpeciesModel();
      try {
        return await classify();
      } finally {
        done();
      }
    },
    release: cleanup,
  };
  async function classify() {
    if (!speciesWorker && recording) throw new Error("species: no look on the page while a visit records");
    const pixels = speciesSquareContext.getImageData(0, 0, inputSizePx, inputSizePx).data;
    if (speciesWorker) {
      const startedAt = performance.now(),
        requestWorker = speciesWorker;
      try {
        const classificationResult = await withTimeout(
          requestWorker.request({ type: "classify", px: pixels.buffer }, [pixels.buffer]),
          Math.max(8000, 20 * classifyMs),
        );
        classifyMs = classifyMs * 0.8 + (performance.now() - startedAt) * 0.2;
        return applyPriorWeights(classificationResult.p);
      } catch (error) {
        if (speciesWorker === requestWorker && !isReleased) handleFailure(error);
        throw error;
      }
    }
    if (pageRunner) return applyPriorWeights(await pageRunner(pixels));
    throw localizedError(modelPreparePromise ? "error.speciesPreparing" : "error.noSpeciesModel");
  }
  function cleanup() {
    isReleased = true;
    workerRetry.stop();
    document.removeEventListener("visibilitychange", retryWhenShown);
    if (speciesWorker) speciesWorker.terminate();
    speciesWorker = null;
    if (pageRunner && pageRunner.release) pageRunner.release();
    pageRunner = null;
  }
  const workerRetry = createWorkerRetry({
    prepare: async () => createSpeciesWorker(configuration, { modelBytes: await reloadBytes() }),
    onReady: (readyWorker) => {
      speciesWorker = readyWorker;
      classifyMs = readyWorker.ms;
      loadedSpeciesModel.inWorker = true;
      if (pageRunner && pageRunner.release) pageRunner.release();
      pageRunner = null;
      log("species: the worker is ready again, classifying in the background");
    },
    log,
  });
  const retryWhenShown = () => {
    if (document.visibilityState === "visible") workerRetry.pageShown();
  };
  document.addEventListener("visibilitychange", retryWhenShown);
  if (!speciesWorker) workerRetry.failed();
  const handleFailure = (error) => {
    speciesWorker.terminate();
    speciesWorker = null;
    loadedSpeciesModel.inWorker = false;
    log(
      `species: the worker failed (${(error && error.message) || error}), classifying on the page while no visit records`,
    );
    workerRetry.failed();
    if (pageRunner || modelPreparePromise) return;
    modelPreparePromise = reloadBytes()
      .then((bytes) => createSpeciesRunnerOnPage(bytes, metadata, inputSizePx))
      .then((runner) => {
        if (isReleased || speciesWorker) runner.release();
        else pageRunner = runner;
      })
      .catch((fallbackError) =>
        log(
          "species: failed to prepare the classifier on the page (" +
            ((fallbackError && fallbackError.message) || fallbackError) +
            ")",
        ),
      )
      .finally(() => {
        modelPreparePromise = null;
      });
  };
  return loadedSpeciesModel;
}
