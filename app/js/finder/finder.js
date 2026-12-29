// Finder selection, downloads and active inference.
import { localizedError, technicalDetail } from "../i18n/i18n.js";
import { $, RUNTIME_DOM_NAMES } from "../core/dom.js";
import { IS_IOS } from "../core/device.js";
import { IS_MULTIVISTA } from "../core/env.js";
import { withTimeout } from "../core/timing.js";
import { log } from "../core/log.js";
import { isWebglLost, noteTfBackendLost, releasePendingReads } from "../core/tf-backend.js";
import { finderName } from "../i18n/finder-text.js";

import { showText } from "../i18n/text-bindings.js";
import { showDownloadStatus, showStatus } from "../ui/status.js";
import { finderFile } from "../storage/finder-cache.js";
import { changeFinderWhenIdle, onRecordingStart, recording, watching } from "../state/activity.js";
import { storeSettings } from "../state/settings.js";
import { loadSpeciesModel } from "../species/species-model.js";
import { builtInWorker, disableBuiltInWorker, loadBuiltInFinder, noteBuiltInWorkerFailure } from "./built-in-finder.js";
import { createOnnxFinder } from "./onnx-finder.js";
import {
  catalogLoadPromise,
  clearFinderError,
  downloadFinder,
  downloadProgress,
  finderCatalog,
  finderErrors,
  noteFinderError,
} from "./catalog.js";
import { fetchChosenFinder, fetchChosenFinderIfMissing } from "./chosen-finder.js";
import { renderFinderList } from "../screens/settings-panel.js";
import { turnOffSharpPhotos } from "../watch/sharp-photos-off.js";
import { checksPausedForBattery } from "../watch/battery-pause.js";
export let finder = null,
  finderLoadRunning = false;
const lookTimeoutMs = (activeFinder) =>
  activeFinder?.inWorker && activeFinder.id === "basic" && IS_IOS && !IS_MULTIVISTA
    ? 3000
    : Math.max(8000, 20 * lookMs);
// Trained finders use model-specific scores. Map birdThreshold to 50% on the app scale so recording,
// the two-look 35% threshold and faint boxes share consistent thresholds. Preserve people and pet scores.
export function rescaleBirdScore(score, birdThresholdScore) {
  return score >= birdThresholdScore
    ? 0.5 + (0.5 * (score - birdThresholdScore)) / (1 - birdThresholdScore)
    : (0.5 * score) / birdThresholdScore;
}
// activeFinder: the watching finder by default; a still photo may be looked at by another one (finder/photo-finder.js),
// which the stall recovery below leaves alone.
export async function lookWithTimeout(image, maximumDetections, minimumDetectionScore, activeFinder = finder) {
  const birdThresholdScore = activeFinder && activeFinder.birdThreshold;
  try {
    let detections = await withTimeout(
      activeFinder.detect(image, maximumDetections, minimumDetectionScore),
      lookTimeoutMs(activeFinder),
    );
    if (birdThresholdScore && Array.isArray(detections))
      detections = detections
        .map((detection) =>
          detection.class === "bird"
            ? { ...detection, score: rescaleBirdScore(detection.score, birdThresholdScore) }
            : detection,
        )
        .filter((detection) => detection.class !== "bird" || detection.score >= minimumDetectionScore);
    // a lost WebGL doesn't always hang: tf.js may answer at once with nothing, and the finder goes blind
    if (!activeFinder.inputSize && hasLostGpu(activeFinder)) {
      recoverStalledFinder(activeFinder, "gpu-lost");
      throw localizedError("error.noGpu");
    }
    return detections;
  } catch (error) {
    // With the asynchronous read (loadBuiltInFinder) a lost WebGL can also show up as a look that never ends: tf.js waits for a
    // GPU fence that a lost context never signals. It still counts as a lost GPU (for recoverStalledFinder's 4K guard).
    if (error && error.code === "timeout") {
      const isGpuLost = !activeFinder.inputSize && hasLostGpu(activeFinder);
      if (isGpuLost && !activeFinder.inWorker) releasePendingReads(tf.backend().gpgpu);
      recoverStalledFinder(
        activeFinder,
        isGpuLost ? "gpu-lost" : "look-timeout",
        Math.round(lookTimeoutMs(activeFinder) / 1000),
      );
    }
    throw error;
  }
}
// The reads of a lost WebGL that wait for its fence are let go (they end with nothing, and the look is thrown away by
// the isWebglLost check): tf.js would otherwise poll that fence with a timer for as long as the page stays open.
const hasLostGpu = (activeFinder) => (activeFinder.inWorker ? !!activeFinder.gpuLost : isWebglLost());
// tf.js lost its WebGL: the next basic finder starts it again
// GPU loss timestamps retained over the last ten minutes.
let gpuLossTimes = [];
export function recoverStalledFinder(activeFinder, reason, detail) {
  const diagnosticReason = {
    "gpu-lost": "lost the GPU",
    "look-timeout": `no answer in ${detail} s`,
    "worker-failed": `failed 3 times (${detail})`,
    "worker-stopped": "the worker stopped",
  }[reason];
  if (!activeFinder || finder !== activeFinder) return;
  if (!activeFinder.inputSize && !activeFinder.inWorker) noteTfBackendLost();
  // The basic finder in its worker: made again once; if that one fails too, it looks on the page for the rest of the
  // session (see createBuiltInFinderInWorker).
  // A silent iOS worker has already held a look for three seconds. Avoid a second blind interval.
  const failureLimit = reason === "look-timeout" && activeFinder.id === "basic" && IS_IOS && !IS_MULTIVISTA ? 1 : 2;
  if (activeFinder.inWorker && noteBuiltInWorkerFailure() >= failureLimit && builtInWorker.enabled) {
    disableBuiltInWorker();
    log(
      `basic finder: the worker failed ${builtInWorker.failureCount} times (${diagnosticReason}), looking on the page`,
    );
  }
  log(
    `finder ${activeFinder.name || ""}: ${diagnosticReason}, preparing it again${
      activeFinder.inWorker ? (builtInWorker.enabled ? " (in worker)" : " (on the page)") : ""
    }`,
  );
  // 4K takes a lot of the GPU: if the finder loses it twice in 10 minutes while filming in 4K, back to Full HD (tracking
  // first; the setting stays visible to turn it on again)
  if (reason === "gpu-lost") {
    gpuLossTimes = gpuLossTimes.filter((lostAt) => Date.now() - lostAt < 600000).concat(Date.now());
    if ($("setting-sharp-photos").checked && gpuLossTimes.length >= 2) {
      gpuLossTimes = [];
      turnOffSharpPhotos("the GPU was lost 2 times in 10 minutes");
    }
  }
  releaseFinder();
  showText(RUNTIME_DOM_NAMES.finderStatus, "watch.changesWhenYouStart");
  if (watching) loadFinder();
}
// tf.js (the basic finder and the world species list): textures it no longer needs are freed above 128 MB instead of
// kept forever, and a lost WebGL context is replaced by a new one (or, if none can be made, the slower CPU).
let finderLoadPromise = null,
  watchLoad = null,
  preparedFinder = null;
// A camera which failed to open owns the status line, even if its finder is still loading for the next try.
export function loadFinder(showProgress = () => true, { startingWatch = false, preparing = false } = {}) {
  if (preparing && (!IS_MULTIVISTA || finder || finderLoadPromise || watching || recording))
    return Promise.resolve(false);
  if (finder && preparedFinder === finder && startingWatch) preparedFinder = null;
  if (finder && (finder.id || "basic") === "basic") fetchChosenFinderIfMissing().catch(() => {});
  if (finder) return Promise.resolve(true);
  // A retry may reuse the same download. Photo identification and the device test also need a working finder.
  if (finderLoadPromise) {
    if (watchLoad?.abandoned) return finderLoadPromise.then(() => loadFinder(showProgress, { startingWatch }));
    if (watchLoad) {
      if (watchLoad.preparing) {
        watchLoad.preparing = false;
        watchLoad.showProgress = showProgress;
        if (showProgress()) showStatus(FINDER_STATUS.preparing);
      } else if (startingWatch) watchLoad.showProgress = showProgress;
      else watchLoad.shared = true;
    }
    return finderLoadPromise;
  }
  if (preparing || (startingWatch && !IS_MULTIVISTA))
    watchLoad = { showProgress, shared: preparing, abandoned: false, preparing };
  finderLoadPromise = loadFinderOnce(() => (watchLoad?.showProgress || showProgress)(), startingWatch).finally(() => {
    finderLoadPromise = null;
    watchLoad = null;
  });
  return finderLoadPromise;
}
// The status line while the bird detector gets ready: what is downloading and how much of it has come, then how much
// of its preparation is done.
const FINDER_STATUS = {
  preparing: "status.preparingTheBirdDetector",
  preparingProgress: "status.preparingTheBirdDetectorPercent",
  downloading: "status.downloadingTheBirdDetector",
  downloadingSizeUnknown: "status.downloadingTheBirdDetectorSizeUnknown",
};
async function loadFinderOnce(showProgress, startingWatch) {
  if (finderLoadRunning) return false;
  finderLoadRunning = true;
  $("finder-list-status").hidden = false;
  showText(RUNTIME_DOM_NAMES.finderStatus, "watch.gettingReady");
  $("finder-status").style.color = "var(--muted)";
  // A model taking over between visits updates the finder list. The watch, its countdown
  // and a subsequent stop retain the status line throughout that background load.
  const foreground = !watching;
  if (foreground && !watchLoad?.preparing) showStatus(FINDER_STATUS.preparing);
  try {
    const isShown = () => foreground && !watching && showProgress();
    if (!finder)
      finder = await createFinder({
        onDownloadProgress: (progress) => isShown() && showDownloadStatus(FINDER_STATUS, progress),
        onPrepareProgress: (fraction) =>
          isShown() && showStatus(FINDER_STATUS.preparingProgress, { n: Math.floor(100 * fraction) }),
        showProgress,
        startingWatch,
      });
  } catch (error) {
    finder = null;
    if (!abandonCancelledLoad(watchLoad)) {
      $("finder-list-status").hidden = false;
      showText(RUNTIME_DOM_NAMES.finderStatus, "watch.error");
      $("finder-status").style.color = "var(--error)";
      if (showProgress()) showStatus("status.couldnTGetTheBirdFinderReady", { e: technicalDetail(error) });
      finderLoadRunning = false;
      return false;
    }
  }
  if (!finder) {
    // A cancelled start must not announce an error, a ready finder or a late start.
    showText(RUNTIME_DOM_NAMES.finderStatus, "watch.changesWhenYouStart");
    $("finder-list-status").hidden = true;
    finderLoadRunning = false;
    return false;
  }
  showText(RUNTIME_DOM_NAMES.finderStatus, "watch.ready2");
  $("finder-status").style.color = "var(--ok)";
  $("finder-list-status").hidden = true;
  if (foreground && !watching && showProgress()) showStatus("status.allSet");
  if (watchLoad?.preparing) preparedFinder = finder;
  finderLoadRunning = false;
  return true;
}
// Photo identification always loads the species model, even when watch-session species naming is disabled.
export async function ensureModelsForPhoto() {
  if (!(await loadFinder())) return false;
  try {
    return Boolean(await loadSpeciesModel());
  } catch (error) {
    return false;
  }
}
// Downloadable ONNX finders share the COCO-SSD detection interface. Download parts below the host's 25 MiB limit,
// verify SHA-256 and retain them in a separate cache that app updates preserve.
// Worker inference prevents long looks from blocking the screen and recording.
function releaseFinder() {
  const previousFinder = finder;
  preparedFinder = null;
  finder = null;
  if (!previousFinder) return;
  try {
    if (previousFinder.release) previousFinder.release();
    else if (previousFinder.dispose) previousFinder.dispose();
  } catch (error) {}
}
export function selectFinder(id) {
  $("setting-finder-id").value = id;
  if (id === CONFIRMATION_FINDER_ID) noteConfirmationFile(id, true);
  storeSettings();
  clearFinderError(id);
  changeFinderWhenIdle(applySelectedFinder);
  renderFinderList();
}
function applySelectedFinder() {
  const id = $("setting-finder-id").value;
  if (id === CONFIRMATION_FINDER_ID) releaseConfirmationFinder();
  if (!finder || (finder.id || "basic") !== id) {
    releaseFinder();
    showText(RUNTIME_DOM_NAMES.finderStatus, "watch.changesWhenYouStart");
    if (watching) loadFinder();
  }
}
// Skip the expensive page fallback if Cancel was pressed and nobody else is waiting.
// A request joining after the decision gets a new load once this one settles.
function abandonCancelledLoad(pending) {
  if (!IS_IOS || !pending || pending.shared || watching || recording || pending.showProgress()) return false;
  pending.abandoned = true;
  return true;
}
// The first argument holds the status line's progress callbacks (loadFinderOnce).
function loadBasic({ onDownloadProgress, onPrepareProgress }, downloaded) {
  const pending = watchLoad;
  if (!IS_IOS || !pending) return loadBuiltInFinder(onDownloadProgress, downloaded, onPrepareProgress);
  return loadBuiltInFinder(
    onDownloadProgress,
    () => abandonCancelledLoad(pending) || downloaded?.(),
    onPrepareProgress,
  );
}
// The progress callbacks follow the basic finder's download and preparation; a downloaded finder is already on the
// device.
async function createFinder(options) {
  // The bundled model can run offline even while the optional catalog is still pending.
  for (let attempt = 0; attempt < 3; attempt++) {
    const id = $("setting-finder-id").value;
    if (id !== "basic") await catalogLoadPromise;
    const createdFinder = await createFinderById(id, options);
    // A download finished while the basic model's files were loading. Check the cache again.
    if (!createdFinder) {
      if (watchLoad?.abandoned || watchLoad?.preparing) return null;
      continue;
    }
    if ($("setting-finder-id").value === id) return createdFinder;
    // changed while it was loading
    try {
      if (createdFinder.release) createdFinder.release();
      else if (createdFinder.dispose) createdFinder.dispose();
    } catch (error) {}
  }
  return loadBasic(options);
}
// Use the basic finder while the chosen finder downloads; settings show other fallback reasons.
async function createFinderById(id, options) {
  const { showProgress, startingWatch } = options;
  const finderEntry = finderCatalog.find((candidateEntry) => candidateEntry.id === id);
  if (!finderEntry) return watchLoad?.preparing && id !== "basic" ? null : loadBasic(options);
  try {
    const cachedResponse = await finderFile(finderEntry);
    if (!cachedResponse) {
      if (watchLoad?.preparing) return null;
      if (showProgress()) fetchChosenFinder(finderEntry);
      // Skip speculative preparation if the chosen download finishes before the basic model loads.
      if (startingWatch && IS_IOS && !IS_MULTIVISTA && !watching && !recording && downloadProgress[id] != null) {
        const downloaded = () => downloadProgress[id] == null && !finderErrors[id];
        return loadBasic(options, downloaded);
      }
      return loadBasic(options);
    }
    return await createOnnxFinder(finderEntry, await cachedResponse.arrayBuffer());
  } catch (error) {
    if (watchLoad?.preparing) return null;
    noteFinderError(finderEntry.id, ["settings.itCouldnTBeUsedOnThisDeviceFor", { e: technicalDetail(error) }]);
    log(
      `finder ${finderEntry.name}: did not load (${(error && error.message) || error}) · deviceMemory=${
        navigator.deviceMemory || "?"
      }`,
    );
    if (showProgress()) showStatus("status.theBirdFinderCouldnTGetReadyOnThis", { b: finderName(finderEntry.id) });
    renderFinderList();
    return loadBasic(options);
  }
}
// Estimated milliseconds per finder look, used for timeouts and scheduling.
export let lookMs = 60;
// Phone observations can be confirmed locally, including when no computer is paired.
export let IS_TWO_STEP_ENABLED = false;
export function initTwoStepEnabled(enabled = true) {
  IS_TWO_STEP_ENABLED = enabled;
}
export const CONFIRMATION_FINDER_ID = "tuned",
  CONFIRMATION_FINDER_NAME = "Afinado",
  CONFIRMATION_BIRD_SCORE = 0.4;
let confirmationFinder = null,
  confirmationFinderLoadPromise = null,
  confirmationFilePromise = null,
  confirmationFinderFailedAt = 0;

const REMOVED_CONFIRMATION_KEY = "pajaritos-removed-confirmation";
let removedHere = false;
let confirmationGeneration = 0;

// The second finder is loaded when a visit needs it (photo-recheck.js) and let go this long after its last look: its
// WebAssembly memory stays at the peak of a look while it waits, and an iPhone that keeps it between visits has too
// little memory left for a turn of the picture. A look takes at most 20 s, so the countdown never ends during one.
export const CONFIRMATION_RELEASE_AFTER_MS = 90e3;
let confirmationUsedAt = 0,
  confirmationReleaseTimer = 0;

function releaseIdleConfirmationFinder() {
  if (!confirmationFinder) return;
  const idleSeconds = Math.round((Date.now() - confirmationUsedAt) / 1000);
  releaseConfirmationFinder();
  log(`two-step · ${CONFIRMATION_FINDER_NAME} released after ${idleSeconds} s idle`);
}

// The idle re-check of a phone lets it go at the end of a batch rather than after the idle time (photo-recheck.js).
export function releaseConfirmationFinderAfterBatch() {
  if (!confirmationFinder) return;
  releaseConfirmationFinder();
  log(`two-step · ${CONFIRMATION_FINDER_NAME} released after a re-check batch`);
}

// Called before and after each look of the second finder, and when it is loaded: the countdown starts again.
export function noteConfirmationLook() {
  if (!confirmationFinder) return;
  confirmationUsedAt = Date.now();
  clearTimeout(confirmationReleaseTimer);
  confirmationReleaseTimer = setTimeout(releaseIdleConfirmationFinder, CONFIRMATION_RELEASE_AFTER_MS);
}

function releaseConfirmationFinder() {
  confirmationGeneration++;
  clearTimeout(confirmationReleaseTimer);
  const previous = confirmationFinder;
  confirmationFinder = null;
  previous?.release?.();
}

// A verifier whose look failed or never answered would fail every later visit the same way.
// Free its worker and wait the usual ten minutes before a fresh one is prepared.
export function retireConfirmationFinder(failedFinder) {
  if (!failedFinder || failedFinder !== confirmationFinder) return;
  releaseConfirmationFinder();
  confirmationFinderFailedAt = Date.now();
  log(`two-step · ${CONFIRMATION_FINDER_NAME} stopped answering: visits stay listed, a new one is prepared later`);
}

// Respect an explicit removal, including on the following reload. A deliberate
// download or selection makes the verifier available again.
export function noteConfirmationFile(id, present) {
  if (id !== CONFIRMATION_FINDER_ID) return;
  removedHere = !present;
  confirmationFinderFailedAt = 0;
  if (!present) releaseConfirmationFinder();
  try {
    if (present) localStorage.removeItem(REMOVED_CONFIRMATION_KEY);
    else localStorage.setItem(REMOVED_CONFIRMATION_KEY, "1");
  } catch (error) {}
}

function confirmationRemoved() {
  try {
    return removedHere || localStorage.getItem(REMOVED_CONFIRMATION_KEY) === "1";
  } catch (error) {
    return removedHere;
  }
}

// Share one cache probe/download between startup and confirmation. Downloading a
// verifier never selects it for watching and cannot hold the camera startup promise.
export function prepareConfirmationFile() {
  if (!IS_TWO_STEP_ENABLED || recording || confirmationFinder || confirmationCoolingDown() || confirmationRemoved())
    return Promise.resolve(null);
  return (confirmationFilePromise ||= (async () => {
    await catalogLoadPromise;
    const entry = finderCatalog.find((item) => item.id === CONFIRMATION_FINDER_ID);
    if (!entry) throw localizedError("error.finderNotListed");
    if (recording || downloadProgress[entry.id] != null) return null;
    if (await finderFile(entry, true)) return entry;
    if (recording || confirmationRemoved()) return null;
    if (await downloadFinder(entry, false)) return entry;
    if (await finderFile(entry)) return entry;
    throw localizedError("error.downloadFailed");
  })()
    .catch(() => {
      confirmationFinderFailedAt = Date.now();
      log("two-step · " + CONFIRMATION_FINDER_NAME + " unavailable (download): visits stay listed");
      return null;
    })
    .finally(() => {
      confirmationFilePromise = null;
    }));
}

function confirmationCoolingDown() {
  return confirmationFinderFailedAt > 0 && Date.now() - confirmationFinderFailedAt < 600e3;
}
// The second finder: the one that watches when it is that finder, else its own copy in a second worker, downloaded by
// itself the first time (the finder that watches stays as chosen). null when this device can't have it now: no
// connection, no room, a load error. Then visits stay listed, and it is tried again ten minutes later. It is not loaded
// while the battery runs down (battery-pause.js), and a recording that starts during its load ends the load: a load's
// peak of memory and work at the start of a recording can get the page killed on a slow Android. Neither counts as a
// failure; the next visit that needs the finder loads it.
export function loadConfirmationFinder() {
  if (!IS_TWO_STEP_ENABLED) return Promise.resolve(null);
  if (finder && finder.id === CONFIRMATION_FINDER_ID) return Promise.resolve(finder);
  if (recording || confirmationFinder || confirmationCoolingDown()) return Promise.resolve(confirmationFinder);
  if (checksPausedForBattery()) return Promise.resolve(null);
  if (confirmationRemoved() || $("setting-finder-id").value === CONFIRMATION_FINDER_ID) return Promise.resolve(null);
  return (confirmationFinderLoadPromise ||= (async () => {
    const generation = confirmationGeneration;
    const finderEntry = await prepareConfirmationFile();
    if (!finderEntry || recording) return null;
    const finderResponse = await finderFile(finderEntry);
    if (!finderResponse) throw localizedError("error.downloadFailed");
    if (recording) return null;
    const bytes = await finderResponse.arrayBuffer();
    if (recording) return null;
    if (finder?.id === CONFIRMATION_FINDER_ID) return finder;
    const finderLoadStartedAt = performance.now();
    if (generation !== confirmationGeneration) return null;
    const loadAbort = new AbortController(),
      stopListening = onRecordingStart(() => loadAbort.abort());
    let verifier;
    try {
      verifier = await createOnnxFinder(finderEntry, bytes, false, loadAbort.signal);
    } catch (error) {
      if (!loadAbort.signal.aborted) throw error;
      log(`two-step · ${CONFIRMATION_FINDER_NAME} load stopped: a recording started`);
      return null;
    } finally {
      stopListening();
    }
    if (generation !== confirmationGeneration || finder?.id === CONFIRMATION_FINDER_ID) {
      verifier.release?.();
      return finder?.id === CONFIRMATION_FINDER_ID ? finder : null;
    }
    confirmationFinder = verifier;
    noteConfirmationLook();
    log(
      `two-step · ${CONFIRMATION_FINDER_NAME} ready to confirm visits (${Math.round(
        performance.now() - finderLoadStartedAt,
      )} ms to prepare, ${confirmationFinder.ms} ms/look)`,
    );
    return confirmationFinder;
  })()
    .catch((caughtError) => {
      confirmationFinderFailedAt = Date.now();
      log(
        `two-step · ${CONFIRMATION_FINDER_NAME} unavailable (${
          (caughtError && caughtError.message) || caughtError
        }): visits stay listed`,
      );
      return null;
    })
    .finally(() => {
      confirmationFinderLoadPromise = null;
    }));
}
export function currentConfirmationFinder() {
  return !IS_TWO_STEP_ENABLED ? null : finder && finder.id === CONFIRMATION_FINDER_ID ? finder : confirmationFinder;
}
export function configureFinderDetect(target, value) {
  return (target.detect = value);
}
export function noteFinderId(target) {
  return (target.id = "basic");
}
export function noteFinderName(target) {
  return (target.name = "Rápido");
}
export function noteLookMs(value) {
  return (lookMs = value);
}
