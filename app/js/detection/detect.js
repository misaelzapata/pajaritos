// Frame detection and bird candidate selection.
import { updateRecordingSound } from "../recording/sound-stream.js";
import { IS_MULTIVISTA } from "../core/env.js";
import { yieldToPage } from "../core/timing.js";
import { overlap } from "../core/geometry.js";
import { noteStep, noteStepIfSlow } from "../core/steps.js";
import { log } from "../core/log.js";
import { isRecorderRunning, recording } from "../state/activity.js";
import { minScore, twoInARowScore } from "../state/settings.js";
import { frameHeight, frameSource, frameWidth, squareAround } from "../camera/frame.js";
import { inZone } from "../camera/zone.js";
import {
  keepFrame,
  lookCanvas,
  lookContext,
  resizeLookCanvasHeight,
  resizeLookCanvasWidth,
} from "../camera/look-frames.js";

import { rememberArrivalFrame, resetArrivalFrame } from "../camera/arrival-frame.js";
import { noteDuration } from "../motion/frame-reader.js";
import { builtInFinderTimings, countBuiltInLook } from "../finder/built-in-finder.js";
import { finderSpeeds, noteFinderSpeed, noteSpeedStoredAt, speedStoredAt } from "../finder/catalog.js";
import { finder, lookMs, lookWithTimeout, noteLookMs } from "../finder/finder.js";
import { inNotBirdSpot } from "../privacy/marked-spots.js";
import { guardedSightingReason } from "../privacy/guarded-sighting.js";
import {
  GUARDED_CLASSES,
  addBlocker,
  fullLookStartedAt,
  guardOffUntil,
  notePersonFreeLookAt,
  isPetGuardOn,
  noteBlockersUntil,
  noteFullLookStartedAt,
  noteGuardEndsAt,
  noteLastNobodySeenAt,
  noteNobodySeenAt,
  replaceBlockers,
} from "../privacy/people-guard.js";

import { isFixedObject } from "../privacy/fixed-objects.js";
import { sameCrop } from "./visit-tracker.js";
import { countModelCall } from "./look-lock.js";
import { checkStillSpots, inStillSpot, stillSpots } from "./still-spots.js";
import { markVisitHasBlocker, nextPartRecorder, prerollRecorders, visitRecorder } from "../recording/recorder.js";
import { beginPrivacyLook, keepTrialPoster } from "../recording/privacy-review.js";
import { currentFinderDuty } from "../watch/finder-duty.js";
import { onFirstWatchLook } from "../watch/watch-species.js";
let blockersLoggedAt = 0;

// Number of birds found in the latest look.
export let birdsInLastLook = 0;

// Confident bird boxes from recent looks, with their sighting times; used to classify multiple birds.
export let recentSureBirds = [];

// Enlarge the region for detection and optionally mirror it. keptFrame uses the frame retained by keepFrame instead
// of the live picture. Return boxes in video pixels, or null after a detector failure.
async function lookAtRegion(region, mirrored, keptFrame, tracking) {
  // the recorder's frames first (see yieldToPage)
  if (isRecorderRunning()) await yieldToPage();
  const startedAt = performance.now(),
    isFullLook = region.w >= frameWidth() * 0.99 && region.h >= frameHeight() * 0.99;
  // a downloaded finder: the region squeezed into its square, as in its tests; the basic one: always 480x480 (see loadBuiltInFinder)
  const inputSizePx = (finder && finder.inputSize) || 480;
  if (lookCanvas.width !== inputSizePx || lookCanvas.height !== inputSizePx)
    resizeLookCanvasWidth(resizeLookCanvasHeight(inputSizePx));
  if (mirrored) lookContext.setTransform(-1, 0, 0, 1, lookCanvas.width, 0);
  lookContext.drawImage(
    keptFrame ? keptFrame.c.cv : frameSource(),
    region.x,
    region.y,
    region.w,
    region.h,
    0,
    0,
    lookCanvas.width,
    lookCanvas.height,
  );
  if (mirrored) lookContext.setTransform(1, 0, 0, 1, 0, 0);
  let detections, pixels;
  let input = lookCanvas;
  const detectionStartedAt = performance.now();
  if (
    tracking &&
    recording &&
    keptFrame &&
    !isFullLook &&
    !mirrored &&
    finder?.id === "tuned" &&
    finder.acceptsImageData &&
    inputSizePx === 480
  ) {
    try {
      input = lookContext.getImageData(0, 0, inputSizePx, inputSizePx);
      const words = new Uint32Array(input.data.buffer);
      const previous = tracking.crop;
      if (previous?.finder === finder && sameCrop(previous.pixels, words)) {
        tracking.reused = true;
        return boxesInFrame(previous.detections, region, inputSizePx, mirrored, keptFrame);
      }
      // The worker takes ownership of the input buffer. Keep at most one crop for this recorder.
      pixels = previous?.pixels || new Uint32Array(words.length);
      pixels.set(words);
      tracking.crop = null;
    } catch {
      // Fall back to the ordinary canvas path. A failed inference still fails the pending review.
      input = lookCanvas;
      pixels = tracking.crop = null;
    }
  }
  countModelCall();
  const isBuiltInFinder = !(finder && finder.inputSize);
  // dispatchDelayMs measures page blocking through the next task: crop creation and GPU dispatch (see yieldToPage).
  // Worker inference needs only the crop and its copy on the page; result reads happen later.
  if (IS_MULTIVISTA) yieldToPage().then(() => noteStepIfSlow("dispatchDelayMs", startedAt));
  const finishTiming = currentFinderDuty().start(detectionStartedAt, finder?.threads);
  let dispatchMs;
  try {
    const activeFinder = finder;
    const lookPromise = lookWithTimeout(input, 10, 0.1);
    dispatchMs = performance.now() - startedAt;
    detections = await lookPromise;
    if (
      pixels &&
      detections.length === 1 &&
      detections[0].class === "bird" &&
      detections[0].score >= Math.max(0.7, minScore())
    )
      tracking.crop = { finder: activeFinder, pixels, detections };
  } catch (error) {
    return null;
  } finally {
    finishTiming(!!detections);
    noteStep(isFullLook ? "full look" : mirrored ? "mirrored look" : "look", startedAt);
  }
  onFirstWatchLook?.();
  if (IS_MULTIVISTA && isBuiltInFinder) {
    noteDuration(builtInFinderTimings.page, dispatchMs);
    noteDuration(builtInFinderTimings.roundTrip, performance.now() - startedAt);
    countBuiltInLook();
  }
  // Cap an isolated long look at roughly three times the running estimate so a single stall does not cause
  // prolonged throttling. Sustained slower looks still raise the estimate.
  noteLookMs(lookMs * 0.8 + Math.min(performance.now() - detectionStartedAt, lookMs * 3 + 30) * 0.2);
  // Show the measured speed beside each finder in settings.
  if (finder && Date.now() - speedStoredAt > 20000) {
    noteSpeedStoredAt();
    noteFinderSpeed(Math.round(lookMs));
    try {
      localStorage.setItem("pajaritos-finder-speeds", JSON.stringify(finderSpeeds));
    } catch (error) {}
  }
  return boxesInFrame(detections, region, inputSizePx, mirrored, keptFrame);
}

function boxesInFrame(detections, region, inputSizePx, mirrored, keptFrame) {
  const scaleX = region.w / inputSizePx,
    scaleY = region.h / inputSizePx;
  return detections.map((detection) => {
    const [boxXPx, boxYPx, boxWidthPx, boxHeightPx] = detection.bbox;
    return {
      className: detection.class,
      score: detection.score,
      x: region.x + (mirrored ? inputSizePx - boxXPx - boxWidthPx : boxXPx) * scaleX,
      y: region.y + boxYPx * scaleY,
      w: boxWidthPx * scaleX,
      h: boxHeightPx * scaleY,
      frame: keptFrame,
    };
  });
}

let lastFaintLookAt = 0,
  faintMisses = [];
// A bird-like box below the recording threshold is drawn dashed when showBoxes is enabled.
let outsideLoggedAt = 0,
  lastWeakBird = null,
  lastWeakBirdAt = 0,
  notPersonLoggedAt = 0;
// A speck of a few pixels is image noise, not a bird (a sparrow 4 m away is ~30 px in Full HD).
const isTooSmall = (candidateBox) =>
  Math.min(candidateBox.w, candidateBox.h) < Math.min(frameWidth(), frameHeight()) * 0.012;
// The finder sometimes calls the bird it just saw a "person" (or a pet) in the next look: same place, no bigger than
// the bird. That is the bird; a real person near the feeder is much bigger and still stops the recording.
function isTrackedBird(candidateBox, birdBoxes) {
  const isNearby = (birdBox) =>
    overlap(birdBox, candidateBox) > 0.5 && candidateBox.w * candidateBox.h < 2.5 * (birdBox.w * birdBox.h);
  return (
    birdBoxes.some((birdBox) => birdBox.score >= 0.3 && isNearby(birdBox)) ||
    (lastWeakBird && Date.now() - lastWeakBirdAt < 3000 && isNearby(lastWeakBird))
  );
}

function eligibleBirdBoxes(boxes) {
  return boxes.filter(
    (box) => box.className === "bird" && !isTooSmall(box) && inZone(box) && !inNotBirdSpot(box) && !inStillSpot(box),
  );
}

// Every inference pass applies the same privacy policy before its bird detections can be promoted.
function noteGuardedDetections(boxes, birdBoxes, sightings) {
  for (const detectionBox of boxes) {
    const guardedClass = GUARDED_CLASSES[detectionBox.className];
    const guardReason = guardedSightingReason(
      detectionBox,
      birdBoxes,
      Math.min(frameWidth(), frameHeight()),
      detectionBox.className === "person" ? true : isPetGuardOn(),
    );
    if (!guardReason) continue;
    if (guardReason === "small-person") {
      if (IS_MULTIVISTA && Date.now() - notPersonLoggedAt > 2000) {
        notPersonLoggedAt = Date.now();
        log(
          `person ${Math.round(detectionBox.score * 100)} % of ${Math.round(detectionBox.w)}x${Math.round(
            detectionBox.h,
          )}: too small to be someone (does not block)`,
        );
      }
      continue;
    }
    // The bird just seen, mistaken for a person or a pet.
    if (isTrackedBird(detectionBox, birdBoxes)) {
      if (IS_MULTIVISTA && Date.now() - notPersonLoggedAt > 2000) {
        notPersonLoggedAt = Date.now();
        log(
          `${guardedClass[0]} ${Math.round(detectionBox.score * 100)} % over the bird: it is the bird (does not block)`,
        );
      }
      continue;
    }
    // Furniture the detector mistakes for a person or pet.
    if (isFixedObject(detectionBox)) continue;
    if (IS_MULTIVISTA && Date.now() - blockersLoggedAt > 2000) {
      blockersLoggedAt = Date.now();
      log(
        `${guardedClass[0]} ${Math.round(detectionBox.score * 100)} % at ${Math.round(detectionBox.x)},${Math.round(
          detectionBox.y,
        )} (${Math.round(detectionBox.w)}x${Math.round(detectionBox.h)})`,
      );
    }
    const isPerson = detectionBox.className === "person";
    sightings.sawBlocker = true;
    sightings.sawPerson ||= isPerson;
    noteBlockersUntil(noteGuardEndsAt(isPerson));
    if (isPerson) updateRecordingSound();
    prerollRecorders.forEach((prerollRecorder) => markVisitHasBlocker(prerollRecorder));
    replaceBlockers();
    addBlocker({ ...detectionBox, name: guardedClass[0], t: Date.now() });
    // An arrival photo taken around a person or an enabled pet guard is never used.
    resetArrivalFrame();
  }
}
// `keepLookFrame`: keep the frame (keepFrame), so the box's photo and species come from it; the mirrored and closer
// looks then use that same frame. A look at the whole picture that saw no person or pet is noted in `nobodySeenTimes`.
// Find the best bird in the region and note people and pets. allowAnotherLook retries uncertain detections with
// mirrored and closer crops. Only near misses receive retries; slow devices require a stronger first detection so
// empty scenes cost one look. With a feeder zone, only birds inside or at its edge count, limiting false detections
// from moving objects elsewhere.
export async function detectIn(region, allowAnotherLook = false, keepLookFrame = false, outcome = {}, tracking = null) {
  const sightings = { sawPerson: false, sawBlocker: false };
  let completed = false,
    inferenceSucceeded = true;
  Object.assign(outcome, { completed: false, blocked: false, sawPerson: false, sawBlocker: false });
  const clips = prerollRecorders.map((recorder) => recorder.clip);
  const recordingClip = recording && visitRecorder?.clip;
  if (recordingClip) clips.push(recordingClip);
  // The next part already captures the last two seconds of this part before the cut.
  if (nextPartRecorder?.clip) clips.push(nextPartRecorder.clip);
  const required = !(IS_MULTIVISTA && Date.now() < guardOffUntil);
  const review = beginPrivacyLook(clips, { required });
  let fullFrame = false;
  try {
    // before the copy of the whole frame, too
    if (keepLookFrame && isRecorderRunning()) await yieldToPage();
    const startedAt = Date.now(),
      isFullLook = region.w >= frameWidth() * 0.99 && region.h >= frameHeight() * 0.99;
    fullFrame =
      isFullLook && region.x === 0 && region.y === 0 && region.w === frameWidth() && region.h === frameHeight();
    const keptFrame = keepLookFrame ? keepFrame() : null;
    if (isFullLook) noteFullLookStartedAt(startedAt);
    const boxes = (await lookAtRegion(region, false, keptFrame, tracking)) || null;
    if (isFullLook && fullLookStartedAt === startedAt) noteFullLookStartedAt(0);
    if (!boxes) return null;
    for (let boxIndex = boxes.length - 1; boxIndex >= 0; boxIndex--)
      if (boxes[boxIndex].className === "bird" && isTooSmall(boxes[boxIndex])) boxes.splice(boxIndex, 1);
    if (stillSpots.length) checkStillSpots(boxes);
    // A public recording cannot use another arrival frame. Still filter the birds,
    // inspect every protected class and keep the original full-frame checks below.
    if (!recording || IS_MULTIVISTA) {
      const excludedBirdBoxes = boxes.filter(
        (detectionBox) =>
          detectionBox.className === "bird" &&
          (!inZone(detectionBox) || inNotBirdSpot(detectionBox) || inStillSpot(detectionBox)),
      );
      // a clear bird coming in
      for (const excludedBirdBox of excludedBirdBoxes)
        if (excludedBirdBox.score >= 0.5 && !inNotBirdSpot(excludedBirdBox) && !inStillSpot(excludedBirdBox)) {
          rememberArrivalFrame(excludedBirdBox);
          break;
        }
      if (IS_MULTIVISTA && excludedBirdBoxes.length && Date.now() - outsideLoggedAt > 3000) {
        outsideLoggedAt = Date.now();
        const excludedBirdBox = excludedBirdBoxes[0];
        log(
          `bird ${Math.round(excludedBirdBox.score * 100)} % ${
            inNotBirdSpot(excludedBirdBox)
              ? "in a spot marked not a bird"
              : inStillSpot(excludedBirdBox)
                ? "where nothing has moved for a while"
                : "outside the zone"
          } (not counted) at ${Math.round(excludedBirdBox.x)},${Math.round(excludedBirdBox.y)} (${Math.round(
            excludedBirdBox.w,
          )}x${Math.round(excludedBirdBox.h)})`,
        );
      }
    }
    const birdBoxes = eligibleBirdBoxes(boxes);
    noteGuardedDetections(boxes, birdBoxes, sightings);
    const threshold = minScore();
    const sureBirds = birdBoxes.filter((birdBox) => birdBox.score >= twoInARowScore());
    birdsInLastLook = sureBirds.length;
    // Every bird of the last looks, not only the best one. Keep the original order for classification.
    const birdsSeenAt = Date.now();
    recentSureBirds = recentSureBirds
      .filter((birdBox) => birdsSeenAt - birdBox.t < 3000)
      .concat(sureBirds.map((birdBox) => ({ ...birdBox, t: birdsSeenAt })));
    let bestBirdBox = null;
    for (const birdBox of birdBoxes) if (!bestBirdBox || birdBox.score > bestBirdBox.score) bestBirdBox = birdBox;
    // (while recording, a box that already keeps the visit going needs no more looks: three detections instead of one)
    const requiredScore = recording ? twoInARowScore() : threshold;
    const needsAnotherLook =
      allowAnotherLook &&
      bestBirdBox &&
      bestBirdBox.score < requiredScore &&
      (lookMs < 120 || bestBirdBox.score >= 0.3);
    if (needsAnotherLook) {
      const sidePx = Math.min(region.w, region.h) * 0.8,
        closeRegion = {
          x: region.x + (region.w - sidePx) / 2,
          y: region.y + (region.h - sidePx) / 2,
          w: sidePx,
          h: sidePx,
        };
      for (const [nextRegion, mirrored] of [
        [region, true],
        [closeRegion, false],
      ]) {
        const nextBoxes = await lookAtRegion(nextRegion, mirrored, keptFrame);
        if (!nextBoxes) {
          inferenceSucceeded = false;
          break;
        }
        const nextBirdBoxes = eligibleBirdBoxes(nextBoxes);
        noteGuardedDetections(nextBoxes, nextBirdBoxes, sightings);
        for (const nextBox of nextBirdBoxes)
          if (!bestBirdBox || nextBox.score > bestBirdBox.score) bestBirdBox = nextBox;
        if (bestBirdBox && bestBirdBox.score >= requiredScore) break;
      }
    }
    // A faint 15-30% bird box in the zone can receive one closer look every two seconds when the earlier retries did
    // not run. This retains small distant birds on still scenes and slow devices. A spot with no bird in that closer
    // look waits one minute before another retry.
    const faintLookAt = Date.now();
    if (
      !needsAnotherLook &&
      !recording &&
      !isFullLook &&
      bestBirdBox &&
      bestBirdBox.score >= 0.15 &&
      bestBirdBox.score < 0.3 &&
      faintLookAt - lastFaintLookAt > 2000 &&
      !faintMisses.some((faintMiss) => faintLookAt - faintMiss.t < 60000 && overlap(faintMiss, bestBirdBox) > 0.3)
    ) {
      lastFaintLookAt = faintLookAt;
      const faintBox = bestBirdBox;
      const nextBoxes = await lookAtRegion(
        squareAround(bestBirdBox, 2.5, Math.min(frameWidth(), frameHeight()) * 0.2),
        false,
        keptFrame,
      );
      if (nextBoxes) {
        const nextBirdBoxes = eligibleBirdBoxes(nextBoxes);
        noteGuardedDetections(nextBoxes, nextBirdBoxes, sightings);
        for (const nextBox of nextBirdBoxes) if (nextBox.score > bestBirdBox.score) bestBirdBox = nextBox;
      } else inferenceSucceeded = false;
      if (bestBirdBox.score < 0.3)
        faintMisses = faintMisses
          .filter((faintMiss) => faintLookAt - faintMiss.t < 60000)
          .slice(-9)
          .concat({ x: faintBox.x, y: faintBox.y, w: faintBox.w, h: faintBox.h, t: faintLookAt });
      if (IS_MULTIVISTA)
        log(
          `close look at a faint bird: ${Math.round(faintBox.score * 100)} % → ${Math.round(bestBirdBox.score * 100)} %`,
        );
    }
    completed = inferenceSucceeded;
    if (completed && isFullLook && !sightings.sawPerson) {
      notePersonFreeLookAt(startedAt);
      updateRecordingSound();
    }
    if (completed && isFullLook && !sightings.sawBlocker) {
      noteNobodySeenAt(startedAt);
      noteLastNobodySeenAt(startedAt);
    }
    // The trial skips the normal guard. Only a successful, fresh bird-only pass can supply its own still.
    if (
      !required &&
      recordingClip &&
      completed &&
      !sightings.sawBlocker &&
      !tracking?.reused &&
      bestBirdBox?.score >= Math.max(0.5, minScore()) &&
      boxes.includes(bestBirdBox) &&
      boxes.every((box) => box.className === "bird")
    )
      keepTrialPoster(recordingClip, region, bestBirdBox);
    // A later recorder must not be created from an unverified or blocked result outside the entry snapshots.
    return completed && (!required || !sightings.sawBlocker) ? bestBirdBox : null;
  } finally {
    // A failed retry must not leave its arrival photo available to a later visit.
    if (required && !completed) resetArrivalFrame();
    // A slow retry cannot let the hold from this same look expire before its caller can discard the recording.
    if (required && sightings.sawBlocker) noteBlockersUntil(noteGuardEndsAt(sightings.sawPerson));
    Object.assign(outcome, {
      completed,
      blocked: sightings.sawBlocker,
      sawPerson: sightings.sawPerson,
      sawBlocker: sightings.sawBlocker,
    });
    review.finish({ verified: completed, blocked: required && sightings.sawBlocker, fullFrame });
  }
}

export function replaceLastWeakBird(value) {
  return (lastWeakBird = value);
}
export function replaceLastWeakBirdAt() {
  return (lastWeakBirdAt = Date.now());
}
