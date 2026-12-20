// Feeder-zone marking controls and interactions.
import { $, RUNTIME_DOM_NAMES } from "../core/dom.js";
import { showText } from "../i18n/text-bindings.js";
import { showStatus } from "../ui/status.js";
import { storeSettings } from "../state/settings.js";
import { cameraErrorMessage, cameraVideo, isCameraRunning, openCamera } from "../camera/camera.js";
import { cameraOrientation, frameHeight, frameWidth } from "../camera/frame.js";
import {
  markingZone,
  noteZoneOrientation,
  resetZone,
  setMarkingZone,
  setZone,
  setZoneDrag,
  storeZoneForOrientation,
  zone,
  zoneDrag,
  zoneOrientation,
} from "../camera/zone.js";

import { resetMotionBackground } from "../motion/motion.js";
import { drawOverlay, overlayCanvas, pointerToFramePoint } from "./watch-overlay.js";
import { renderZoneControls } from "../camera/zone.js";
let zoneDragStart = null;
let zonePointer = null;
let openingZone = false;
let zoneRequest = 0;

function clearDrag() {
  const pointer = zonePointer;
  zoneDragStart = zonePointer = null;
  setZoneDrag(null);
  if (pointer != null && overlayCanvas.hasPointerCapture?.(pointer)) overlayCanvas.releasePointerCapture(pointer);
}

export function leaveZoneMarking(notice = "") {
  ++zoneRequest;
  if (!markingZone && !zoneDragStart) return;
  clearDrag();
  setMarkingZone(false);
  $("camera-view").classList.remove("is-marking");
  $("zone-toggle").classList.remove("is-on");
  // Reading the canvas size with an empty notice briefly shortens the page and clamps its scroll position.
  showText(RUNTIME_DOM_NAMES.zoneNotice, notice);
  drawOverlay();
}

export function initZoneMarking() {
  overlayCanvas.addEventListener("pointerdown", (pointerEvent) => {
    if (!markingZone || zoneDragStart || pointerEvent.isPrimary === false || pointerEvent.button > 0) return;
    zoneDragStart = pointerToFramePoint(pointerEvent);
    if (!zoneDragStart) return;
    zonePointer = pointerEvent.pointerId;
    overlayCanvas.setPointerCapture(zonePointer);
  });
  function updateDrag(event) {
    const framePoint = pointerToFramePoint(event, true);
    if (!framePoint) return setZoneDrag(null);
    setZoneDrag({
      x: Math.min(zoneDragStart.x, framePoint.x),
      y: Math.min(zoneDragStart.y, framePoint.y),
      w: Math.abs(framePoint.x - zoneDragStart.x),
      h: Math.abs(framePoint.y - zoneDragStart.y),
    });
  }
  overlayCanvas.addEventListener("pointermove", (event) => {
    if (!markingZone || !zoneDragStart || event.pointerId !== zonePointer) return;
    updateDrag(event);
    drawOverlay();
  });
  function handleZonePointerUp(event) {
    if (!markingZone || !zoneDragStart || event.pointerId !== zonePointer) return;
    updateDrag(event);
    const changed = zoneDrag && zoneDrag.w > 30 && zoneDrag.h > 30 && frameWidth() && frameHeight();
    if (changed) {
      setZone({
        x: zoneDrag.x / frameWidth(),
        y: zoneDrag.y / frameHeight(),
        w: zoneDrag.w / frameWidth(),
        h: zoneDrag.h / frameHeight(),
      });
      storeZoneForOrientation(cameraOrientation(), zone);
      noteZoneOrientation(cameraOrientation());
      resetMotionBackground();
      storeSettings();
      renderZoneControls();
    }
    leaveZoneMarking(changed ? "watch.doneTheAppWillLookCloselyThere" : "watch.thatSTooSmallTryAgain");
  }
  overlayCanvas.addEventListener("pointerup", handleZonePointerUp);
  for (const name of ["pointercancel", "lostpointercapture"]) {
    overlayCanvas.addEventListener(name, (event) => {
      if (event.pointerId === zonePointer) leaveZoneMarking();
    });
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) leaveZoneMarking();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && markingZone) leaveZoneMarking();
  });
}
export function initZoneMarking2() {
  async function handleZoneClick() {
    if (openingZone) return;
    if (markingZone) return leaveZoneMarking();
    if (!isCameraRunning()) {
      const request = ++zoneRequest;
      openingZone = true;
      try {
        await openCamera();
        if (request !== zoneRequest || document.hidden) return;
      } catch (error) {
        if (request === zoneRequest) showStatus(cameraErrorMessage(error));
        return;
      } finally {
        openingZone = false;
      }
    }
    setMarkingZone(true);
    $("camera-view").classList.add("is-marking");
    $("zone-toggle").classList.add("is-on");
    showText(RUNTIME_DOM_NAMES.zoneNotice, "watch.dragYourFingerOverThePictureToMarkWhere");
  }
  $("zone-toggle").onclick = handleZoneClick;
  $("zone-clear").onclick = () => {
    leaveZoneMarking();
    resetZone();
    storeZoneForOrientation(
      cameraVideo.videoWidth ? cameraOrientation() : zoneOrientation || cameraOrientation(),
      null,
    );
    resetMotionBackground();
    storeSettings();
    renderZoneControls();
    drawOverlay();
    showText(RUNTIME_DOM_NAMES.zoneNotice, "watch.doneTheAppLooksAtTheWholePictureAgain");
  };
}
