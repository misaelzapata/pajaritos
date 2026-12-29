// Species rechecks of retained visit photos.
import { holdSpeciesModel } from "../species/model-update.js";
import { waitForEvent } from "../core/dom.js";
import { withTimeout, yieldToPage } from "../core/timing.js";
import { overlap } from "../core/geometry.js";
import { log } from "../core/log.js";
import { IS_MULTIVISTA } from "../core/env.js";
import { IS_MOBILE } from "../core/device.js";
import { formatPercent, wireClockTime } from "../i18n/format.js";
import { HISTORY_KEY } from "../storage/local-storage.js";
import { changeVisit, changeVisitFields, storeVisit, visits } from "../storage/visit-store.js";
import { isRecorderRunning, recording, recordingEndedAt, watching } from "../state/activity.js";
import { checksPausedForBattery } from "../watch/battery-pause.js";
import { noteConfirmationLookMs, noteWatchLookMs, recheckPausedForHeat } from "../watch/heat-guard.js";
import { notePhoneRecheckDone, oldestRecheckedVisit, phoneRecheckWait } from "./recheck-pacing.js";
import { minScore, twoInARowScore } from "../state/settings.js";
import { squareAround } from "../camera/frame.js";
import { speciesLabels, speciesModel } from "../species/species-model.js";
import { canRecheckSpecies } from "../species/regions.js";
import { classifyRegion, isWideUnsureBox } from "../species/classify.js";
import { canNameVisit, isClearSpeciesLook } from "../species/naming-rule.js";
import {
  CONFIRMATION_BIRD_SCORE,
  CONFIRMATION_FINDER_NAME,
  IS_TWO_STEP_ENABLED,
  currentConfirmationFinder,
  finder,
  loadConfirmationFinder,
  lookMs,
  lookWithTimeout,
  noteConfirmationLook,
  releaseConfirmationFinderAfterBatch,
  rescaleBirdScore,
  retireConfirmationFinder,
} from "../finder/finder.js";

import { lastSeenAt, signsSince } from "../detection/bird-track.js";
import { dataUrlToBlob, isVisitConfirmationSettled, isVisitListed, visitName } from "../visits/visit-info.js";

import { readableVideo } from "../visits/stored-video.js";
import { addToHistory, readHistory, updateHistory } from "../visits/history.js";
import { autoSaveVisit } from "../export/save-folder.js";
import { thumbnailOf } from "./visit-photos.js";
import { orderCoverCandidates } from "./cover-choice.js";
import { boxInPhoto, drawPhotoCrop, photoCropAround } from "./photo-crop.js";
import { birdSharpness } from "./sharpness.js";
import { videoCoverSearch } from "./video-cover.js";
import { recheckSpeciesChoice } from "./recheck-species.js";
import { uploadVisitData, uploadVisitPhotos } from "../multivista/uploads.js";
import { renderVisits } from "../screens/visits-list.js";
let lastActivityAt, recheckRunning;
// The next visit waiting for its re-check starts this long after the previous one is done; a re-check that something
// stopped is taken again at the next check. On a slow phone that is watching, one re-check keeps it busy for 15-25 s
// (the video decoded, its frames looked at by two finders, the birds named): back to back, a backlog of visits holds
// it at full load for minutes and slows the watch loop's looks several times over, so there it gets a longer pause.
const NEXT_VISIT_MS = 5000,
  SLOW_PHONE_NEXT_VISIT_MS = 30000;
let lastRecheckDoneAt = 0;
const nextVisitMs = () => (watching && lookMs > 90 ? SLOW_PHONE_NEXT_VISIT_MS : NEXT_VISIT_MS);
export function initPhotoRecheckActivity() {
  lastActivityAt = Date.now();
  recheckRunning = false;
}
function recenter(photoCanvas, birdBox) {
  const photoWidthPx = photoCanvas.width,
    photoHeightPx = photoCanvas.height,
    cropWidthPx = Math.min(photoWidthPx, Math.max(birdBox.w * 2.2, (birdBox.h * 2.2 * 4) / 3, photoWidthPx * 0.6)),
    cropHeightPx = Math.min(photoHeightPx, cropWidthPx * 0.75);
  const cropXPx = Math.min(Math.max(0, birdBox.x + birdBox.w / 2 - cropWidthPx / 2), photoWidthPx - cropWidthPx),
    cropYPx = Math.min(Math.max(0, birdBox.y + birdBox.h / 2 - cropHeightPx / 2), photoHeightPx - cropHeightPx);
  const cropCanvas = document.createElement("canvas");
  cropCanvas.width = Math.round(cropWidthPx);
  cropCanvas.height = Math.round(cropHeightPx);
  cropCanvas
    .getContext("2d")
    .drawImage(photoCanvas, cropXPx, cropYPx, cropWidthPx, cropHeightPx, 0, 0, cropCanvas.width, cropCanvas.height);
  return cropCanvas;
}
const toJpegBlob = (photoCanvas) =>
  new Promise((resolve) => {
    try {
      photoCanvas.toBlob((photoBlob) => resolve(photoBlob), "image/jpeg", 0.9);
    } catch (error) {
      resolve(null);
    }
  });
// Add a species after two confident pictures with no conflicting known species at the same spot, or one very
// confident photo. Requiring repeated evidence limits confident errors from a single frame.
const PHOTO_SURE_CONFIDENCE = 0.75,
  PHOTO_VERY_SURE_CONFIDENCE = 0.9;
// Below this finder score in its best photo, a visit's photos show no bird.
const UNCERTAIN_BIRD_SCORE = 0.35;
// Inspect up to eight evenly spaced video frames, at least 0.5 seconds apart, one at a time. Crop each around the
// visit area and pass it to handleFrame(canvas) to find birds missed between photos. A new-species result also
// checks frames 0.2 seconds before and after with handleFrame(canvas, true). The third argument gives the full
// frame long side in canvas pixels for distance estimates, and the fourth provides full-resolution cover sampling
// and cropping (video-cover.js). wholeFrame looks at the
// whole picture instead of the visit area. Return false when shouldContinue stops; skip unreadable or unseekable
// videos.
const MAX_FRAMES = 8,
  MAX_EXTRA_FRAMES = 6;
async function eachVideoFrame(visit, shouldContinue, handleFrame, wholeFrame = false) {
  const videoBlob = await readableVideo(visit);
  // a stored video as it can be read (see checkVideo)
  if (!videoBlob || !shouldContinue()) return !!shouldContinue();
  const videoElement = document.createElement("video"),
    url = URL.createObjectURL(videoBlob);
  videoElement.muted = true;
  videoElement.playsInline = true;
  videoElement.preload = "auto";
  // true: it came; false: it didn't in `timeoutMs`; null: `shouldContinue()` said to stop meanwhile (the visit is looked at again later)
  const waitForVideoEvent = (eventName, timeoutMs) =>
    new Promise((resolve) => {
      const finishWait = (result) => {
        clearInterval(continueInterval);
        clearTimeout(timeout);
        resolve(result);
      };
      const continueInterval = setInterval(() => {
          if (!shouldContinue()) finishWait(null);
        }, 100),
        timeout = setTimeout(() => finishWait(false), timeoutMs);
      waitForEvent(videoElement, eventName).then(
        () => finishWait(true),
        () => finishWait(false),
      );
    });
  try {
    videoElement.src = url;
    const dataLoaded = await waitForVideoEvent("loadeddata", 6000);
    if (dataLoaded === null) return false;
    if (!dataLoaded || !videoElement.videoWidth) return true;
    const durationSeconds =
        isFinite(videoElement.duration) && videoElement.duration > 0
          ? videoElement.duration
          : visit.durationSeconds || 0,
      frameCount = Math.min(MAX_FRAMES, Math.floor(durationSeconds / 0.5));
    // a square 2.5 times the area's longer side, and at least half the picture's short side: a bird landing a little away
    // from the first one fits
    const frameWidthPx = videoElement.videoWidth,
      frameHeightPx = videoElement.videoHeight,
      visitBox = !wholeFrame && visit.birdBox && !visit.rotationDegrees ? visit.birdBox : null;
    const cropPixels = visitBox
      ? squareAround(
          {
            x: visitBox.x * frameWidthPx,
            y: visitBox.y * frameHeightPx,
            w: visitBox.w * frameWidthPx,
            h: visitBox.h * frameHeightPx,
          },
          2.5,
          Math.min(frameWidthPx, frameHeightPx) * 0.5,
          frameWidthPx,
          frameHeightPx,
        )
      : { x: 0, y: 0, w: frameWidthPx, h: frameHeightPx };
    const scale = Math.min(1, 640 / Math.max(cropPixels.w, cropPixels.h)),
      frameCanvas = document.createElement("canvas");
    frameCanvas.width = Math.round(cropPixels.w * scale);
    frameCanvas.height = Math.round(cropPixels.h * scale);
    const frameContext = frameCanvas.getContext("2d");
    const boxInVideo = (canvasBox) => ({
      x: cropPixels.x + canvasBox.x / scale,
      y: cropPixels.y + canvasBox.y / scale,
      w: canvasBox.w / scale,
      h: canvasBox.h / scale,
    });
    const photoAround = (canvasBox) => {
      const videoBox = boxInVideo(canvasBox),
        photoCrop = photoCropAround(videoBox, frameWidthPx, frameHeightPx),
        photoScale = Math.min(1, 1600 / photoCrop.w),
        photoCanvas = document.createElement("canvas");
      photoCanvas.width = Math.round(photoCrop.w * photoScale);
      photoCanvas.height = Math.round(photoCrop.h * photoScale);
      drawPhotoCrop(photoCanvas.getContext("2d"), videoElement, photoCrop, frameWidthPx, frameHeightPx);
      return { canvas: photoCanvas, box: boxInPhoto(videoBox, photoCrop, photoCanvas) };
    };
    const frameTimes = [...Array(frameCount)].map((unusedValue, frameIndex) => [
      ((frameIndex + 0.5) * durationSeconds) / frameCount,
      false,
    ]);
    let extraFrameCount = 0;
    for (let frameIndex = 0; frameIndex < frameTimes.length; frameIndex++) {
      if (!shouldContinue()) return false;
      const [frameTimeSeconds, extraFrame] = frameTimes[frameIndex];
      videoElement.currentTime = frameTimeSeconds;
      const seekFinished = await waitForVideoEvent("seeked", 3000);
      if (seekFinished === null) return false;
      if (!seekFinished) break;
      frameContext.drawImage(
        videoElement,
        cropPixels.x,
        cropPixels.y,
        cropPixels.w,
        cropPixels.h,
        0,
        0,
        frameCanvas.width,
        frameCanvas.height,
      );
      const frameResult = await handleFrame(frameCanvas, extraFrame, Math.max(frameWidthPx, frameHeightPx) * scale, {
        seconds: frameTimeSeconds,
        width: frameCanvas.width,
        height: frameCanvas.height,
        sharpnessOf: (box) => birdSharpness(videoElement, boxInVideo(box)),
        photoAround,
      });
      if (frameResult === false) return false;
      if (frameResult === "more" && extraFrameCount < MAX_EXTRA_FRAMES)
        for (const neighborTimeSeconds of [frameTimeSeconds - 0.2, frameTimeSeconds + 0.2])
          if (
            neighborTimeSeconds > 0 &&
            neighborTimeSeconds < durationSeconds &&
            !frameTimes.some(([existingTimeSeconds]) => Math.abs(existingTimeSeconds - neighborTimeSeconds) < 0.1)
          ) {
            frameTimes.splice(frameIndex + 1, 0, [neighborTimeSeconds, true]);
            extraFrameCount++;
          }
    }
    return true;
  } finally {
    URL.revokeObjectURL(url);
    videoElement.removeAttribute("src");
    try {
      videoElement.load();
    } catch (error) {}
  }
}
// Find birds in a picture; for basic-finder video frames, inspect four corners to retain small birds. Remove
// overlapping duplicates and tiny boxes. Count boxes above minimumScore and classify each. Return the best box and
// counted boxes with species index and confidence, or null when shouldContinue stops.
async function birdsInPhoto(photoCanvas, shouldContinue, namingModel, tileCount = 1, minimumScore = minScore() - 0.15) {
  const photoWidthPx = photoCanvas.width,
    photoHeightPx = photoCanvas.height,
    birdBoxes = [];
  const tileSidePx = Math.min(photoWidthPx, photoHeightPx) * (tileCount > 1 ? 0.6 : 1),
    tileOrigins =
      tileCount > 1
        ? [
            [0, 0],
            [photoWidthPx - tileSidePx, 0],
            [0, photoHeightPx - tileSidePx],
            [photoWidthPx - tileSidePx, photoHeightPx - tileSidePx],
          ]
        : [[0, 0]];
  for (const [tileXPx, tileYPx] of tileOrigins) {
    // the standbys' frames first (see yieldToPage)
    if (isRecorderRunning()) await yieldToPage();
    if (!shouldContinue()) return null;
    let sourceCanvas = photoCanvas;
    if (tileCount > 1) {
      sourceCanvas = document.createElement("canvas");
      sourceCanvas.width = sourceCanvas.height = Math.round(tileSidePx);
      sourceCanvas
        .getContext("2d")
        .drawImage(photoCanvas, tileXPx, tileYPx, tileSidePx, tileSidePx, 0, 0, tileSidePx, tileSidePx);
    }
    let detections = [];
    try {
      detections = await lookWithTimeout(sourceCanvas, 10, 0.2);
    } catch (error) {}
    for (const detection of detections)
      if (detection.class === "bird")
        birdBoxes.push({
          x: tileXPx + detection.bbox[0],
          y: tileYPx + detection.bbox[1],
          w: detection.bbox[2],
          h: detection.bbox[3],
          score: detection.score,
        });
  }
  birdBoxes.sort((leftBox, rightBox) => rightBox.score - leftBox.score);
  const countedBoxes = [];
  for (const candidateBox of birdBoxes)
    if (
      candidateBox.score >= minimumScore &&
      Math.min(candidateBox.w, candidateBox.h) >= Math.min(photoWidthPx, photoHeightPx) * 0.04 &&
      !countedBoxes.some((countedBox) => overlap(countedBox, candidateBox) > 0.6)
    )
      countedBoxes.push(candidateBox);
  for (const birdBox of countedBoxes) {
    if (isRecorderRunning()) await yieldToPage();
    if (!shouldContinue()) return null;
    const speciesPredictions =
      namingModel && speciesModel === namingModel && !isWideUnsureBox(birdBox)
        ? await classifyRegion(photoCanvas, squareAround(birdBox, 1.25, 48, photoWidthPx, photoHeightPx))
        : null;
    [birdBox.i, birdBox.p] = (speciesPredictions && speciesPredictions[0]) || [-1, 0];
  }
  return { bestBox: birdBoxes[0] || null, countedBoxes: countedBoxes };
}
// The boxes whose species count: the finder sees a bird in them at the bar the watch classifies a recording's bird at.
// A box below it (a close look at a known spot takes boxes from 0.2) is counted as a bird but is no look at a species.
const speciesLooks = (countedBoxes, speciesBirdScore) =>
  countedBoxes.filter((birdBox) => birdBox.score >= speciesBirdScore);
// The species surely seen in a picture, by scientific name.
const sureSpeciesOf = (speciesBoxes) => [
  ...new Set(
    speciesBoxes
      .filter((birdBox) => birdBox.i >= 0 && birdBox.p >= PHOTO_SURE_CONFIDENCE)
      .map((birdBox) => speciesLabels[birdBox.i][0]),
  ),
];
// Accumulate confident species evidence: best confidence, confident-picture count, best photo confidence,
// clear-picture count. Return their names.
function noteSureSpecies(countedBoxes, speciesEvidence, isPhoto) {
  const speciesNames = [],
    seenSpecies = new Set(),
    clearSpecies = new Set();
  for (const birdBox of countedBoxes) {
    if (birdBox.i < 0 || birdBox.p < PHOTO_SURE_CONFIDENCE) continue;
    const evidence = speciesEvidence.get(birdBox.i) || { p: 0, n: 0, photo: 0, clear: 0 };
    evidence.p = Math.max(evidence.p, birdBox.p);
    if (isPhoto) evidence.photo = Math.max(evidence.photo, birdBox.p);
    if (isClearSpeciesLook(birdBox.p, speciesModel?.clearConfidence) && !clearSpecies.has(birdBox.i)) {
      evidence.clear++;
      clearSpecies.add(birdBox.i);
    }
    if (!seenSpecies.has(birdBox.i)) evidence.n++;
    speciesEvidence.set(birdBox.i, evidence);
    seenSpecies.add(birdBox.i);
    const classifiedSpeciesName = speciesLabels[birdBox.i][2] || speciesLabels[birdBox.i][1];
    if (!speciesNames.includes(classifiedSpeciesName)) speciesNames.push(classifiedSpeciesName);
  }
  return speciesNames;
}
async function recheckVisit(visit, shouldContinue = () => true) {
  // Counting birds, checking the cover and confirming the visit still work with a different list.
  const namingModel = canRecheckSpecies(visit.pendingBirdList, speciesModel) ? speciesModel : null;
  const photosToRecheck = [
      {
        photo: visit.photo,
        thumb: visit.thumb,
        t: visit.photoTakenAt ?? visit.recordedAt,
        sharpness: visit.photoSharpness,
        suspect: visit.photoSuspect,
        fromVideo: visit.coverFromVideo,
      },
      ...(visit.photos || []),
    ],
    extraPhotos = visit.extras || [],
    photoResults = [],
    speciesEvidence = new Map(),
    // what each photo and frame showed surely, for recheckSpeciesChoice
    pictures = [],
    speciesBirdScore = twoInARowScore();
  const startedAt = performance.now(),
    confirmationRecheck = visitConfirmation(visit);
  let photoCount = 0;
  // the photos of other species taken while recording are counted and named too
  for (const photo of [...photosToRecheck, ...extraPhotos]) {
    if (!shouldContinue()) return false;
    let photoCanvas, bitmap;
    try {
      const sourceBlob = photo.photo || (photo.thumb && dataUrlToBlob(photo.thumb));
      if (!sourceBlob) continue;
      bitmap = await createImageBitmap(sourceBlob);
      if (!shouldContinue()) return false;
      photoCanvas = document.createElement("canvas");
      photoCanvas.width = bitmap.width;
      photoCanvas.height = bitmap.height;
      photoCanvas.getContext("2d").drawImage(bitmap, 0, 0);
    } catch (error) {
      if (photoCanvas) photoCanvas.width = photoCanvas.height = 0;
      continue;
    } finally {
      bitmap?.close?.();
    }
    const photoResult = await birdsInPhoto(photoCanvas, shouldContinue, namingModel);
    if (!photoResult) return false;
    await confirmationRecheck.look(photoCanvas, "photo");
    photoCount++;
    const photoSpeciesBoxes = speciesLooks(photoResult.countedBoxes, speciesBirdScore);
    changeVisit(photo, "birds", photoResult.countedBoxes.length);
    changeVisit(photo, "species", noteSureSpecies(photoSpeciesBoxes, speciesEvidence, true));
    pictures.push({
      isPhoto: true,
      seconds: null,
      birds: photoResult.countedBoxes.length,
      sure: sureSpeciesOf(photoSpeciesBoxes),
    });
    if (extraPhotos.includes(photo)) continue;
    const bestBox = photoResult.bestBox;
    photoResults.push({
      f: photo,
      cv: photoCanvas,
      b: bestBox,
      birdScore: bestBox?.score ?? 0,
      sharpness: photo.sharpness === undefined ? birdSharpness(photoCanvas, bestBox) : photo.sharpness,
      // Older visits marked the whole set doubtful only when every retained photo was from a suspect place.
      suspect: photo.suspect ?? !!visit.suspectCoverPlace,
      fromVideo: photo.fromVideo,
    });
  }
  // In a frame, the boxes are not counted as birds (a reflection, or a bird cut in two at the edges, can look like a
  // second bird): only birds of different species seen surely at once are.
  const photosMs = performance.now() - startedAt,
    frameSpeciesCounts = [];
  const knownSpecies = new Set([
    ...(visit.species && visit.species.sure ? [visit.species.sci] : []),
    ...(visit.otherSpecies || []).map((otherSpeciesResult) => otherSpeciesResult.sci),
  ]);
  // Where each sure bird was in the frames (in the frame square's pixels): the visit's own species, and new ones.
  let unconfirmedBox = null,
    frameNumber = 0;
  // unconfirmedBox: a bird of a new species, seen in one frame so far
  const knownSightings = [],
    newSightings = [];
  // No photo shows the bird, or the cover is of a spot that turned out still: the whole video frames are searched, and
  // eligible video birds can supply a sharper cover (video-cover.js).
  const coverSearch =
    visit.suspectCoverPlace ||
    !photoResults.some((photoResult) => !photoResult.suspect && photoResult.birdScore >= UNCERTAIN_BIRD_SCORE)
      ? videoCoverSearch(visit.suspectCoverPlace || null, minScore())
      : null;
  const framesCompleted = await eachVideoFrame(
    visit,
    shouldContinue,
    async (frameCanvas, confirmationFrame, longSidePx, frame) => {
      if (!confirmationFrame) await confirmationRecheck.look(frameCanvas, "frame");
      let sourceCanvas = frameCanvas,
        cropPixels = { x: 0, y: 0, w: frameCanvas.width };
      // the frames right before and after: a close look where it was (as the watch looks at a bird)
      if (confirmationFrame && unconfirmedBox) {
        cropPixels = squareAround(
          unconfirmedBox,
          2.5,
          Math.min(frameCanvas.width, frameCanvas.height) * 0.3,
          frameCanvas.width,
          frameCanvas.height,
        );
        sourceCanvas = document.createElement("canvas");
        // the finder's size
        sourceCanvas.width = sourceCanvas.height = Math.max(320, Math.round(cropPixels.w));
        sourceCanvas
          .getContext("2d")
          .drawImage(
            frameCanvas,
            cropPixels.x,
            cropPixels.y,
            cropPixels.w,
            cropPixels.h,
            0,
            0,
            sourceCanvas.width,
            sourceCanvas.height,
          );
      }
      // A close crop at a known bird position can use a lower detection threshold.
      const frameResult = await birdsInPhoto(
        sourceCanvas,
        shouldContinue,
        namingModel,
        sourceCanvas === frameCanvas && !(finder && finder.inputSize) ? 2 : 1,
        sourceCanvas === frameCanvas ? undefined : 0.2,
      );
      if (!frameResult) return false;
      const coordinateScale = cropPixels.w / sourceCanvas.width,
        frameSpeciesBoxes = speciesLooks(frameResult.countedBoxes, speciesBirdScore);
      frameSpeciesCounts.push(noteSureSpecies(frameSpeciesBoxes, speciesEvidence, false).length);
      // a close look sees only the spot around one bird: its count says nothing of the rest of the visit's area
      pictures.push({
        isPhoto: false,
        seconds: frame.seconds,
        birds: confirmationFrame ? null : frameResult.countedBoxes.length,
        sure: sureSpeciesOf(frameSpeciesBoxes),
      });
      frameNumber++;
      for (const birdBox of frameSpeciesBoxes)
        if (birdBox.i >= 0 && birdBox.p >= PHOTO_SURE_CONFIDENCE)
          (knownSpecies.has(speciesLabels[birdBox.i][0]) ? knownSightings : newSightings).push({
            i: birdBox.i,
            n: frameNumber,
            x: cropPixels.x + birdBox.x * coordinateScale,
            y: cropPixels.y + birdBox.y * coordinateScale,
            w: birdBox.w * coordinateScale,
            h: birdBox.h * coordinateScale,
          });
      if (coverSearch && sourceCanvas === frameCanvas) coverSearch.consider(frameResult.countedBoxes, frame);
      if (confirmationFrame) return;
      const newSpeciesBox = frameSpeciesBoxes.find(
        (candidateBox) =>
          candidateBox.i >= 0 &&
          candidateBox.p >= PHOTO_SURE_CONFIDENCE &&
          !knownSpecies.has(speciesLabels[candidateBox.i][0]) &&
          speciesEvidence.get(candidateBox.i).n < 2,
      );
      if (newSpeciesBox) {
        unconfirmedBox = newSpeciesBox;
        return "more";
      }
    },
    !!coverSearch,
  );
  if (!framesCompleted) return false;
  const videoCover = coverSearch && coverSearch.best,
    videoCoverBlob = videoCover ? await toJpegBlob(videoCover.canvas) : null;
  // a new species whose every sighting has the visit's own species at that same spot in another frame: that bird, misread
  const isSameSpot = (firstBox, secondBox) =>
    Math.abs(firstBox.x + firstBox.w / 2 - secondBox.x - secondBox.w / 2) < Math.max(firstBox.w, secondBox.w) * 0.75 &&
    Math.abs(firstBox.y + firstBox.h / 2 - secondBox.y - secondBox.h / 2) < Math.max(firstBox.h, secondBox.h) * 0.75;
  for (const [speciesIndex, evidence] of speciesEvidence) {
    const speciesSightings = newSightings.filter((sighting) => sighting.i === speciesIndex);
    if (
      speciesSightings.length &&
      speciesSightings.every((sighting) =>
        knownSightings.some((knownSighting) => knownSighting.n !== sighting.n && isSameSpot(sighting, knownSighting)),
      )
    )
      evidence.contradicted = true;
  }
  // deleted meanwhile
  if (!visits.includes(visit)) return true;
  const framesMs = performance.now() - startedAt - photosMs;
  const previousThumbnail = visit.thumb,
    previousLabel = visitName(visit),
    previousMaxBirds = visit.maxBirds || 1;
  changeVisit(visit, "recheckedAt", Date.now());
  let videoPhoto = null;
  if (videoCoverBlob) {
    videoPhoto = {
      f: {
        photo: videoCoverBlob,
        thumb: thumbnailOf(videoCover.canvas),
        t: visit.recordedAt + Math.round(videoCover.seconds * 1000),
        birds: videoCover.birds,
      },
      cv: videoCover.canvas,
      b: videoCover.box,
      birdScore: videoCover.birdScore,
      sharpness: videoCover.sharpness,
      eligible: true,
      fromVideo: { seconds: Math.round(videoCover.seconds * 10) / 10, ...videoCover.place },
    };
    photoResults.push(videoPhoto);
  }
  const [bestPhoto, ...otherPhotos] = orderCoverCandidates(photoResults, UNCERTAIN_BIRD_SCORE);
  if (bestPhoto) {
    // a species surely seen: a bird
    changeVisit(
      visit,
      "uncertainBird",
      bestPhoto.birdScore < UNCERTAIN_BIRD_SCORE &&
        !(visit.species && visit.species.sure) &&
        !visit.confirmed &&
        !speciesEvidence.size &&
        isVisitListed(visit),
    );
    // off to a side by more than a fifth: re-centred on the bird (not on one of several)
    if (bestPhoto.b && !(bestPhoto.f.birds > 1)) {
      const horizontalOffset =
          Math.abs(bestPhoto.b.x + bestPhoto.b.w / 2 - bestPhoto.cv.width / 2) / bestPhoto.cv.width,
        verticalOffset = Math.abs(bestPhoto.b.y + bestPhoto.b.h / 2 - bestPhoto.cv.height / 2) / bestPhoto.cv.height;
      if (horizontalOffset > 0.2 || verticalOffset > 0.2) {
        const centeredCanvas = recenter(bestPhoto.cv, bestPhoto.b),
          photoBlob = await toJpegBlob(centeredCanvas);
        if (photoBlob)
          bestPhoto.f = {
            photo: photoBlob,
            thumb: thumbnailOf(centeredCanvas),
            t: bestPhoto.f.t,
            birds: bestPhoto.f.birds,
            species: bestPhoto.f.species,
          };
      }
    }
    changeVisitFields(visit, {
      photo: bestPhoto.f.photo,
      thumb: bestPhoto.f.thumb,
      photoBirds: bestPhoto.f.birds,
      photoSpecies: bestPhoto.f.species,
      photoTakenAt: bestPhoto.f.t,
      photoSharpness: bestPhoto.sharpness,
      photoSuspect: !!bestPhoto.suspect,
      suspectCoverPlace: bestPhoto.suspect ? visit.suspectCoverPlace : null,
      coverFromVideo: bestPhoto.fromVideo ?? null,
      photos: otherPhotos.map((photoResult) => ({
        photo: photoResult.f.photo,
        thumb: photoResult.f.thumb,
        t: photoResult.f.t,
        sharpness: photoResult.sharpness,
        suspect: !!photoResult.suspect,
        fromVideo: photoResult.fromVideo,
        birds: photoResult.f.birds,
        species: photoResult.f.species,
      })),
    });
  }
  // A species surely seen that the visit didn't name confirms the watch's unsure guess, or joins the visit's names as
  // recheckSpeciesChoice allows (one bird, one name); the most birds in one picture.
  // The watch's own guess is taken first: once confirmed, it is the name the others are weighed against.
  const addedSpecies = [],
    skipReasons = new Map(),
    isWatchGuess = ([speciesIndex]) => !!visit.species && visit.species.sci === speciesLabels[speciesIndex][0];
  for (const [speciesIndex, evidence] of [...speciesEvidence].sort(
    (leftEvidence, rightEvidence) =>
      isWatchGuess(rightEvidence) - isWatchGuess(leftEvidence) || rightEvidence[1].p - leftEvidence[1].p,
  )) {
    if (
      !(evidence.photo >= PHOTO_VERY_SURE_CONFIDENCE || (!evidence.contradicted && evidence.n >= 2)) ||
      knownSpecies.has(speciesLabels[speciesIndex][0])
    )
      continue;
    // Require clear evidence from separate pictures even when one picture scored very highly.
    if (!canNameVisit(speciesIndex, evidence.contradicted ? 0 : evidence.clear)) continue;
    const choice = recheckSpeciesChoice(
      speciesLabels[speciesIndex][0],
      pictures,
      visit.species || null,
      !!visit.personSpecies || !!visit.species?.sure || (visit.otherSpecies || []).length > 0,
    );
    if (!choice.action) {
      skipReasons.set(speciesIndex, choice.reason);
      continue;
    }
    // Promote a previously uncertain visit guess when confirmed here; do not add the same species again as an
    // alternative.
    if (choice.action === "promote") {
      changeVisit(visit, "species", {
        ...visit.species,
        sure: true,
        confidence: Math.max(visit.species.confidence || 0, Math.round(evidence.p * 100) / 100),
        fromPhotos: true,
      });
      knownSpecies.add(visit.species.sci);
      continue;
    }
    const otherSpeciesResult = {
      i: speciesIndex,
      sci: speciesLabels[speciesIndex][0],
      en: speciesLabels[speciesIndex][1],
      es: speciesLabels[speciesIndex][2],
      n: evidence.n,
      p: Math.round(evidence.p * 100) / 100,
      fromPhotos: true,
    };
    changeVisit(visit, "otherSpecies", [...(visit.otherSpecies || []), otherSpeciesResult]);
    addedSpecies.push(otherSpeciesResult);
    knownSpecies.add(otherSpeciesResult.sci);
  }
  // with its names as they are now: listed, or folded as unconfirmed
  const visibilityChanged = await confirmationRecheck.decide();
  const maxPhotoBirds = Math.max(0, ...[...photosToRecheck, ...extraPhotos].map((photo) => photo.birds || 0)),
    maxFrameSpecies = Math.max(0, ...frameSpeciesCounts);
  changeVisitFields(visit, {
    birdsInPhotos: maxPhotoBirds,
    birdsInVideo: frameSpeciesCounts.length ? maxFrameSpecies : null,
    maxBirds: Math.max(previousMaxBirds, maxPhotoBirds, maxFrameSpecies),
    countedAt: Date.now(),
    pendingBirdList: undefined,
  });
  const labelChanged = visitName(visit) !== previousLabel || visit.maxBirds !== previousMaxBirds;
  if (labelChanged || visibilityChanged) changeVisit(visit, "uploadPending", true);
  if (labelChanged) updateHistory(visit);
  const birdCountText = (birdCount) => (birdCount === 1 ? "bird" : "birds");
  log(
    `photos rechecked · visit of ${wireClockTime(visit.recordedAt)}: ${photoCount} ${
      photoCount === 1 ? "photo" : "photos"
    } (${[...photosToRecheck, ...extraPhotos]
      .filter((photo) => photo.birds != null)
      .map((photo) => photo.birds)
      .join(", ")} ${birdCountText(maxPhotoBirds)})` +
      (frameSpeciesCounts.length
        ? `, ${frameSpeciesCounts.length} video frames (${frameSpeciesCounts.join(", ")} species)`
        : "") +
      (bestPhoto ? `, bird ${Math.round(bestPhoto.birdScore * 100)} %` : "") +
      (addedSpecies.length
        ? " · " +
          addedSpecies
            .map(
              (otherSpeciesResult) =>
                `${otherSpeciesResult.es || otherSpeciesResult.en} in ${otherSpeciesResult.n} (new)`,
            )
            .join(", ")
        : "") +
      [...speciesEvidence]
        .filter(([speciesIndex]) => !knownSpecies.has(speciesLabels[speciesIndex][0]))
        .map(
          ([speciesIndex, evidence]) =>
            ` · not adding ${speciesLabels[speciesIndex][2] || speciesLabels[speciesIndex][1]} in ${evidence.n}` +
            (evidence.contradicted ? " (another species of the visit was there)" : "") +
            (skipReasons.get(speciesIndex) === "named" ? " (one bird: the visit has its name)" : "") +
            (skipReasons.get(speciesIndex) === "likeliest"
              ? ` (one bird: the watch's looks said ${visit.species.es || visit.species.en})`
              : ""),
        )
        .join("") +
      (labelChanged ? ` · now "${visitName(visit)}"${visit.maxBirds > 1 ? ` (${visit.maxBirds} birds)` : ""}` : "") +
      (visit.thumb !== previousThumbnail ? " · new cover" : "") +
      (videoPhoto && bestPhoto === videoPhoto ? ` from the video at ${videoCover.seconds.toFixed(1)} s` : "") +
      (visit.uncertainBird ? " · was it a bird?" : "") +
      ` · ${photoCount ? Math.round(photosMs / photoCount) : "-"} ms/photo, ${
        frameSpeciesCounts.length ? Math.round(framesMs / frameSpeciesCounts.length) : "-"
      } ms/frame`,
  );
  await storeVisit(visit);
  // the list is redrawn only when something on it changed
  if (visit.thumb !== previousThumbnail || labelChanged || visit.uncertainBird || visibilityChanged) renderVisits();
  // Multivista gets the new cover
  if (visit.thumb !== previousThumbnail) uploadVisitPhotos(visit);
  // and the new name and count, or where it is now
  if (labelChanged || visibilityChanged) uploadVisitData(visit);
  return true;
}
// It neither holds nor waits for the observing loop's guard (`lookRunning`). Holding it, a bird landing during a video
// load, a seek or one of its looks would only be looked at when that step ended. Waiting for it, a slow phone would
// never start: the loop looks every one or two seconds even at an empty yard, so when a look takes that long one is
// always running. The finder serves both (a downloaded one queues the looks in its worker, the basic one runs two at
// once); quiet is measured by motion and birds, and the re-check stops at its next step, or wait, when anything moves.
// After 45 seconds without motion, or while not watching, recheck one recent visit at a time. Choose the sharpest
// eligible bird for the cover and recenter it; no bird or confident species uses visits.wasItABird. Count and name
// birds in each photo, add confidently detected species, and retain per-photo and peak bird counts. Stop on motion
// and retry later; countedAt marks completed visits so they are counted once. While the battery runs down it waits,
// and so does a phone that works too hard; a re-check under way then stops at its next step (battery-pause.js,
// heat-guard.js). A phone takes visits in small batches with rests between them (recheck-pacing.js).
async function recheckPhotosWhenIdle() {
  if (!recording) noteWatchLookMs(lookMs);
  if (recheckRunning || !finder || recording || document.visibilityState !== "visible") return;
  if (checksPausedForBattery() || recheckPausedForHeat()) return;
  const now = Date.now();
  if (IS_MOBILE && phoneRecheckWait({ now, watching, recordingEndedAt })) return;
  if (watching && now - Math.max(lastActivityAt, lastSeenAt || 0) < 45000) return;
  if (now - lastRecheckDoneAt < nextVisitMs()) return;
  const oldestVisitAt = oldestRecheckedVisit({ now, isPhone: IS_MOBILE, watching });
  const visit = visits.find(
    (candidateVisit) =>
      !candidateVisit.countedAt &&
      candidateVisit.recordedAt > oldestVisitAt &&
      (candidateVisit.photo || candidateVisit.thumb),
  );
  if (!visit) return;
  // anything that needs the finder again stops it: movement or a bird, the watch starting or stopping, the page hidden
  const startedAt = Date.now(),
    wasWatching = watching,
    selectedFinder = finder;
  const shouldContinue = () =>
    !recording &&
    !(wasWatching && signsSince) &&
    watching === wasWatching &&
    finder === selectedFinder &&
    document.visibilityState === "visible" &&
    lastActivityAt <= startedAt &&
    (lastSeenAt || 0) <= startedAt &&
    !checksPausedForBattery() &&
    !recheckPausedForHeat();
  recheckRunning = true;
  const doneWithModel = holdSpeciesModel();
  let completed = false;
  try {
    completed = await recheckVisit(visit, shouldContinue);
  } catch (error) {
    changeVisit(visit, "recheckedAt", changeVisit(visit, "countedAt", Date.now()));
    changeVisit(visit, "pendingBirdList", undefined);
    log("photo recheck: " + ((error && error.message) || error));
  } finally {
    doneWithModel();
    recheckRunning = false;
  }
  if (!completed) return;
  lastRecheckDoneAt = Date.now();
  const restMs = IS_MOBILE ? notePhoneRecheckDone({ now: lastRecheckDoneAt, watching }) : 0;
  if (restMs) {
    releaseConfirmationFinderAfterBatch();
    log(`photo re-check: a batch of visits done, resting ${Math.round(restMs / 60e3)} min`);
    return;
  }
  // the next visit waiting gets its turn after the pause, not at the next 20 s check
  setTimeout(recheckPhotosWhenIdle, nextVisitMs());
}
export function initPhotoRecheck() {
  setInterval(recheckPhotosWhenIdle, 20000);
}
async function confirmationLookScore(selectedFinder, frameCanvas) {
  if (isRecorderRunning()) await yieldToPage();
  // A new recording may have begun during the page yield or image decode.
  if (recording || selectedFinder !== currentConfirmationFinder()) return null;
  let detections;
  noteConfirmationLook();
  const lookStartedAt = performance.now();
  try {
    detections = await withTimeout(selectedFinder.detect(frameCanvas, 10, 0.2), 20000);
    noteConfirmationLookMs(performance.now() - lookStartedAt);
  } catch (error) {
    // A stopped or silent worker is not asked again. The visits behind this one stay listed.
    retireConfirmationFinder(selectedFinder);
    throw error;
  } finally {
    noteConfirmationLook();
  }
  return Math.max(
    0,
    ...detections
      .filter((detection) => detection.class === "bird")
      .map((detection) =>
        selectedFinder.birdThreshold
          ? rescaleBirdScore(detection.score, selectedFinder.birdThreshold)
          : detection.score,
      ),
  );
}
// Update list visibility and history counts, and log the decision. changeSource selects side effects: new leaves
// uploading to the caller; recheck leaves storage, redraw and notification to the idle recheck; otherwise this
// function handles all three. undecidedReason says, for the log, why the second finder did not decide. Return whether
// visibility changed.
export function setVisitConfirmation(visit, isHidden, confirmation, changeSource, undecidedReason = "") {
  const hasMoved = !!visit.unconfirmed !== isHidden;
  changeVisit(visit, "unconfirmed", isHidden);
  // (`false`, not a deleted field: a stored change is laid over the record)
  changeVisit(visit, "confirmation", confirmation);
  if (isHidden || (confirmation && confirmation.by)) changeVisit(visit, "uncertainBird", false);
  const visitHistory = readHistory() || [],
    historyIndex = visitHistory.findLastIndex((historyEntry) => historyEntry[0] === visit.recordedAt);
  if (isHidden && historyIndex >= 0) {
    visitHistory.splice(historyIndex, 1);
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(visitHistory));
    } catch (caughtError) {}
  }
  if (!isHidden && historyIndex < 0) addToHistory(visit);
  if (hasMoved && !isHidden) autoSaveVisit(visit);
  const confirmationDetails = confirmation || {},
    logPrefix = `two-step · visit of ${wireClockTime(visit.recordedAt)}`;
  log(
    confirmationDetails.by === "second-finder"
      ? `${logPrefix} confirmed: ${CONFIRMATION_FINDER_NAME} sees a bird ${formatPercent(
          confirmationDetails.score,
        )} in ${confirmationDetails.where === "frame" ? "a video frame" : "a photo"}`
      : confirmationDetails.by === "person"
        ? `${logPrefix}: ${isHidden ? "marked not a bird, kept and hidden" : "marked a bird, listed"}`
        : isHidden
          ? `${logPrefix} unconfirmed: ${CONFIRMATION_FINDER_NAME} ${formatPercent(
              confirmationDetails.score,
            )} in its photos${confirmationDetails.frames ? " and video frames" : ""} (needs ${formatPercent(
              CONFIRMATION_BIRD_SCORE,
            )}) · kept and hidden`
          : `${logPrefix} undecided: ${
              undecidedReason || CONFIRMATION_FINDER_NAME + " failed to look at it"
            } · stays listed`,
  );
  if (changeSource !== "recheck") {
    storeVisit(visit);
    renderVisits();
  }
  if (!changeSource) {
    changeVisit(visit, "uploadPending", true);
    uploadVisitData(visit);
  }
  return hasMoved;
}
// Two-step confirmation. The finder that watches starts some recordings on things that are not birds (an ant close
// to the lens, a dry leaf, a crumb), and the species model can give one of them a bird's name. So every recorded
// visit is confirmed afterwards, never while it records, by a second finder (CONFIRMATION_FINDER_NAME) that sees a bird
// at CONFIRMATION_BIRD_SCORE in one of its photos when the visit ends, or in a frame of its video in the idle re-check.
// A name never confirms a visit. On 1,392 stored visits this folds 26 of the 31 that are not birds and 14 of the 1,361
// real birds (1.0 %), for about 0.7 s of the second finder per look on an Android.
// A visit that is not confirmed is kept whole and folded at the end of the list, where a person can say it was a bird.
// On the record: unconfirmed (true: folded) and confirmation {by: "second-finder", "person" or null; score: the second
// finder's best bird; where: "photo" or "frame"; frames: true once the video's frames were looked at; pending: true
// while the first look runs; bird: false when a person said it was not a bird}. Records of older versions may hold
// by: "usual-name": the idle re-check looks at those again. The second finder's person boxes are not read: privacy
// stays with the finder that watches. New visits can be confirmed locally on the phone.
// A visit being saved: folded while the second finder looks at its photos (true: the caller stores it, then calls
// confirmVisitFromPhotos). When the second finder is not loaded yet, the visit is listed and the idle re-check decides.
export function prepareVisitConfirmation(visit) {
  if (!IS_TWO_STEP_ENABLED) return false;
  if (recording || !currentConfirmationFinder()) {
    // Keep it listed while offline or busy. Only new public visits opt into the idle check.
    changeVisit(visit, "confirmation", { by: null, requested: true });
    if (!recording) loadConfirmationFinder();
    return false;
  }
  changeVisit(visit, "unconfirmed", true);
  changeVisit(visit, "confirmation", { by: null, pending: true });
  return true;
}
// The photos, one look each until one confirms. A recording that starts meanwhile stops the looks: the next visit gets
// the phone, and this one is left to the idle re-check, which only runs while nothing records.
export async function confirmVisitFromPhotos(visit) {
  const selectedFinder = currentConfirmationFinder();
  let confirmationScore = null,
    wasInterrupted = false,
    finderFailed = false;
  for (const photoSource of selectedFinder ? [visit, ...(visit.photos || []), ...(visit.extras || [])] : []) {
    if (confirmationScore >= CONFIRMATION_BIRD_SCORE) break;
    if (recording) {
      wasInterrupted = true;
      break;
    }
    let photoBitmap, photoCanvas;
    try {
      const photoBlob = photoSource.photo || (photoSource.thumb && dataUrlToBlob(photoSource.thumb));
      if (!photoBlob) continue;
      photoBitmap = await createImageBitmap(photoBlob);
      if (!visits.includes(visit) || !visit.confirmation?.pending) return;
      if (recording) {
        wasInterrupted = true;
        break;
      }
      photoCanvas = document.createElement("canvas");
      photoCanvas.width = photoBitmap.width;
      photoCanvas.height = photoBitmap.height;
      photoCanvas.getContext("2d").drawImage(photoBitmap, 0, 0);
      photoBitmap.close?.();
      photoBitmap = null;
      const score = await confirmationLookScore(selectedFinder, photoCanvas);
      if (score == null) {
        wasInterrupted = true;
        break;
      }
      confirmationScore = Math.max(confirmationScore || 0, score);
    } catch (caughtError) {
      wasInterrupted = true;
      // The finder itself failed, not this photo: the other photos would only repeat the wait.
      if (selectedFinder !== currentConfirmationFinder()) {
        finderFailed = true;
        break;
      }
    } finally {
      photoBitmap?.close?.();
      if (photoCanvas) photoCanvas.width = photoCanvas.height = 0;
    }
  }
  // deleted, or a person answered meanwhile
  if (!visits.includes(visit) || !(visit.confirmation && visit.confirmation.pending)) return;
  if (confirmationScore >= CONFIRMATION_BIRD_SCORE)
    setVisitConfirmation(
      visit,
      false,
      { by: "second-finder", score: +confirmationScore.toFixed(2), where: "photo" },
      "new",
    );
  else if (confirmationScore != null && !wasInterrupted)
    // stays folded; the re-check looks at its video's frames
    setVisitConfirmation(visit, true, { by: null, score: confirmationScore }, "new");
  // it could not look at every photo: listed until the idle re-check decides
  else
    setVisitConfirmation(
      visit,
      false,
      { by: null, requested: true },
      "new",
      wasInterrupted && !finderFailed
        ? `another visit started before ${CONFIRMATION_FINDER_NAME} looked at it`
        : `${CONFIRMATION_FINDER_NAME} failed to look at it`,
    );
}
// The idle re-check's part, for a visit not settled yet: the second finder looks at the pictures the re-check already
// cuts (the photos, unless it did when the visit ended; then the frames of the video, each a square around the
// visit's area) until one confirms. decide() is called once the re-check has the visit's names.
const CONFIRMATION_LOAD_WAIT_MS = 60000;
function visitConfirmation(visit) {
  // Enabling local confirmation never reclassifies the existing public library.
  const needsConfirmation =
      IS_TWO_STEP_ENABLED && (IS_MULTIVISTA || !!visit.confirmation) && !isVisitConfirmationSettled(visit),
    // The re-check holds the species model while it works. A download that stalls must not hold it as well:
    // past the limit the visit is treated as one the second finder could not look at.
    finderLoadPromise = needsConfirmation
      ? withTimeout(loadConfirmationFinder(), CONFIRMATION_LOAD_WAIT_MS).catch(() => null)
      : Promise.resolve(null);
  // Prior versions could round a negative 0.399 to 0.40. An unsettled
  // result at the threshold must be measured again before it can confirm.
  const previous = visit.confirmation?.score;
  const werePhotosChecked = Number.isFinite(previous) && previous >= 0 && previous < CONFIRMATION_BIRD_SCORE;
  let confirmationScore = werePhotosChecked ? visit.confirmation.score : null,
    bestScoreSource = "photo",
    finderFailed = false;
  return {
    async look(frameCanvas, pictureKind) {
      const selectedFinder = await finderLoadPromise;
      if (
        !selectedFinder ||
        confirmationScore >= CONFIRMATION_BIRD_SCORE ||
        (pictureKind === "photo" && werePhotosChecked)
      )
        return;
      try {
        const score = await confirmationLookScore(selectedFinder, frameCanvas);
        if (score == null) return;
        confirmationScore = Math.max(confirmationScore || 0, score);
        if (confirmationScore >= CONFIRMATION_BIRD_SCORE) bestScoreSource = pictureKind;
      } catch (caughtError) {
        // Pictures it never saw cannot fold a visit.
        if (selectedFinder !== currentConfirmationFinder()) finderFailed = true;
      }
    },
    async decide() {
      if (!needsConfirmation || !IS_TWO_STEP_ENABLED || isVisitConfirmationSettled(visit)) return false;
      // it could not look: listed
      const cannotDecide = finderFailed && !(confirmationScore >= CONFIRMATION_BIRD_SCORE);
      if (!(await finderLoadPromise) || confirmationScore == null || cannotDecide)
        return !!visit.unconfirmed && setVisitConfirmation(visit, false, null, "recheck");
      if (confirmationScore >= CONFIRMATION_BIRD_SCORE)
        return setVisitConfirmation(
          visit,
          false,
          { by: "second-finder", score: +confirmationScore.toFixed(2), where: bestScoreSource },
          "recheck",
        );
      return setVisitConfirmation(visit, true, { by: null, score: confirmationScore, frames: true }, "recheck");
    },
  };
}
// Unconfirmed visits remain folded at the list end with their normal actions and visits.yesItWasABird.
export function noteActivity(value) {
  return (lastActivityAt = value);
}
