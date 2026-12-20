// Visual distance checks for species results.
import { frameHeight, frameWidth } from "../camera/frame.js";
export let birdLengthsCm = null;
export function initBirdSizes() {
  fetch("models/tamanos.json")
    .then((response) => (response.ok ? response.json() : null))
    .then((data) => {
      birdLengthsCm = data && data.cm;
    })
    .catch(() => {});
}
const FIELD_OF_VIEW_RADIANS = (65 * Math.PI) / 180;
// Field-guide length is bill tip to tail tip with the bird stretched out; a perched bird (head in, tail angled down)
// spans about 85 % of it -- a 15-16 cm sparrow looks 12-13 cm long on the feeder.
const PERCHED_RATIO = 0.85;
// `longSidePx`: the long side of the camera picture in the pixels the box is measured in (the live camera's, unless given)
export function distanceTo(box, scientificName, longSidePx = Math.max(frameWidth(), frameHeight())) {
  const birdLengthCm = birdLengthsCm && birdLengthsCm[scientificName];
  if (!birdLengthCm || !box || !box.w) return null;
  // focal length in pixels
  const focalLengthPx = longSidePx / (2 * Math.tan(FIELD_OF_VIEW_RADIANS / 2));
  // metres
  return (((PERCHED_RATIO * birdLengthCm) / 100) * focalLengthPx) / Math.max(box.w, box.h);
}
export const FALLBACK_SIZE_SPECIES = "Passer domesticus";
