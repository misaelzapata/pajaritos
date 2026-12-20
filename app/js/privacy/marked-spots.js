// Marked background spots and their masks.
import { overlap } from "../core/geometry.js";
import { cameraOrientation, frameHeight, frameWidth } from "../camera/frame.js";
// User-cleared background spots, stored by camera orientation as fractions of the frame.
export let ignoredSpots = { portrait: [], landscape: [] };
// Spots marked as false bird detections in Multivista.
export let notBirdSpots = { portrait: [], landscape: [] };
// Match user-cleared spots at a similar size, even when wind moves something inside them.
export function inIgnoredSpot(candidateBox) {
  return (ignoredSpots[cameraOrientation()] || []).some((ignoredSpot) => {
    const ignoredBox = {
        x: ignoredSpot.x * frameWidth(),
        y: ignoredSpot.y * frameHeight(),
        w: ignoredSpot.w * frameWidth(),
        h: ignoredSpot.h * frameHeight(),
      },
      areaRatio = (candidateBox.w * candidateBox.h) / (ignoredBox.w * ignoredBox.h);
    return overlap(ignoredBox, candidateBox) > 0.6 && areaRatio > 0.35 && areaRatio < 2.8;
  });
}
// a spot where a visit was "not a bird": the same thing there (a cover in the wind) is not one either
export function inNotBirdSpot(candidateBox) {
  return (notBirdSpots[cameraOrientation()] || []).some((notBirdSpot) => {
    const notBirdBox = {
        x: notBirdSpot.x * frameWidth(),
        y: notBirdSpot.y * frameHeight(),
        w: notBirdSpot.w * frameWidth(),
        h: notBirdSpot.h * frameHeight(),
      },
      areaRatio = (candidateBox.w * candidateBox.h) / (notBirdBox.w * notBirdBox.h);
    return overlap(notBirdBox, candidateBox) > 0.5 && areaRatio < 2.5;
  });
  // mostly inside the area where that visit saw its "birds"
}
export function appendIgnoredSpot(target, item) {
  return target.push(item);
}
export function appendNotBirdSpot(target, item) {
  return target.push(item);
}
export function replaceIgnoredSpotsForOrientation(key, value) {
  return (ignoredSpots[key] = value);
}
export function replaceNotBirdSpotsForOrientation(key, value) {
  return (notBirdSpots[key] = value);
}
export function resetIgnoredSpots() {
  return (ignoredSpots = { portrait: [], landscape: [] });
}
export function resetNotBirdSpots() {
  return (notBirdSpots = { portrait: [], landscape: [] });
}
export function restoreIgnoredSpots(value) {
  return (ignoredSpots = value);
}
export function restoreNotBirdSpots(value) {
  return (notBirdSpots = value);
}
