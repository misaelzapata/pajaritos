// Fixed background objects and exclusion checks.
import { overlap } from "../core/geometry.js";
import { log } from "../core/log.js";
import { motionInBox } from "../motion/motion.js";
import { inIgnoredSpot } from "./marked-spots.js";
export let fixedObjects = [],
  fixedCandidates = [];
const intersectionOverUnion = (firstBox, secondBox) => {
  const overlapWidth = Math.max(
      0,
      Math.min(firstBox.x + firstBox.w, secondBox.x + secondBox.w) - Math.max(firstBox.x, secondBox.x),
    ),
    overlapHeight = Math.max(
      0,
      Math.min(firstBox.y + firstBox.h, secondBox.y + secondBox.h) - Math.max(firstBox.y, secondBox.y),
    );
  const intersectionArea = overlapWidth * overlapHeight;
  return intersectionArea / Math.max(1, firstBox.w * firstBox.h + secondBox.w * secondBox.h - intersectionArea);
};

// Treat non-person objects seen at least three times over 20 seconds without motion as background furniture. Motion
// resets the candidate. Person boxes require the explicit watch.nobodyIsHere action instead.
export function isFixedObject(candidateBox) {
  if (inIgnoredSpot(candidateBox)) return true;
  // A still person is never learned as furniture; only the explicit watch.nobodyIsHere action clears that spot.
  if (candidateBox.className === "person") return false;
  // the same object is boxed bigger or smaller depending on how much of it a look includes: a box that mostly holds (or
  // sits in) a known piece of furniture is that furniture -- unless something moved inside it just now (a real person)
  if (
    fixedObjects.some((fixedBox) => overlap(fixedBox, candidateBox) > 0.6) &&
    !motionInBox(candidateBox, Date.now() - 4000)
  )
    return true;
  let fixedCandidate = fixedCandidates.find((candidate) => overlap(candidate, candidateBox) > 0.6);
  if (!fixedCandidate) {
    fixedCandidate = {
      x: candidateBox.x,
      y: candidateBox.y,
      w: candidateBox.w,
      h: candidateBox.h,
      className: candidateBox.className,
      sinceAt: Date.now(),
      n: 0,
    };
    fixedCandidates = [...fixedCandidates.slice(-19), fixedCandidate];
  }
  // it moved: start over
  if (motionInBox(fixedCandidate, fixedCandidate.sinceAt)) {
    fixedCandidate.sinceAt = Date.now();
    fixedCandidate.n = 0;
  }
  fixedCandidate.n++;
  if (fixedCandidate.n >= 3 && Date.now() - fixedCandidate.sinceAt >= 20000) {
    fixedObjects.push(fixedCandidate);
    fixedCandidates = fixedCandidates.filter((otherCandidate) => otherCandidate !== fixedCandidate);
    log(
      `"${fixedCandidate.className}" still at ${Math.round(fixedCandidate.x)},${Math.round(fixedCandidate.y)} (${Math.round(
        fixedCandidate.w,
      )}x${Math.round(fixedCandidate.h)}): part of the scene, ignored`,
    );
    return true;
  }
  return false;
}

export function resetFixedCandidates() {
  return (fixedCandidates = []);
}
export function resetFixedObjects() {
  return (fixedObjects = []);
}
