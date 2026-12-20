// Watch-screen overlays and status display.
import { $ } from "../core/dom.js";
import { containedPicture, overlap, picturePoint } from "../core/geometry.js";
import { IS_MULTIVISTA } from "../core/env.js";
import { recentSureBirds } from "../detection/detect.js";
import { minScore } from "../state/settings.js";
import { t } from "../i18n/i18n.js";
import { recording, watching } from "../state/activity.js";
import { frameHeight, frameWidth } from "../camera/frame.js";
import { zoneDrag, zoneInPixels } from "../camera/zone.js";
import { currentSpeciesName } from "../species/visit-verdict.js";
import { blockers } from "../privacy/people-guard.js";
import { birdPresent, lastBox, lastBoxUntil, lookRegion, nearMissBox, nearMissUntil } from "../detection/bird-track.js";
import { drawMarker, nameTag } from "./bird-marker.js";
const BLOCKER_MESSAGES = {
  person: "box.person",
  cat: "box.cat",
  dog: "box.dog",
  horse: "box.horse",
  sheep: "box.sheep",
  cow: "box.cow",
};
export const overlayCanvas = $("camera-overlay"),
  overlayContext = overlayCanvas.getContext("2d");
const geometry = {};
function drawFrameMarker(box, kind, label) {
  // Clip the glow at the edge of the actual picture, including when the video has black bands.
  overlayContext.save();
  overlayContext.translate(geometry.left, geometry.top);
  overlayContext.beginPath();
  overlayContext.rect(0, 0, geometry.width, geometry.height);
  overlayContext.clip();
  drawMarker(
    overlayContext,
    kind,
    box.x * geometry.scale,
    box.y * geometry.scale,
    box.w * geometry.scale,
    box.h * geometry.scale,
    label,
    geometry.width,
    geometry.height,
  );
  overlayContext.restore();
}
// The retained frame object identifies one look, even when the input buffer is reused.
// Other birds get their own corners without inheriting the selected bird's name.
const companions = new WeakMap();
function otherBirdsFor(primary) {
  if (!primary.frame || recentSureBirds.length < 2) return null;
  let boxes = companions.get(primary);
  if (!boxes) {
    boxes = [];
    for (const other of recentSureBirds) {
      if (other.frame !== primary.frame || overlap(primary, other) > 0.5) continue;
      if (boxes.some((previous) => overlap(previous, other) > 0.5)) continue;
      boxes.push(other);
    }
    companions.set(primary, boxes);
  }
  return boxes.length ? boxes : null;
}
function drawRectangle(box) {
  overlayContext.strokeRect(
    geometry.left + box.x * geometry.scale,
    geometry.top + box.y * geometry.scale,
    box.w * geometry.scale,
    box.h * geometry.scale,
  );
}
// Keep a blank canvas or fixed outlines between looks. Video, detection and capture run independently.
let fixedOverlay = null;
function forgetOverlay() {
  fixedOverlay = null;
}
export function initWatchOverlay() {
  overlayCanvas.addEventListener("contextrestored", forgetOverlay);
  document.addEventListener("visibilitychange", forgetOverlay);
  window.addEventListener("pageshow", forgetOverlay);
}
function sameRectangle(a, b) {
  return a === b || (a && b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h);
}
// Overlay coordinates account for the camera preview using object-fit: contain.
export function drawOverlay(prediction = null) {
  const areaWidth = overlayCanvas.clientWidth,
    areaHeight = overlayCanvas.clientHeight;
  if (!areaWidth || !areaHeight) return forgetOverlay();
  // Browser bars can change only the height. Match the integer canvas dimensions even at fractional zoom.
  const pixelRatio = window.devicePixelRatio || 1,
    width = Math.round(areaWidth * pixelRatio),
    height = Math.round(areaHeight * pixelRatio);
  const videoWidth = frameWidth(),
    videoHeight = frameHeight(),
    zoneBox = zoneDrag || zoneInPixels(),
    now = Date.now(),
    showBoxes = watching && $("setting-show-boxes").checked,
    search = showBoxes && IS_MULTIVISTA ? lookRegion : null,
    showBird = showBoxes && lastBox && (prediction || now < lastBoxUntil),
    showNearMiss = showBoxes && nearMissBox && now < nearMissUntil,
    primary = showBird ? lastBox : null,
    marker = showBird ? prediction || lastBox : null,
    label = showBird ? nameTag(currentSpeciesName || t("box.bird")) : "",
    others = showBird && birdPresent ? otherBirdsFor(lastBox) : null;
  // During recording only the same confirmed bird can keep its marker between looks. Check expiry,
  // companions and blockers on every tick, even when the prediction has not moved.
  const fixed =
    watching &&
    !zoneDrag &&
    !blockers.length &&
    !showNearMiss &&
    (!showBird || (recording && !IS_MULTIVISTA && birdPresent && !others));
  if (
    fixed &&
    fixedOverlay &&
    overlayCanvas.width === width &&
    overlayCanvas.height === height &&
    fixedOverlay.areaWidth === areaWidth &&
    fixedOverlay.areaHeight === areaHeight &&
    fixedOverlay.videoWidth === videoWidth &&
    fixedOverlay.videoHeight === videoHeight &&
    sameRectangle(zoneBox, fixedOverlay.zoneBox) &&
    sameRectangle(search, fixedOverlay.search) &&
    primary === fixedOverlay.primary &&
    sameRectangle(marker, fixedOverlay.marker) &&
    label === fixedOverlay.label
  )
    return;
  forgetOverlay();
  if (overlayCanvas.width !== width) overlayCanvas.width = width;
  if (overlayCanvas.height !== height) overlayCanvas.height = height;
  overlayContext.setTransform(width / areaWidth, 0, 0, height / areaHeight, 0, 0);
  overlayContext.clearRect(0, 0, areaWidth, areaHeight);
  containedPicture(videoWidth, videoHeight, areaWidth, areaHeight, geometry);
  if (zoneBox) {
    overlayContext.setLineDash([8, 6]);
    overlayContext.strokeStyle = "#ffbe2e";
    overlayContext.lineWidth = 3;
    drawRectangle(zoneBox);
    overlayContext.setLineDash([]);
  }
  // Always shows recording blockers, including outside debug mode, so watch.nobodyIsHere can correct false detections.
  if (watching)
    for (let index = 0; index < blockers.length; index++) {
      const blocker = blockers[index];
      if (now - blocker.t >= 2500) continue;
      const words = t(BLOCKER_MESSAGES[blocker.name]);
      drawFrameMarker(blocker, "blocker", nameTag(words));
    }
  // The diagnostic search window can cover empty space. It is separate from the bird brackets.
  if (search) {
    overlayContext.strokeStyle = "rgba(255,255,255,.35)";
    overlayContext.lineWidth = 1;
    drawRectangle(search);
  }
  if (showBird) {
    if (others) {
      const threshold = minScore();
      for (const other of others) drawFrameMarker(other, other.score >= threshold ? "bird" : "unsure", "");
    }
    drawFrameMarker(marker, birdPresent ? "bird" : "unsure", label);
  } else if (showNearMiss) {
    drawFrameMarker(nearMissBox, "unsure", t("box.maybeBird"));
  }
  if (fixed) {
    fixedOverlay = {
      areaWidth,
      areaHeight,
      videoWidth,
      videoHeight,
      zoneBox,
      search: search && { ...search },
      primary,
      marker: marker && { x: marker.x, y: marker.y, w: marker.w, h: marker.h },
      label,
    };
  }
}
// Feeder-zone marking controls are owned by screens/zone-marking.js.
export function pointerToFramePoint(event, dragging = false) {
  return picturePoint(
    overlayCanvas.getBoundingClientRect(),
    frameWidth(),
    frameHeight(),
    event.clientX,
    event.clientY,
    dragging,
  );
}
