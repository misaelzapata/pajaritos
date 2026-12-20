// Camera stream selection, setup and teardown.
import { $ } from "../core/dom.js";
import { msg, t } from "../i18n/i18n.js";
import { syncZoneWithOrientation } from "./zone.js";
import { resetStillSpots } from "../detection/still-spots.js";
import { replaceLiveTrack } from "../multivista/live-view.js";
import { checkWatchCamera, prepareCameraChange } from "../watch/camera-changes.js";
import { withTimeout } from "../core/timing.js";
import { renderSlowMotionNotice } from "../screens/settings-panel.js";
export const cameraVideo = $("camera-video");
export let cameraStream = null;
export let storedCameraId = "";
export function cameraTrack() {
  const videoTrack = cameraStream && cameraStream.getVideoTracks()[0];
  return videoTrack && videoTrack.readyState === "live" ? videoTrack : null;
}
export function cameraErrorMessage(error) {
  if (!window.isSecureContext || !navigator.mediaDevices) return msg("cameraError.toUseTheCameraOpenTheAppFromAn");
  const errorName = error && error.name;
  if (errorName === "NotAllowedError" || errorName === "PermissionDeniedError" || errorName === "SecurityError")
    return msg("cameraError.cameraPermissionIsBlockedAllowAccessInThisSite");
  if (errorName === "NotFoundError" || errorName === "DevicesNotFoundError")
    return msg("cameraError.iCouldnTFindAnyCameraConnectOneOr");
  if (errorName === "NotReadableError" || errorName === "TrackStartError")
    return msg("cameraError.theCameraIsBusyOrNotRespondingCloseOther");
  return msg("cameraError.iCouldnTOpenTheCameraCheckThatIt");
}
export function cameraConstraints() {
  // sharpPhotos requests 4K for twice the linear bird detail; the video bitrate follows the size (recording/bitrate.js).
  const resolutionScale = $("setting-sharp-photos").checked ? 2 : 1;
  // Full HD: a small bird far away has more pixels to be found in
  const videoConstraints = {
    width: { ideal: 1920 * resolutionScale },
    height: { ideal: 1080 * resolutionScale },
    ...($("setting-slow-motion").checked ? { frameRate: { ideal: 60 } } : {}),
  };
  // slowMotion requests 60 frames per second.
  return storedCameraId
    ? { ...videoConstraints, deviceId: { exact: storedCameraId } }
    : { ...videoConstraints, facingMode: "environment" };
}
export async function requestCameraStream(needed = () => true) {
  try {
    return await navigator.mediaDevices.getUserMedia({ video: cameraConstraints(), audio: false });
  } catch (error) {
    // the chosen camera was unplugged: fall back to any camera
    if (!needed() || !storedCameraId || !["NotFoundError", "DevicesNotFoundError", "OverconstrainedError"].includes(error.name))
      throw error;
    const { deviceId, ...fallbackConstraints } = cameraConstraints();
    return navigator.mediaDevices.getUserMedia({
      video: { ...fallbackConstraints, facingMode: "environment" },
      audio: false,
    });
  }
}
// Track the current and maximum frame rates and the longest frame side. Offer settings.slowMotion only at 50 fps or
// above.
export let maxFrameRate = 0,
  maxCameraDimension = 0;
export function currentFrameRate() {
  try {
    return Math.round(cameraStream.getVideoTracks()[0].getSettings().frameRate) || 0;
  } catch (error) {
    return 0;
  }
}
export function checkCameraCapabilities(videoTrack) {
  try {
    const capabilities = videoTrack && videoTrack.getCapabilities ? videoTrack.getCapabilities() : {};
    maxFrameRate = Math.round((capabilities.frameRate && capabilities.frameRate.max) || 0);
    maxCameraDimension = Math.max(
      (capabilities.width && capabilities.width.max) || 0,
      (capabilities.height && capabilities.height.max) || 0,
    );
  } catch (error) {}
  // offered only where the camera gives 4K
  $("sharp-photos-row").hidden = maxCameraDimension < 3000 && !$("setting-sharp-photos").checked;
  $("slow-motion-row").hidden = maxFrameRate < 50 && !$("setting-slow-motion").checked;
  renderSlowMotionNotice();
}
export let cameraReopenPending = false;
export function isCameraRunning(videoTracks = cameraStream?.getVideoTracks()) {
  return !!videoTracks?.some((videoTrack) => videoTrack.readyState === "live");
}
// several things can ask for the camera at once: they all wait for the same opening
let cameraOpenPromise = null, cameraGeneration = 0;
export function openCamera(needed = () => true) {
  if (cameraOpenPromise) return cameraOpenPromise;
  const generation = cameraGeneration;
  cameraOpenPromise = openCameraOnce(() => generation === cameraGeneration && needed()).finally(() => {
    if (generation === cameraGeneration) cameraOpenPromise = null;
  });
  return cameraOpenPromise;
}
export function cameraOpening() {
  return !!cameraOpenPromise;
}
async function openCameraOnce(needed) {
  prepareCameraChange();
  // an old or dead stream
  if (cameraStream) cameraStream.getTracks().forEach((videoTrack) => videoTrack.stop());
  const stream = await requestCameraStream(needed);
  if (!needed()) {
    stream.getTracks().forEach((track) => track.stop());
    throw new DOMException("Camera no longer needed", "AbortError");
  }
  cameraStream = stream;
  // their boxes are in the old picture's pixels
  resetStillSpots();
  cameraVideo.srcObject = cameraStream;
  try {
    await withTimeout(cameraVideo.play(), 8000);
    if (!needed()) throw new DOMException("Camera no longer needed", "AbortError");
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    if (cameraVideo.srcObject === stream) cameraVideo.srcObject = null;
    if (cameraStream === stream) cameraStream = null;
    throw error;
  }
  $("camera-view").classList.add("has-camera");
  renderCameraOptions();
  syncZoneWithOrientation();
  checkCameraCapabilities(cameraStream.getVideoTracks()[0]);
  const track = stream.getVideoTracks()[0];
  for (const event of ["ended", "mute", "unmute"]) {
    track.addEventListener(event, () => {
      if (cameraStream === stream) checkWatchCamera(event);
    });
  }
  replaceLiveTrack();
}
// Lets the camera go: before the page opens another address or itself again, so nothing holds it meanwhile.
export function closeCamera() {
  // A permission prompt can finish after disconnection, even after the next opening began.
  cameraGeneration++;
  cameraOpenPromise = null;
  if (cameraStream) cameraStream.getTracks().forEach((videoTrack) => videoTrack.stop());
  cameraStream = null;
  cameraVideo.srcObject = null;
}
// Backgrounding or another camera app can end the stream; reopen it before watching resumes.
export function initCameraEvents() {
  cameraVideo.addEventListener("stalled", () => checkWatchCamera("stalled"));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && cameraVideo.srcObject && cameraVideo.paused)
      cameraVideo.play().catch(() => {});
  });
  // Camera connection changes refresh the settings camera list immediately.
  try {
    navigator.mediaDevices.addEventListener("devicechange", () => renderCameraOptions());
  } catch (error) {}
}
export async function renderCameraOptions() {
  let devices = [];
  try {
    devices = (await navigator.mediaDevices.enumerateDevices()).filter(
      (device) => device.kind === "videoinput" && device.deviceId,
    );
  } catch (error) {}
  const cameraSelect = $("setting-camera-id");
  cameraSelect.innerHTML = "";
  cameraSelect.add(new Option(t("settings.automatic2"), ""));
  devices.forEach((device, deviceIndex) =>
    cameraSelect.add(new Option(device.label || t("settings.camera2", { n: deviceIndex + 1 }), device.deviceId)),
  );
  cameraSelect.value = [...cameraSelect.options].some((option) => option.value === storedCameraId)
    ? storedCameraId
    : "";
}
export function applyCameraPreviewTransform(value) {
  return (cameraVideo.style.transform = value);
}
export function chooseCamera(value) {
  return (storedCameraId = value);
}
export function clearCameraReopenRequest() {
  return (cameraReopenPending = false);
}
export function replaceCameraStream() {
  return (cameraStream = null);
}
export function requestCameraReopen() {
  return (cameraReopenPending = true);
}
