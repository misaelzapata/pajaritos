// Camera changes during a watch session.
import { $ } from "../core/dom.js";
import { showText } from "../i18n/text-bindings.js";
import { cameraRecovery } from "./camera-recovery.js";
import { pauseRecordingSound, resumeRecordingSound } from "../recording/sound-stream.js";
import { log } from "../core/log.js";
import { showStatus } from "../ui/status.js";
import {
  cameraIssue,
  setCameraIssue,
  recording,
  recordingFailed,
  setRecordingFailed,
  reportedCameraIssue,
  watching,
} from "../state/activity.js";
import { storeSettings } from "../state/settings.js";
import {
  cameraErrorMessage,
  cameraOpening,
  cameraReopenPending,
  cameraStream,
  cameraVideo,
  chooseCamera,
  clearCameraReopenRequest,
  currentFrameRate,
  isCameraRunning,
  maxCameraDimension,
  maxFrameRate,
  openCamera,
  replaceCameraStream,
  requestCameraReopen,
} from "../camera/camera.js";

import { applyPreviewRotation, checkRotation, frameHeight, frameWidth } from "../camera/frame.js";
import { syncZoneWithOrientation } from "../camera/zone.js";
import { resetMotionBackground } from "../motion/motion.js";
import { resetWeakHits } from "../detection/bird-track.js";
import { lookRunning } from "../detection/look-lock.js";
import { finishVisit, resetRecorders } from "../recording/recorder.js";
import { recoverRecorders } from "../recording/recorder-recovery.js";
import { drawOverlay } from "../screens/watch-overlay.js";
import { stopWatching } from "./watch-session.js";
import { restoreSharpPhotosNotice } from "./sharp-photos-off.js";
async function applyCameraSettings() {
  if (isCameraRunning() && !recording) {
    clearCameraReopenRequest();
    try {
      await openCamera();
      resetMotionBackground();
    } catch (error) {}
  } else if (isCameraRunning()) requestCameraReopen();
}
export function initCameraQualityControls() {
  $("setting-sharp-photos").addEventListener("change", async () => {
    if ($("setting-sharp-photos").checked) restoreSharpPhotosNotice();
    await applyCameraSettings();
    log(
      "sharper photos (4K) " +
        ($("setting-sharp-photos").checked ? "yes" : "no") +
        " · now " +
        frameWidth() +
        "x" +
        frameHeight() +
        " · camera up to " +
        maxCameraDimension +
        (cameraReopenPending ? " · applies when the visit ends" : ""),
    );
  });
  $("setting-slow-motion").addEventListener("change", async () => {
    await applyCameraSettings();
    log(
      "slow motion " +
        ($("setting-slow-motion").checked ? "yes" : "no") +
        " · now " +
        currentFrameRate() +
        " fps · max " +
        maxFrameRate +
        (cameraReopenPending ? " · applies when the visit ends" : ""),
    );
  });
}
let recovery, cameraTimer;
let away = false,
  lastIssueAt = 0;
let lastRecordingResult = 0,
  failedTrack = null;
export function prepareCameraChange() {
  if (!watching) return;
  pauseRecordingSound();
  if (recording) finishVisit();
  resetRecorders();
}
function showCameraNotice() {
  const notice = $("camera-interruption");
  notice.hidden = !cameraIssue && !recordingFailed;
  if (!notice.hidden)
    showText(
      notice,
      !cameraIssue
        ? "status.recordingFailed"
        : cameraIssue === "hidden"
          ? "status.cameraHidden"
          : cameraIssue === "busy" || cameraIssue === "muted"
            ? "status.cameraBusy"
            : "status.cameraInterrupted",
    );
}
export function reportRecordingRetry(id) {
  if (recordingFailed && id === lastRecordingResult) reportRecordingResult(id, "stored");
}
export function reportRecordingResult(started, result, recorder) {
  // A previous part can finish saving after its successor. Discards are not recording failures.
  if (!result) return;
  const failed = result !== "stored";
  const current = cameraStream?.getVideoTracks()[0];
  const track = recorder ? recorder.videoTrack : current;
  if (failed) {
    log(
      `recorder: ${result} · state ${recorder?.state || "inactive"} · video ${track?.id || "-"} · audio ${recorder?.audioTrack?.id || "-"} · camera ${current?.id || "-"}`,
      started < lastRecordingResult ? reportedCameraIssue() : cameraIssue || "recorder",
    );
  }
  if (started < lastRecordingResult) return;
  lastRecordingResult = started;
  if (!failed && !recordingFailed) return;
  setRecordingFailed(failed);
  showCameraNotice();
  if (!failed) {
    failedTrack = null;
    log("recorder: saving visits again", reportedCameraIssue());
    return;
  }
  if (!watching) return;
  recoverRecorders(recorder, result);
  // Reopen between visits only. A write failure alone does not implicate the camera.
  if (!result.startsWith("store ") && !cameraIssue && track && track === current) {
    failedTrack = track;
    checkWatchCamera();
  }
}
export function stopCameraMonitor() {
  clearInterval(cameraTimer);
  recovery = null;
  failedTrack = null;
  $("camera-interruption").hidden = true;
  if (cameraIssue || recordingFailed) {
    setCameraIssue("");
    setRecordingFailed(false);
    log("camera: watching stopped", "ok");
  }
}
export function startCameraMonitor(busy) {
  away = false;
  recovery = cameraRecovery();
  if (busy) recovery.busy(Date.now());
  checkWatchCamera();
  cameraTimer = setInterval(checkWatchCamera, 1000);
}
function reportIssue(reason) {
  if (reason === cameraIssue) {
    // Refresh an ongoing camera problem after a lost report or a computer restart.
    if ((reason || recordingFailed) && reason !== "hidden" && Date.now() - lastIssueAt >= 20000) {
      log("camera: " + reportedCameraIssue());
      lastIssueAt = Date.now();
    }
    return;
  }
  lastIssueAt = Date.now();
  const interrupted = !!cameraIssue;
  setCameraIssue(reason);
  log("camera: " + (reason || "picture resumed"));
  showCameraNotice();
  if (reason) {
    if (!interrupted) prepareCameraChange();
  } else {
    resumeRecordingSound();
    resetMotionBackground();
    resetWeakHits();
    showStatus("status.theCameraIsBackWatching");
  }
}
export function checkWatchCamera(event) {
  if (!watching || !recovery) return;
  if (event === "pagehide") away = true;
  if (event === "pageshow") away = false;
  const hidden = away || document.hidden;
  if (cameraOpening() && !hidden) return;
  const source = cameraStream?.getVideoTracks()[0];
  const { issue, reopen } = recovery.sample({
    now: Date.now(),
    hidden,
    source: event === "ended" ? null : source,
    stalled: event === "stalled",
    muted: event === "mute" || source?.muted,
    playing: !cameraVideo.paused && cameraVideo.readyState >= 2,
    position: cameraVideo.getVideoPlaybackQuality?.().totalVideoFrames || cameraVideo.currentTime,
  });
  reportIssue(issue);
  if (failedTrack !== source || issue) failedTrack = null;
  if (reopen || (failedTrack && !recording && !lookRunning)) {
    failedTrack = null;
    reopenCamera(recovery);
  } else if (!hidden && cameraVideo.paused && isCameraRunning()) cameraVideo.play().catch(() => {});
}
export function cameraBusy(error) {
  return ["NotReadableError", "TrackStartError", "AbortError"].includes(error?.name) || error?.code === "timeout";
}
async function reopenCamera(session) {
  const needed = () => session === recovery && watching && !away && !document.hidden;
  try {
    await openCamera(needed);
    if (needed()) {
      session.opened(Date.now());
      if (!cameraIssue) {
        resumeRecordingSound();
        resetMotionBackground();
        resetWeakHits();
      }
    }
  } catch (error) {
    if (!needed()) return;
    if (cameraBusy(error)) {
      session.busy(Date.now());
      reportIssue("busy");
    } else {
      stopWatching();
      showStatus(cameraErrorMessage(error));
    }
  }
}
export function initCameraChoice() {
  async function handleCameraInput() {
    chooseCamera($("setting-camera-id").value);
    storeSettings();
    if (!cameraStream) return;
    prepareCameraChange();
    cameraStream.getTracks().forEach((videoTrack) => videoTrack.stop());
    replaceCameraStream();
    try {
      await openCamera();
      resetMotionBackground();
      showStatus("status.cameraChanged");
    } catch (error) {
      showStatus(cameraErrorMessage(error));
    }
  }
  $("setting-camera-id").addEventListener("input", handleCameraInput);
}
function handleScreenTurn() {
  resetMotionBackground();
  resetWeakHits();
  setTimeout(() => {
    checkRotation();
    applyPreviewRotation();
    syncZoneWithOrientation();
    drawOverlay();
  }, 300);
}
export function initCameraRotationListeners() {
  window.addEventListener("resize", handleScreenTurn);
  window.addEventListener("orientationchange", handleScreenTurn);
  cameraVideo.addEventListener("resize", handleScreenTurn);
}
// the video changes size when the phone turns
