// Visit photo selection and image preparation.
import { IS_MULTIVISTA } from "../core/env.js";
import { yieldToPage } from "../core/timing.js";
import { overlap } from "../core/geometry.js";
import { log } from "../core/log.js";
import { isRecorderRunning, recording } from "../state/activity.js";
import { frameHeight, frameWidth, squareAround } from "../camera/frame.js";
import { frameOf } from "../camera/look-frames.js";
import {
  arrivalFrameAt,
  arrivalFrameBox,
  arrivalFrameCanvas,
  arrivalPhotoBox,
  resetArrivalFrame,
} from "../camera/arrival-frame.js";
import { boxInPhoto, drawPhotoCrop, photoCropAround } from "./photo-crop.js";
import { placeOf } from "./cover-choice.js";
import { birdSharpness } from "./sharpness.js";
import { speciesLabels, speciesModel } from "../species/species-model.js";
import { classifyRegion, isWideUnsureBox } from "../species/classify.js";
import { distanceTo } from "../species/distance.js";
import {
  firstSpecies,
  noteClearSpeciesLook,
  noteDistance,
  noteSureClassification,
  noteSureConfidenceSum,
  sureClassifications,
  sureConfidenceSums,
  verdict,
} from "../species/visit-verdict.js";

import { lookMs } from "../finder/finder.js";
import { lastLookAt } from "../detection/look-lock.js";
import { recentSureBirds } from "../detection/detect.js";
import {
  addPhotoCandidate,
  appendSpeciesPhoto,
  noteCandidateEncoding,
  notePhotoBirdBox,
  notePhotoCandidateAt,
  notePhotoJump,
  resetPhotoCandidates,
  rankPhotoCandidates,
  updateRecordedPhoto,
  updateRecordedThumbnail,
  visitRecorder,
} from "../recording/recorder.js";

let otherBirdsTurn = 0;
// Count other species after at least three confident looks so isolated misclassifications in a long visit do not
// add species.
export async function classifyOtherBirds(mainBirdBox, isSlowDevice) {
  // Most looks contain one bird. Sort only current companions, with the same stable order for ties.
  const candidates = recentSureBirds.filter(
    (bird) => bird.t >= lastLookAt && !isWideUnsureBox(bird) && overlap(bird, mainBirdBox) < 0.3,
  );
  if (!candidates.length) return;
  candidates.sort((left, right) => right.score - left.score);
  const otherBirdBoxes = [];
  for (const bird of candidates)
    if (!otherBirdBoxes.some((selected) => overlap(bird, selected) > 0.5)) otherBirdBoxes.push(bird);
  const classificationLimit = Math.min(otherBirdBoxes.length, isSlowDevice ? 1 : 2),
    leadingVerdict = verdict(),
    mainSpeciesIndex = leadingVerdict ? leadingVerdict.i : -1;
  for (let classificationIndex = 0; classificationIndex < classificationLimit && recording; classificationIndex++) {
    const otherBirdBox = otherBirdBoxes[(otherBirdsTurn + classificationIndex) % otherBirdBoxes.length];
    // the recorder's frames first (see yieldToPage)
    if (isRecorderRunning()) {
      await yieldToPage();
      if (!recording) break;
    }
    const speciesPredictions = await classifyRegion(frameOf(otherBirdBox), squareAround(otherBirdBox, 1.25, 48));
    if (!speciesPredictions || !recording) break;
    const [speciesIndex, confidence] = speciesPredictions[0] || [-1, 0];
    if (IS_MULTIVISTA)
      log(
        `other bird ${Math.round(otherBirdBox.score * 100)} % at ${Math.round(otherBirdBox.x)},${Math.round(
          otherBirdBox.y,
        )} (${Math.round(otherBirdBox.w)}x${Math.round(otherBirdBox.h)}): ` +
          (speciesIndex >= 0 ? `${speciesLabels[speciesIndex][2] || speciesLabels[speciesIndex][1]}` : "-") +
          ` · ${otherBirdBoxes.length} besides the main one`,
      );
    // the main species: its own box counts it
    if (speciesIndex < 0 || confidence < 0.45 || speciesIndex === mainSpeciesIndex) continue;
    const sureClassificationCount = (sureClassifications.get(speciesIndex) || 0) + 1;
    noteSureClassification(speciesIndex, sureClassificationCount);
    noteSureConfidenceSum(speciesIndex, (sureConfidenceSums.get(speciesIndex) || 0) + confidence);
    noteClearSpeciesLook(speciesIndex, confidence, speciesModel?.clearConfidence);
    const distanceMeters = distanceTo(otherBirdBox, speciesLabels[speciesIndex][0]);
    if (distanceMeters) noteDistance([speciesIndex, distanceMeters]);
    if (sureClassificationCount === 3 && speciesIndex !== firstSpecies) addSpeciesPhoto(otherBirdBox, speciesIndex);
  }
  otherBirdsTurn += classificationLimit;
}

// Keep up to five ranked candidates beside the arrival photo so the cover can be chosen again at the end.
export const MAX_CANDIDATE_PHOTOS = 5;
// A 4:3 photo of the frame where the finder saw birdBox (the whole frame without one), at most 1600 px wide.
function photoOfFrame(birdBox) {
  const crop = photoCropAround(birdBox, frameWidth(), frameHeight()),
    scale = Math.min(1, 1600 / crop.w),
    photoCanvas = document.createElement("canvas");
  photoCanvas.width = Math.round(crop.w * scale);
  photoCanvas.height = Math.round(crop.h * scale);
  try {
    drawPhotoCrop(photoCanvas.getContext("2d"), frameOf(birdBox), crop, frameWidth(), frameHeight());
    return { canvas: photoCanvas, box: boxInPhoto(birdBox, crop, photoCanvas) };
  } catch (error) {
    photoCanvas.width = photoCanvas.height = 0;
    return null;
  }
}
export function thumbnailOf(photoCanvas) {
  const thumbnailCanvas = document.createElement("canvas");
  thumbnailCanvas.width = photoCanvas.width >= 480 ? 480 : 320;
  thumbnailCanvas.height = thumbnailCanvas.width * 0.75;
  try {
    thumbnailCanvas.getContext("2d").drawImage(photoCanvas, 0, 0, thumbnailCanvas.width, thumbnailCanvas.height);
    const url = thumbnailCanvas.toDataURL("image/jpeg", 0.8);
    return url === "data:," ? null : url;
  } catch (error) {
    // A phone low on canvas memory may still be able to encode the original JPEG.
    return null;
  } finally {
    thumbnailCanvas.width = thumbnailCanvas.height = 0;
  }
}
// Leave the first part of a slow recording alone. Once the recorder stops, there is
// no reason to spend the final photo budget waiting 1.5 s plus another idle second.
function schedulePhoto(canvas, processPhoto) {
  let timer, idle, start;
  const waiting = new Promise((resolve) => {
    start = () => {
      if (idle !== undefined) window.cancelIdleCallback?.(idle);
      clearTimeout(timer);
      start = null;
      resolve();
    };
    timer = setTimeout(
      () => {
        if (window.requestIdleCallback && lookMs > 90) idle = window.requestIdleCallback(start, { timeout: 1000 });
        else start();
      },
      lookMs > 90 ? 1500 : 0,
    );
  });
  const pending = waiting
    .then(processPhoto)
    .catch(() => {
      // Photos are optional. A rejected encoder must not reject the video or its privacy check.
    })
    .finally(() => {
      pending.finishSoon = null;
      canvas.width = canvas.height = 0;
    });
  pending.finishSoon = () => {
    if (!start || recording) return;
    // Yield between pictures, even when several were pending at stop.
    clearTimeout(timer);
    if (idle !== undefined) window.cancelIdleCallback?.(idle);
    idle = undefined;
    timer = setTimeout(() => start?.(), 0);
  };
  return pending;
}
function encodePhoto(photoCanvas, destination) {
  const thumbnail = thumbnailOf(photoCanvas);
  return new Promise((resolve) => {
    const storePhoto = (photoBlob) => {
      updateRecordedThumbnail(destination, thumbnail);
      updateRecordedPhoto(destination, photoBlob);
      resolve();
    };
    try {
      photoCanvas.toBlob(storePhoto, "image/jpeg", 0.9);
    } catch (error) {
      storePhoto(null);
    }
  });
}
export function addCandidatePhoto(visit, birdBox, candidateKind) {
  if (!visit || !birdBox || birdBox === visit.initialPhotoBox) return;
  const nowAt = Date.now();
  if (candidateKind === "best" && nowAt - (visit.lastPhotoCandidateAt || 0) < 2000) return;
  const candidatePhotos = visit.candidatePhotos || resetPhotoCandidates(visit);
  notePhotoCandidateAt(visit, nowAt);
  const frame = photoOfFrame(birdBox);
  if (!frame) return;
  const { canvas, box } = frame;
  const candidatePhoto = {
    t: nowAt,
    birdScore: birdBox.score,
    box: placeOf(birdBox),
    thumb: null,
    photo: null,
  };
  noteCandidateEncoding(
    candidatePhoto,
    schedulePhoto(canvas, () => {
      if (visit.discard) return;
      candidatePhoto.sharpness = birdSharpness(canvas, box);
      rankPhotoCandidates(candidatePhotos);
      if (candidatePhotos.includes(candidatePhoto)) return encodePhoto(canvas, candidatePhoto);
    }),
  );
  addPhotoCandidate(candidatePhotos, candidatePhoto);
}

// Candidate photos favor the largest box movement or size change during a visit; see addCandidatePhoto.
// A visit with little motion keeps its arrival photo.
export function noteActionPhoto(visit, birdBox) {
  const previousBox = visit.lastPhotoBirdBox,
    nowAt = Date.now();
  notePhotoBirdBox(visit, { x: birdBox.x, y: birdBox.y, w: birdBox.w, h: birdBox.h, t: nowAt });
  if (!previousBox || nowAt - previousBox.t > 2500 || birdBox.score < 0.4) return;
  const previousSidePx = Math.max(previousBox.w, previousBox.h, 1);
  const motionAmount =
    Math.hypot(
      birdBox.x + birdBox.w / 2 - previousBox.x - previousBox.w / 2,
      birdBox.y + birdBox.h / 2 - previousBox.y - previousBox.h / 2,
    ) /
      previousSidePx +
    Math.abs(Math.log(Math.max(1, birdBox.w * birdBox.h) / Math.max(1, previousBox.w * previousBox.h))) * 0.5;
  if (motionAmount < 0.5 || motionAmount <= (visit.largestPhotoMotion || 0)) return;
  notePhotoJump(visit, motionAmount);
  addCandidatePhoto(visit, birdBox, "action");
  log(`photo in motion (jump ${motionAmount.toFixed(2)})`);
}
// Write the bird thumbnail data URL and a deferred full-size JPEG to destination.thumb and destination.photo.
// useArrivalFrame prefers an arrival picture from the last four seconds and returns true when used.
export function takePhoto(birdBox, destination, useArrivalFrame = false) {
  let photoCanvas,
    photoBox,
    arrivalFrameUsed = false;
  if (useArrivalFrame && Date.now() - arrivalFrameAt < 4000) {
    // its own copy: the JPEGs are made a moment later (encodePhoto)
    photoCanvas = document.createElement("canvas");
    photoCanvas.width = arrivalFrameCanvas.width;
    photoCanvas.height = arrivalFrameCanvas.height;
    try {
      photoCanvas.getContext("2d").drawImage(arrivalFrameCanvas, 0, 0);
      photoBox = arrivalPhotoBox;
    } catch (error) {
      photoCanvas.width = photoCanvas.height = 0;
      return false;
    } finally {
      resetArrivalFrame();
    }
    log("arrival photo (before entering the zone)");
    arrivalFrameUsed = true;
  } else {
    const frame = photoOfFrame(birdBox);
    if (!frame) return false;
    ({ canvas: photoCanvas, box: photoBox } = frame);
  }
  if (useArrivalFrame) destination.birdScore = (arrivalFrameUsed ? arrivalFrameBox : birdBox)?.score ?? 0;
  pendingPhotos.set(
    destination,
    schedulePhoto(photoCanvas, () => {
      if (destination.discard) return;
      if (useArrivalFrame) destination.sharpness = birdSharpness(photoCanvas, photoBox);
      return encodePhoto(photoCanvas, destination);
    }),
  );
  return arrivalFrameUsed;
}
// photo -> its JPEG encoding, which finishes a moment after the shot
export const pendingPhotos = new WeakMap();
// Another species joined the visit: a photo of it too (at most 4).
export function addSpeciesPhoto(birdBox, speciesIndex) {
  if (!visitRecorder || !visitRecorder.clip || visitRecorder.clip.extras.length >= 4) return;
  const speciesPhoto = {
    i: speciesIndex,
    sci: speciesLabels[speciesIndex][0],
    en: speciesLabels[speciesIndex][1],
    es: speciesLabels[speciesIndex][2],
    t: Date.now(),
    thumb: null,
    photo: null,
  };
  takePhoto(birdBox, speciesPhoto);
  appendSpeciesPhoto(speciesPhoto);
}
