// The marks on a picture sent to Multivista: the look region as a thin frame, and what the finder sees as the bird marker.
import { drawMarker } from "../screens/bird-marker.js";
// The marker is sized for a picture this many pixels wide; a wider picture gets a proportionally larger marker, so
// it reads the same when Multivista shows the picture at its own size.
const MARKER_REFERENCE_WIDTH = 768;
const REGION_INK = "#ffffff",
  REGION_LINE_WIDTH = 3,
  REGION_FONT = "bold 16px sans-serif",
  REGION_TEXT_INSET = 4,
  REGION_TEXT_DROP = 18;
export function markerScaleFor(pictureWidth) {
  return Math.max(1, pictureWidth / MARKER_REFERENCE_WIDTH);
}

// marks: [box, kind, label], the box in camera-frame pixels and scale the picture's pixels per frame pixel. kind is
// "region" (where the phone looks) or a kind of bird-marker.js: "bird", "unsure" or "blocker".
export function drawShotMarks(context, marks, scale, pictureWidth, pictureHeight) {
  const markerScale = markerScaleFor(pictureWidth);
  for (const [box, kind, label] of marks) {
    const left = box.x * scale,
      top = box.y * scale,
      width = box.w * scale,
      height = box.h * scale;
    if (kind === "region") {
      context.save();
      context.lineWidth = REGION_LINE_WIDTH;
      context.strokeStyle = context.fillStyle = REGION_INK;
      context.font = REGION_FONT;
      context.strokeRect(left, top, width, height);
      if (label) context.fillText(label, left + REGION_TEXT_INSET, top + REGION_TEXT_DROP);
      context.restore();
    } else drawMarker(context, kind, left, top, width, height, label, pictureWidth, pictureHeight, markerScale);
  }
}
