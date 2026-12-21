// Stationary detections and background checks.
import { overlap } from "../core/geometry.js";
import { log } from "../core/log.js";
import { changedShareIn, motionInBox } from "../motion/motion.js";
import { frameHeight, frameWidth } from "../camera/frame.js";
import { aroundBox, hasQuickBoxMovement, isQuietLook, isWithinStillBox } from "./never-moved.js";
const STILL_AFTER_MS = 30000;
// Retain timed boxes long enough to recognize intermittent faint detections. Their scores can cross the finder
// threshold between looks; forgetting them too soon restarts the timer indefinitely. Motion in their cells resets
// the timer regardless of the previous sighting time.
const STILL_CANDIDATE_MEMORY_MS = 300000,
  STILL_SPOTS_KEPT = 24;
// spots ignored as still "birds"; boxes being timed
export let stillSpots = [],
  stillCandidates = [];
const samePlace = (firstBox, secondBox) => {
  const tolerancePx = Math.max(4, 0.15 * Math.min(firstBox.w, firstBox.h));
  return (
    Math.abs(firstBox.x + firstBox.w / 2 - secondBox.x - secondBox.w / 2) <= tolerancePx &&
    Math.abs(firstBox.y + firstBox.h / 2 - secondBox.y - secondBox.h / 2) <= tolerancePx &&
    Math.abs(firstBox.w - secondBox.w) <= tolerancePx &&
    Math.abs(firstBox.h - secondBox.h) <= tolerancePx
  );
};
// Return true when candidateBox stays put without local motion for STILL_AFTER_MS, then ignore its spot until its
// box or cells move. Before recording, isStillBirdDoubtful also prevents a stationary box from starting a visit.
export function checkStillBird(candidateBox) {
  const nowAt = Date.now();
  // not seen for a long while: timed again from scratch
  stillCandidates = stillCandidates.filter((candidate) => nowAt - candidate.lastSeenAt < STILL_CANDIDATE_MEMORY_MS);
  let stillCandidate = stillCandidates.find((candidate) => samePlace(candidate, candidateBox));
  if (!stillCandidate) {
    stillCandidate = {
      x: candidateBox.x,
      y: candidateBox.y,
      w: candidateBox.w,
      h: candidateBox.h,
      sinceAt: nowAt,
      lastSeenAt: nowAt,
      n: 0,
    };
    stillCandidates = [...stillCandidates.slice(1 - STILL_SPOTS_KEPT), stillCandidate];
  }
  // something moved there: the count starts over
  if (motionInBox(stillCandidate, stillCandidate.sinceAt, 2)) {
    stillCandidate.sinceAt = nowAt;
    stillCandidate.n = 0;
  }
  stillCandidate.lastSeenAt = nowAt;
  stillCandidate.n++;
  if (stillCandidate.n < 3 || nowAt - stillCandidate.sinceAt < STILL_AFTER_MS) return false;
  stillCandidates = stillCandidates.filter((otherCandidate) => otherCandidate !== stillCandidate);
  addStillSpot(stillCandidate, nowAt);
  log(
    `"bird" ${Math.round(candidateBox.score * 100)} % at ${Math.round(stillCandidate.x)},${Math.round(
      stillCandidate.y,
    )} (${Math.round(stillCandidate.w)}x${Math.round(stillCandidate.h)}) has not moved for ${Math.round(
      (nowAt - stillCandidate.sinceAt) / 1000,
    )} s: ignored`,
  );
  return true;
}
export function addStillSpot(box, sinceAt = Date.now(), { geometric = false } = {}) {
  stillSpots = [
    ...stillSpots.slice(1 - STILL_SPOTS_KEPT),
    { x: box.x, y: box.y, w: box.w, h: box.h, sinceAt, checkedAt: sinceAt, geometric },
  ];
}
// A quiet spot is looked at again only when its surroundings change the way a bird changes them, with the measure
// that judges a visit still: a few flickering cells of plants showing through a still twig must not release the spot
// and let the twig start the same visit again. Each check measures the change since the previous one.
function hasBirdSizedMotion(spot) {
  const changedShare = changedShareIn(aroundBox(spot), spot.checkedAt);
  spot.checkedAt = Date.now();
  return !isQuietLook(changedShare);
}
// Geometric spots follow slow weak drift, such as a shadow, without letting changed pixels re-enable them. Only
// current raw detections can release them: a strong bird immediately, or two independent moved/posture looks.
function keepGeometricSpot(spot, boxes) {
  const near = boxes.filter(
    (box) =>
      box.className === "bird" &&
      box.score >= 0.25 &&
      Math.abs(box.x + box.w / 2 - spot.x - spot.w / 2) <= Math.max(frameWidth() * 0.03, spot.w * 2) &&
      Math.abs(box.y + box.h / 2 - spot.y - spot.h / 2) <= Math.max(frameHeight() * 0.03, spot.h * 2),
  );
  if (near.some((box) => box.score >= 0.7)) return false;
  const now = Date.now();
  if (spot.rearmBox && now - spot.rearmAt > 10000) {
    delete spot.rearmBox;
    delete spot.rearmAt;
  }
  const moving = near.filter((box) => hasQuickBoxMovement(spot, box));
  const movedBox = moving.find((box) => spot.rearmBox && !hasQuickBoxMovement(spot.rearmBox, box)) || moving[0];
  if (movedBox) {
    if (!spot.rearmBox || hasQuickBoxMovement(spot.rearmBox, movedBox)) {
      spot.rearmBox = { ...movedBox };
      spot.rearmAt = now;
    } else if (now - spot.rearmAt >= 250) return false;
    return true;
  }
  delete spot.rearmBox;
  delete spot.rearmAt;
  const box = near.sort(
    (first, second) =>
      Math.hypot(first.x + first.w / 2 - spot.x - spot.w / 2, first.y + first.h / 2 - spot.y - spot.h / 2) -
      Math.hypot(second.x + second.w / 2 - spot.x - spot.w / 2, second.y + second.h / 2 - spot.y - spot.h / 2),
  )[0];
  if (!box) return true;
  Object.assign(spot, { x: box.x, y: box.y, w: box.w, h: box.h });
  return true;
}
// Quiet spots yield to bird-sized motion around them. Learned geometric spots need current bird evidence.
export function checkStillSpots(boxes = []) {
  stillSpots = stillSpots.filter((stillSpot) => {
    if (stillSpot.geometric ? keepGeometricSpot(stillSpot, boxes) : !hasBirdSizedMotion(stillSpot)) return true;
    log(
      `something moved where a still "bird" was (${Math.round(stillSpot.x)},${Math.round(
        stillSpot.y,
      )}): looking there again`,
    );
    return false;
  });
}
export function inStillSpot(candidateBox) {
  return stillSpots.some((stillSpot) =>
    stillSpot.geometric
      ? [stillSpot, stillSpot.rearmBox].some(
          (box) => box && isWithinStillBox(box, candidateBox, { width: frameWidth(), height: frameHeight() }),
        )
      : overlap(stillSpot, candidateBox) > 0.6 &&
        candidateBox.w * candidateBox.h < 2 * stillSpot.w * stillSpot.h &&
        candidateBox.w * candidateBox.h > 0.5 * stillSpot.w * stillSpot.h,
  );
}
export function resetStillSpots() {
  stillSpots = [];
  stillCandidates = [];
}
