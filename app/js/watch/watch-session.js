// Watch session startup, stopping and recovery.
import { textIdOf, showText } from "../i18n/text-bindings.js";
import { $, RUNTIME_DOM_NAMES } from "../core/dom.js";
import { IS_MULTIVISTA } from "../core/env.js";
import { clockMs, log, startupTiming } from "../core/log.js";
import { timePageAction } from "../multivista/page-life.js";

import { showBadge, showStatus } from "../ui/status.js";
import { requestFullScreen } from "../ui/full-screen.js";
import { recording, setWatching, storingCount, watching } from "../state/activity.js";
import {
  cameraErrorMessage,
  cameraReopenPending,
  cameraStream,
  cameraVideo,
  clearCameraReopenRequest,
  currentFrameRate,
  isCameraRunning,
  maxCameraDimension,
  maxFrameRate,
  openCamera,
} from "../camera/camera.js";

import { frameHeight, frameWidth, requestMotionSensor } from "../camera/frame.js";
import { zone } from "../camera/zone.js";
import { resetMotionBackground } from "../motion/motion.js";
import { speciesModel } from "../species/species-model.js";
import {
  noteBuiltInReportedAt,
  noteBuiltInStartedAt,
  resetBuiltInLookCount,
  resetBuiltInPageSamples,
  resetBuiltInRoundTripSamples,
  resetBuiltInWorkerSamples,
} from "../finder/built-in-finder.js";

import { finder, loadFinder, lookMs } from "../finder/finder.js";
import { resetFixedCandidates, resetFixedObjects } from "../privacy/fixed-objects.js";
import { resetLookRegion, resetWeakHits } from "../detection/bird-track.js";
import { resetStillSpots } from "../detection/still-spots.js";
import { cameraFrameStats } from "../recording/freeze-monitor.js";
import { isThrottled } from "../recording/look-throttle.js";
import { finishVisit, releasePrerolls } from "../recording/recorder.js";
import { showEyesAwake } from "../screens/watch-eyes.js";
import { drawOverlay } from "../screens/watch-overlay.js";
import { cameraBusy, checkWatchCamera, startCameraMonitor, stopCameraMonitor } from "./camera-changes.js";
import { armAt, resetVisitTrack, tick } from "./watch-loop.js";
import { releaseWakeLock, requestWakeLock } from "./screen-lock.js";
import { armWatchSpecies, resetWatchSpecies } from "./watch-species.js";
import { dropResumeFlag, updateIfIdle } from "../shell/update.js";
import { applySoundPreferenceForWatch, showSoundPermissionDenied } from "../recording/sound-setting.js";
import { startRecordingSound, stopRecordingSound } from "../recording/sound-stream.js";
let tickTimer = null;
let announcedDeadline = 0;
export function initWatchVisibility() {
  function changed(event) {
    checkWatchCamera(event.type);
    if (watching && !document.hidden && event.type !== "pagehide") requestWakeLock();
  }
  document.addEventListener("visibilitychange", changed, true);
  // Report before a direct channel's pagehide listener closes the connection.
  window.addEventListener("pagehide", changed, true);
  window.addEventListener("pageshow", changed);
}
// A tab joining again shares the device identity and camera with the page already watching.
// The browser releases its lock even when a background page is discarded without a close event.
let releaseCameraLock;
function claimCamera() {
  if (!IS_MULTIVISTA || !navigator.locks) return true;
  return new Promise((resolve, reject) => {
    navigator.locks
      .request("pajaritos-watch", { ifAvailable: true }, (lock) => {
        resolve(!!lock);
        if (lock) return new Promise((release) => (releaseCameraLock = release));
      })
      .catch(reject);
  });
}
function releaseCamera() {
  releaseCameraLock?.();
  releaseCameraLock = null;
}
let watchStartCancelled = false,
  cancelStartWait = null;
export function stopWatching() {
  releaseCamera();
  // A start ends at once, even while a permission prompt is open.
  if (watchStartRunning) {
    watchStartCancelled = true;
    cancelStartWait?.();
    stopRecordingSound();
    return;
  }
  if (IS_MULTIVISTA && announcedDeadline > Date.now()) log("watch: countdown cancelled", undefined, 0);
  announcedDeadline = 0;
  setWatching(false);
  resetVisitTrack();
  stopCameraMonitor();
  resetWatchSpecies();
  clearInterval(tickTimer);
  finishVisit();
  releasePrerolls();
  stopRecordingSound();
  resetLookRegion();
  $("camera-view").classList.remove("is-watching");
  showEyesAwake(false);
  showText(RUNTIME_DOM_NAMES.watchToggle, "watch.startWatching");
  $("watch-toggle").classList.remove("is-on");
  showBadge("watch.ready");
  $("nobody-here").hidden = true;
  releaseWakeLock();
  drawOverlay();
  // a new version was waiting for the watch to end (it waits for the visit to be stored too)
  updateIfIdle();
}
// After stopping, show status.savingTheVisit until the recorded visit is stored, then status.paused. Closing
// earlier can lose the visit.
function showPausedAfterStoring() {
  if (!storingCount) {
    showStatus("status.paused");
    return;
  }
  showStatus("status.savingTheVisit");
  const pauseStatusTimer = setInterval(() => {
    if (storingCount && !watching) return;
    clearInterval(pauseStatusTimer);
    if (!watching && textIdOf($("status")) === "status.savingTheVisit") showStatus("status.paused");
  }, 300);
}
// Closing or reloading the page while a visit records, or before it is stored, loses it: the browser asks first (Chrome
// does; iOS doesn't, there the note above is all). Not for the app's own reloads (an update waits for the save itself).
export let watchStartRunning = false;
// A complete start and stop can both happen during one stored-video read.
export let watchStartCount = 0;
// A model already loading can serve a later start.
async function waitForWatchFinder(ready, showProgress, timing, untilCancelled) {
  if (!(await untilCancelled(ready)) || !showProgress()) return false;
  // The selected finder may have changed while the permission prompt was open.
  if (finder) return true;
  const retryAt = timing && clockMs();
  const loaded = await untilCancelled(loadFinder(showProgress, { startingWatch: true }));
  if (timing) timing.finderMs += clockMs() - retryAt;
  return loaded;
}
// The second tap of a double tap on Start must not cancel it.
const DOUBLE_TAP_MS = 400;
// A new QR, an ordered restart the computer answered, and one it did not answer.
const AUTOMATIC_SOURCES = new Set(["join", "resume", "unverified-resume"]);
export function initWatchButton() {
  async function toggleWatch(stopRequested, source = "tap") {
    if (stopRequested) {
      stopWatching();
      showPausedAfterStoring();
      return;
    }
    // never two starts at once
    if (watchStartRunning) return;
    // Only a real tap can request full screen and the iOS motion sensor.
    if (source === "tap") {
      if ($("setting-full-screen-while-watching").checked) requestFullScreen(true);
      requestMotionSensor();
    }
    const recordSound = applySoundPreferenceForWatch();
    watchStartRunning = true;
    watchStartCancelled = false;
    showText(RUNTIME_DOM_NAMES.watchToggle, "watch.cancelStart");
    // Every wait of the start ends at a cancel. A microphone granted later is let go (sound-stream.js); a camera
    // granted later only shows its picture, as after Stop.
    const cancelled = new Promise((resolve) => (cancelStartWait = () => resolve(false)));
    const untilCancelled = (promise) => Promise.race([promise, cancelled]);
    const timing = IS_MULTIVISTA ? { soundMs: 0, cameraMs: 0, finderMs: 0 } : null;
    let currentStart = true,
      isFinderReady = false,
      busy = false;
    try {
      const claimed = await claimCamera();
      if (watchStartCancelled) return;
      if (!claimed) {
        showStatus("joining.watchingElsewhere");
        return;
      }
      // The finder needs no camera frames. Prepare it while the media devices open, after taking the camera lock.
      const soundAt = timing && clockMs();
      const soundReady = startRecordingSound(recordSound, showSoundPermissionDenied);
      const showProgress = () => currentStart && !watchStartCancelled;
      if (timing) timing.alreadyLoaded = !!finder;
      const finderAt = timing && clockMs();
      const finderReady = loadFinder(showProgress, { startingWatch: true });
      // Observe completion separately: camera permission may outlast the entire model load.
      if (timing)
        finderReady.then(
          () => {
            timing.finderMs = clockMs() - finderAt;
          },
          () => {},
        );
      await untilCancelled(soundReady);
      if (watchStartCancelled) return;
      if (timing && recordSound) timing.soundMs = clockMs() - soundAt;
      let cameraAt;
      try {
        if (!isCameraRunning() || cameraReopenPending) {
          clearCameraReopenRequest();
          if (timing) cameraAt = clockMs();
          await untilCancelled(openCamera());
        }
      } catch (cameraError) {
        if (watchStartCancelled) return;
        if (!cameraBusy(cameraError)) {
          showStatus(cameraErrorMessage(cameraError));
          return;
        }
        busy = true;
        showStatus("status.cameraBusy");
        log("camera: busy", "busy");
      } finally {
        if (cameraAt !== undefined) timing.cameraMs = clockMs() - cameraAt;
      }
      if (watchStartCancelled) return;
      isFinderReady = await waitForWatchFinder(finderReady, showProgress, timing, untilCancelled);
    } finally {
      cancelStartWait = null;
      currentStart = false;
      if (!isFinderReady || watchStartCancelled) {
        releaseCamera();
        stopRecordingSound();
        showText(RUNTIME_DOM_NAMES.watchToggle, "watch.startWatching");
      }
      watchStartRunning = false;
      setTimeout(updateIfIdle, 0);
    }
    // (a start that failed)
    if (!isFinderReady || watching || watchStartCancelled) return;
    setWatching(true);
    watchStartCount++;
    startCameraMonitor(busy);
    dropResumeFlag();
    resetMotionBackground();
    resetWeakHits();
    resetFixedObjects();
    resetFixedCandidates();
    resetStillSpots();
    const deadline = armAt(source);
    const countdown = timing && Math.max(0, Math.round((deadline - Date.now()) / 1000));
    announcedDeadline = IS_MULTIVISTA ? deadline : 0;
    armWatchSpecies();
    showText(RUNTIME_DOM_NAMES.watchToggle, "watch.stopWatching");
    $("watch-toggle").classList.add("is-on");
    $("camera-view").classList.add("is-watching");
    showEyesAwake(true);
    if (busy) showStatus("status.cameraBusy");
    else if (deadline <= Date.now()) showStatus("status.watchingWaitingForBirds");
    requestWakeLock();
    if (timing && IS_MULTIVISTA)
      startupTiming(
        `watch start: automatic ${source === "tap" ? "no" : "yes"} · sound ${timing.soundMs} ms · camera ${timing.cameraMs} ms` +
          ` · finder ${timing.finderMs} ms (already loaded ${timing.alreadyLoaded ? "yes" : "no"}) · countdown ${countdown} s`,
      );
    log(
      `STARTS watching · ${navigator.userAgent} · video ${frameWidth()}x${frameHeight()} at ${currentFrameRate()} fps (max ${maxFrameRate}, up to ${maxCameraDimension} px) · min score ${
        $("setting-min-score").value
      } % · motion sensitivity ${$("setting-motion-sensitivity").value} · feeder ${
        zone ? "marked" : "no"
      } · species ${speciesModel ? speciesModel.name : "no"} · finder ${
        (finder && finder.name) || "?"
      } (${Math.round(lookMs)} ms/look)`,
      undefined,
      Math.max(0, Math.round(deadline - Date.now())),
    );
    // Whether this browser can take real photos with the camera (the whole sensor, not a video frame): only logged in test
    // mode.
    if (IS_MULTIVISTA && !busy)
      (async () => {
        try {
          if (!("ImageCapture" in window)) {
            log("camera photos: no (this browser has no ImageCapture)");
            return;
          }
          const photoCapabilities = await new ImageCapture(cameraStream.getVideoTracks()[0]).getPhotoCapabilities();
          log(
            `camera photos: yes, up to ${
              photoCapabilities.imageWidth && photoCapabilities.imageWidth.max
            }x${photoCapabilities.imageHeight && photoCapabilities.imageHeight.max} px`,
          );
        } catch (error) {
          log("camera photos: no (" + ((error && error.name) || error) + ")");
        }
      })();
    // what the freeze depends on (see yieldToPage): the finder's GPU read, where species run, what the phone can measure
    let webglDescription = "-";
    try {
      if (finder && finder.inWorker) webglDescription = finder.gl;
      else if (window.tf && tf.getBackend() === "webgl")
        webglDescription =
          tf.env().getNumber("WEBGL_VERSION") +
          (tf.env().getBool("WEBGL_FENCE_API_ENABLED") ? " with fences" : " without fences");
    } catch (error) {}
    noteBuiltInStartedAt();
    noteBuiltInReportedAt();
    resetBuiltInPageSamples();
    resetBuiltInWorkerSamples();
    resetBuiltInRoundTripSamples();
    // (see reportBuiltInFinderTiming)
    resetBuiltInLookCount();
    log(
      `freeze guards · webgl ${webglDescription} · basic finder ${
        finder && finder.inWorker
          ? "in worker"
          : window.cocoSsd
            ? cocoSsd.asyncReadback
              ? "asynchronous"
              : "synchronous"
            : "-"
      } · species ${speciesModel ? (speciesModel.inWorker ? "in worker" : "on the page") : "no"}` +
        ` · camera stats ${cameraFrameStats() ? "yes" : "no"} · live image ${
          cameraVideo.requestVideoFrameCallback ? "yes" : "no"
        } · throttle ${isThrottled() ? "looking less" : "normal"}`,
    );
    clearInterval(tickTimer);
    tickTimer = setInterval(tick, 250);
  }
  // Tap times, not handling times: a page busy preparing the finder can handle two taps at once.
  let startTapAt = -Infinity;
  $("watch-toggle").addEventListener("click", (event) => {
    if (watchStartRunning && event.timeStamp - startTapAt < DOUBLE_TAP_MS) return;
    // The QR scanner suspends detection while it restores capture. The button still means Stop.
    const stopRequested = watching || watchStartRunning || $("watch-toggle").classList.contains("is-on");
    if (!stopRequested) startTapAt = event.timeStamp;
    return timePageAction(stopRequested ? "watch-stop" : "watch-start", () => toggleWatch(stopRequested));
  });
  // A delayed approval must never act as a Stop while the QR scanner is restoring capture.
  return (source) => {
    if (!IS_MULTIVISTA || !AUTOMATIC_SOURCES.has(source) || document.hidden) return;
    const button = $("watch-toggle");
    if (watching || watchStartRunning || button.disabled || button.classList.contains("is-on")) return;
    return timePageAction("watch-start", () => toggleWatch(false, source));
  };
}
