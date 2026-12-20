// The arrival picture retained for a visit.
import { recording } from "../state/activity.js";
import { frameHeight, frameWidth } from "./frame.js";
import { zoneInPixels } from "./zone.js";
import { frameOf } from "./look-frames.js";
import { boxInPhoto, drawPhotoCrop, photoCropAround } from "../photos/photo-crop.js";
export const arrivalFrameCanvas = document.createElement("canvas"),
  arrivalFrameContext = arrivalFrameCanvas.getContext("2d");
export let arrivalFrameAt = 0,
  arrivalFrameBox = null,
  arrivalPhotoBox = null;
// Retain a clear bird frame just outside the feeder zone before the visit starts for a livelier arrival photo;
// defer encoding.
// Start the next recorder two seconds before splitting a long visit, preserving overlapping video and bird
// tracking. null means no recorder started; false means a second recorder could not start, so recording resumes at
// the cut.
export function rememberArrivalFrame(birdBox) {
  if (recording || Date.now() - arrivalFrameAt < 600) return;
  const zonePixels = zoneInPixels();
  if (!zonePixels) return;
  // near the zone (within its own size around it): a bird coming in
  const centerXPx = birdBox.x + birdBox.w / 2,
    centerYPx = birdBox.y + birdBox.h / 2;
  if (
    centerXPx < zonePixels.x - zonePixels.w ||
    centerXPx > zonePixels.x + 2 * zonePixels.w ||
    centerYPx < zonePixels.y - zonePixels.h ||
    centerYPx > zonePixels.y + 2 * zonePixels.h
  )
    return;
  const crop = photoCropAround(birdBox, frameWidth(), frameHeight()),
    scale = Math.min(1, 1600 / crop.w);
  arrivalFrameCanvas.width = Math.round(crop.w * scale);
  arrivalFrameCanvas.height = Math.round(crop.h * scale);
  drawPhotoCrop(arrivalFrameContext, frameOf(birdBox), crop, frameWidth(), frameHeight());
  arrivalFrameAt = Date.now();
  arrivalFrameBox = { x: birdBox.x, y: birdBox.y, w: birdBox.w, h: birdBox.h, score: birdBox.score };
  arrivalPhotoBox = boxInPhoto(birdBox, crop, arrivalFrameCanvas);
}

export function resetArrivalFrame() {
  return (arrivalFrameAt = 0);
}
