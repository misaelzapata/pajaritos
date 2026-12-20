// Stateless people and pet sighting rules shared by camera and video scans.
import { overlap } from "../core/geometry.js";

import { GUARDED_CLASSES } from "./guarded-classes.js";

export { GUARDED_CLASSES };

export function guardedSightingReason(box, birdBoxes, frameShortSidePx, petGuardOn) {
  const guardedClass = GUARDED_CLASSES[box.className];
  if (!guardedClass || box.score < guardedClass[1] || (box.className !== "person" && !petGuardOn)) return null;
  if (box.className !== "person" && birdBoxes.some((bird) => bird.score >= box.score * 0.8 && overlap(bird, box) > 0.5))
    return null;
  // A person under this size is too far away to be near the camera.
  if (box.className === "person" && box.h < frameShortSidePx * 0.08) return "small-person";
  return "guarded";
}

export function isGuardedSighting(box, birdBoxes, frameShortSidePx, petGuardOn) {
  return guardedSightingReason(box, birdBoxes, frameShortSidePx, petGuardOn) === "guarded";
}
