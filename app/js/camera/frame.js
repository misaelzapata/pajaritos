// Camera frame capture and canvas access.
import { IS_IOS } from "../core/device.js";
import { log } from "../core/log.js";
import { recording, watching } from "../state/activity.js";
import { applyCameraPreviewTransform, cameraVideo } from "./camera.js";
import { syncZoneWithOrientation } from "./zone.js";
import { noteRotationChange } from "./rotation-change.js";
import { resetMotionBackground } from "../motion/motion.js";
import { resetWeakHits } from "../detection/bird-track.js";
import { finishVisit } from "../recording/recorder.js";
import { drawOverlay } from "../screens/watch-overlay.js";
// Gravity gives the actual upright orientation when the screen and camera frame shapes disagree. Calibrate its
// platform sign when watching starts; leave matching shapes unrotated. rotation is the clockwise correction shared
// by upright frames, the CSS preview and stored video metadata, and appears in each diagnostic line.
export let rotation = 0,
  deviceAngle = -1,
  gravitySign = 0,
  sensorRequested = false,
  pendingDeviceAngle = -1,
  pendingSince = 0;
export function cameraOrientation() {
  return frameWidth() >= frameHeight() ? "landscape" : "portrait";
}
const screenRotation = () => {
  try {
    if (screen.orientation && typeof screen.orientation.angle === "number") return screen.orientation.angle;
  } catch (error) {}
  return ((+window.orientation || 0) + 360) % 360;
};
// Request orientation access in the start button handler before awaiting: iOS requires a user gesture.
export function requestMotionSensor() {
  if (sensorRequested || typeof DeviceMotionEvent === "undefined") return;
  sensorRequested = true;
  const subscribeToDeviceMotion = () => window.addEventListener("devicemotion", handleDeviceMotion);
  if (typeof DeviceMotionEvent.requestPermission === "function")
    DeviceMotionEvent.requestPermission()
      .then((permission) => {
        if (permission === "granted") subscribeToDeviceMotion();
        else log("motion sensor: not allowed (an image iOS turns cannot be turned upright)");
      })
      .catch((error) => log("motion sensor: " + ((error && error.message) || error)));
  else subscribeToDeviceMotion();
}
function calibrateMotionSensor(gravityX, gravityY) {
  const screenRotationDegrees = screenRotation(),
    absoluteGravityX = Math.abs(gravityX),
    absoluteGravityY = Math.abs(gravityY),
    isFrameLandscape = cameraVideo.videoWidth > cameraVideo.videoHeight;
  if (
    absoluteGravityX > absoluteGravityY &&
    isFrameLandscape &&
    (screenRotationDegrees === 90 || screenRotationDegrees === 270)
  )
    gravitySign = (gravityX > 0 ? 90 : 270) === screenRotationDegrees ? 1 : -1;
  else if (
    absoluteGravityY > absoluteGravityX &&
    !isFrameLandscape &&
    (screenRotationDegrees === 0 || screenRotationDegrees === 180)
  )
    gravitySign = (gravityY > 0 ? 0 : 180) === screenRotationDegrees ? 1 : -1;
  else
    // it started already turned: the platform's usual sign
    gravitySign = IS_IOS ? -1 : 1;
  log(
    `sensor: g=(${gravityX.toFixed(1)}, ${gravityY.toFixed(1)}) · screen ${screenRotationDegrees}° · image ${
      cameraVideo.videoWidth
    }x${cameraVideo.videoHeight} · sign ${gravitySign}`,
  );
}
function handleDeviceMotion(motionEvent) {
  const gravity = motionEvent.accelerationIncludingGravity;
  if (!gravity || gravity.x == null || gravity.y == null) return;
  if (!gravitySign) {
    if (!watching || !cameraVideo.videoWidth) return;
    calibrateMotionSensor(gravity.x, gravity.y);
  }
  const absoluteGravityX = Math.abs(gravity.x),
    absoluteGravityY = Math.abs(gravity.y),
    dominantGravity = Math.max(absoluteGravityX, absoluteGravityY);
  // Flat or diagonal positions retain the last stable orientation.
  if (dominantGravity < 2.5 || dominantGravity < 1.6 * Math.min(absoluteGravityX, absoluteGravityY)) return;
  // like screen.orientation.angle
  const deviceAngleDegrees =
    absoluteGravityX > absoluteGravityY
      ? gravitySign * gravity.x > 0
        ? 90
        : 270
      : gravitySign * gravity.y > 0
        ? 0
        : 180;
  // Require 2.5 seconds of stable orientation to avoid repeated picture rotations and interrupted visits.
  if (deviceAngleDegrees === deviceAngle) {
    pendingDeviceAngle = -1;
    return;
  }
  if (deviceAngle >= 0) {
    if (deviceAngleDegrees !== pendingDeviceAngle) {
      pendingDeviceAngle = deviceAngleDegrees;
      pendingSince = Date.now();
      return;
    }
    if (Date.now() - pendingSince < 2500) return;
  }
  deviceAngle = deviceAngleDegrees;
  pendingDeviceAngle = -1;
  checkRotation();
}
export function checkRotation() {
  if (!cameraVideo.videoWidth || deviceAngle < 0 || !gravitySign) return;
  const isFrameLandscape = cameraVideo.videoWidth > cameraVideo.videoHeight,
    isDeviceLandscape = deviceAngle % 180 !== 0;
  let nextRotationDegrees = 0;
  // Correct the picture when iOS rotates the screen in the opposite direction.
  if (isFrameLandscape !== isDeviceLandscape) {
    nextRotationDegrees = (((screenRotation() - deviceAngle) % 360) + 360) % 360;
    if (nextRotationDegrees % 180 === 0)
      nextRotationDegrees = ((((isDeviceLandscape ? 0 : 90) - deviceAngle) % 360) + 360) % 360;
  }
  if (nextRotationDegrees === rotation) return;
  rotation = nextRotationDegrees;
  noteRotationChange();
  // the turned copy is a full-size picture held on the GPU: let it go while nothing is turned
  if (!rotation) uprightFrameCanvas.width = uprightFrameCanvas.height = 0;
  resetMotionBackground();
  resetWeakHits();
  uprightFrameUpdatedAt = 0;
  // a visit keeps one orientation
  if (recording) finishVisit();
  applyPreviewRotation();
  syncZoneWithOrientation();
  drawOverlay();
  log(rotation ? `iOS turned the image: turning it upright (${rotation}°)` : "the image is upright again");
}
// the camera picture the right way up: the video itself when nothing is turned, else a turned copy (at most every 40 ms)
const uprightFrameCanvas = document.createElement("canvas"),
  uprightFrameContext = uprightFrameCanvas.getContext("2d");
let uprightFrameUpdatedAt = 0;
export function frameSource() {
  if (!rotation || !cameraVideo.videoWidth) return cameraVideo;
  const nowAt = performance.now();
  if (nowAt - uprightFrameUpdatedAt > 40) {
    uprightFrameUpdatedAt = nowAt;
    const sourceWidthPx = cameraVideo.videoWidth,
      sourceHeightPx = cameraVideo.videoHeight,
      uprightWidthPx = rotation % 180 ? sourceHeightPx : sourceWidthPx,
      uprightHeightPx = rotation % 180 ? sourceWidthPx : sourceHeightPx;
    if (uprightFrameCanvas.width !== uprightWidthPx || uprightFrameCanvas.height !== uprightHeightPx) {
      uprightFrameCanvas.width = uprightWidthPx;
      uprightFrameCanvas.height = uprightHeightPx;
    }
    uprightFrameContext.setTransform(1, 0, 0, 1, uprightWidthPx / 2, uprightHeightPx / 2);
    uprightFrameContext.rotate((rotation * Math.PI) / 180);
    uprightFrameContext.drawImage(cameraVideo, -sourceWidthPx / 2, -sourceHeightPx / 2);
  }
  return uprightFrameCanvas;
}
// The preview uses object-fit: contain; rotation swaps the dimensions used to fit its box.
export function applyPreviewRotation() {
  if (!rotation || !cameraVideo.videoWidth) {
    applyCameraPreviewTransform("");
    return;
  }
  const previewWidthPx = cameraVideo.clientWidth,
    previewHeightPx = cameraVideo.clientHeight,
    sourceWidthPx = cameraVideo.videoWidth,
    sourceHeightPx = cameraVideo.videoHeight;
  const originalScale = Math.min(previewWidthPx / sourceWidthPx, previewHeightPx / sourceHeightPx),
    uprightWidthPx = rotation % 180 ? sourceHeightPx : sourceWidthPx,
    uprightHeightPx = rotation % 180 ? sourceWidthPx : sourceHeightPx,
    rotatedScale = Math.min(previewWidthPx / uprightWidthPx, previewHeightPx / uprightHeightPx);
  applyCameraPreviewTransform(`rotate(${rotation}deg) scale(${rotatedScale / originalScale})`);
}
export function frameWidth() {
  return (rotation % 180 ? cameraVideo.videoHeight : cameraVideo.videoWidth) || 1280;
}
export function frameHeight() {
  return (rotation % 180 ? cameraVideo.videoWidth : cameraVideo.videoHeight) || 720;
}
// Grow a box into a square with a margin, constrained to frameWidthPx and frameHeightPx, which default to the
// camera dimensions.
export function squareAround(
  box,
  marginScale,
  minimumSidePx,
  frameWidthPx = frameWidth(),
  frameHeightPx = frameHeight(),
) {
  let sidePx = Math.max(box.w, box.h) * marginScale;
  sidePx = Math.min(Math.max(sidePx, minimumSidePx), frameWidthPx, frameHeightPx);
  const centerXPx = box.x + box.w / 2,
    centerYPx = box.y + box.h / 2;
  return {
    x: Math.min(Math.max(0, centerXPx - sidePx / 2), frameWidthPx - sidePx),
    y: Math.min(Math.max(0, centerYPx - sidePx / 2), frameHeightPx - sidePx),
    w: sidePx,
    h: sidePx,
  };
}
