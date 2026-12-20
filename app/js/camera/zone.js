// The selected feeder zone and its geometry.
import { $, RUNTIME_DOM_NAMES } from "../core/dom.js";
import { t } from "../i18n/i18n.js";
import { showText } from "../i18n/text-bindings.js";
import { cameraVideo } from "./camera.js";
import { cameraOrientation, frameHeight, frameWidth } from "./frame.js";
import { resetMotionBackground } from "../motion/motion.js";
import { resetFixedCandidates, resetFixedObjects } from "../privacy/fixed-objects.js";
import { resetWeakHits } from "../detection/bird-track.js";
import { resetStillSpots } from "../detection/still-spots.js";
import { drawOverlay } from "../screens/watch-overlay.js";
export let zone = null,
  markingZone = false,
  zoneDrag = null;
// The feeder area is kept for each camera position: turning the phone turns the picture, so an area marked upright
// would land somewhere else sideways. `zone` is the one for the current position.
export let zones = { portrait: null, landscape: null },
  zoneOrientation = null;

export function inZone(birdBox) {
  if (!zone || !$("setting-zone-only").checked) return true;
  const zoneBox = zoneInPixels(),
    marginXPx = zoneBox.w * 0.12,
    marginYPx = zoneBox.h * 0.12,
    centerXPx = birdBox.x + birdBox.w / 2,
    centerYPx = birdBox.y + birdBox.h / 2;
  return (
    centerXPx > zoneBox.x - marginXPx &&
    centerXPx < zoneBox.x + zoneBox.w + marginXPx &&
    centerYPx > zoneBox.y - marginYPx &&
    centerYPx < zoneBox.y + zoneBox.h + marginYPx
  );
}
export function zoneInPixels() {
  return zone
    ? {
        x: zone.x * frameWidth(),
        y: zone.y * frameHeight(),
        w: zone.w * frameWidth(),
        h: zone.h * frameHeight(),
      }
    : null;
}
// The camera turned (or started): use the area marked for this position, or ask for one.
export function syncZoneWithOrientation() {
  if (!cameraVideo.videoWidth) return;
  const nextOrientation = cameraOrientation();
  if (nextOrientation === zoneOrientation) return;
  const previousOrientation = zoneOrientation;
  zoneOrientation = nextOrientation;
  zone = zones[nextOrientation] || null;
  resetMotionBackground();
  resetWeakHits();
  resetFixedObjects();
  resetFixedCandidates();
  resetStillSpots();
  if (previousOrientation && !zone && (zones.portrait || zones.landscape))
    showText(RUNTIME_DOM_NAMES.zoneNotice, "watch.youTurnedThePhoneMarkTheFeedingSpotAgain");
  renderZoneControls();
  drawOverlay();
}

export function noteZoneOrientation(value) {
  return (zoneOrientation = value);
}
export function resetZone() {
  return (zone = null);
}
export function restoreZones(value) {
  return (zones = value);
}
export function setMarkingZone(value) {
  return (markingZone = value);
}
export function setZone(value) {
  return (zone = value);
}
export function setZoneDrag(value) {
  return (zoneDrag = value);
}
export function storeZoneForOrientation(key, value) {
  return (zones[key] = value);
}

export function renderZoneControls() {
  $("zone-clear").hidden = !zone;
  $("zone-toggle").textContent = t(zone ? "watch.changeTheSpot" : "watch.markTheFeedingSpot");
}
