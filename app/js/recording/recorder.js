// Media recording setup, chunks and clip state.
import { technicalDetail } from "../i18n/i18n.js";
import { $ } from "../core/dom.js";
import { STALL_MS } from "../core/env.js";
import { IS_IOS, recordingMimeType } from "../core/device.js";
import { median } from "../core/geometry.js";
import { noteStep } from "../core/steps.js";
import { log } from "../core/log.js";
import { showStatus } from "../ui/status.js";
import { beginStore, recording, setRecording, watching } from "../state/activity.js";
import { cameraStream, isCameraRunning } from "../camera/camera.js";
import { cameraOrientation, frameHeight, frameWidth, rotation } from "../camera/frame.js";
import { isRotationSettling } from "../camera/rotation-change.js";
import { zone } from "../camera/zone.js";
import { speciesLabels, speciesModel } from "../species/species-model.js";
import { selectedRegion } from "../species/selected-list.js";
import { FALLBACK_SIZE_SPECIES, distanceTo } from "../species/distance.js";
import {
  boxSizes,
  clearClassifications,
  countSpeciesLook,
  distances,
  finalVerdict,
  firstSpecies,
  maxBirds,
  otherSpecies,
  replaceBoxSizes,
  replaceClearClassifications,
  replaceDistances,
  replaceFirstSpecies,
  replaceLastClassifiedAt,
  replaceMaxBirds,
  replaceSureClassifications,
  replaceSureConfidenceSums,
  replaceVoteCount,
  replaceVotes,
  resetCurrentSpeciesName,
  speciesCandidates,
} from "../species/visit-verdict.js";
import { forgetLooks, takePrerollLooks } from "../species/preroll-looks.js";

import { finder, lookMs } from "../finder/finder.js";
import {
  cleanTrialRestart,
  fullLookStartedAt,
  guardEndsAt,
  guardOffUntil,
  isBlockerAPerson,
  isGuardActive,
  lastNobodySeenAt,
  nobodySeenTimes,
  outsideMotionTimes,
} from "../privacy/people-guard.js";

import { lookRunning, lookStartedByMotion } from "../detection/look-lock.js";
import {
  keepBox,
  lastBox,
  lastBoxUntil,
  lastSeenAt,
  nearMissUntil,
  noteBoxExpiry,
  resetBox,
  resetSigns,
  signsSince,
  weakHits,
} from "../detection/bird-track.js";

import { MAX_CANDIDATE_PHOTOS, takePhoto } from "../photos/visit-photos.js";
import { compareCoverQuality, placeOf } from "../photos/cover-choice.js";
import { arrivalFrameBox } from "../camera/arrival-frame.js";
import { streamForRecording } from "./sound-stream.js";
import { videoBitsPerSecond } from "./bitrate.js";
import { standbyRecorderLimit } from "./standby-limit.js";
import { cameraFrameStats, noteRecorderEvent } from "./freeze-monitor.js";
import { checkPrivacyAtEnd } from "./end-check.js";
import { setOverlappingClip } from "./privacy-review.js";
import { beginVisitStream } from "../multivista/visit-stream.js";
import { storeRecording } from "./finish-recording.js";
import { reportRecordingResult } from "../watch/camera-changes.js";
export let visitRecorder = null;
export let visitStartedAt = 0;
export let bestScore = 0;
// when the last visit started (a standby became it): for 1.5 s after, a slow phone leaves out what can wait (inArrivalWindow)
let prerollAdoptedAt = 0;
// the last faint sign of the bird while recording: a weak box or movement where it was (see tick)
// A faint detection or local motion extends the visit only within its limit after the last sure look.
export let lastRecordingSignAt = 0;

// Block new visits until makeSpaceForRecording confirms room; a failed save invalidates the previous estimate.
export let outOfSpace = false;

// For 1.5 seconds after visit start on a slow device, defer candidate photos, diagnostic pictures and page-based
// species inference. Bird and full-frame privacy detection continue.
export function inArrivalWindow() {
  return lookMs > 90 && Date.now() - prerollAdoptedAt < 1500;
}
let recorderConfigurationReported = false;
// A stopped track may leave the encoder inactive without a final data or stop event.
const STOP_TIMEOUT_MS = 8000;
async function completeRecording(recorder, timedOut = false) {
  const clip = recorder.clip;
  if (!recorder.isVisit || clip.closed) return;
  clip.closed = true;
  if (visitRecorder === recorder && recording) finishVisit();
  clearTimeout(clip.stopTimer);
  let result;
  try {
    result = await storeRecording(recorder);
  } catch {
    result = "store failed";
  }
  if (timedOut && (result === "empty data" || result === "stored")) result = "stop timeout";
  reportRecordingResult(clip.started, result, recorder);
}
// Each recorder owns its chunks and metadata, isolating late stop events when a maximum-length clip starts a new part.
// createRecorder returns the recorder or an error object.
function createRecorder() {
  const video = cameraStream.getVideoTracks()[0],
    recordingStream = streamForRecording(cameraStream, video),
    audio = recordingStream.getAudioTracks(),
    audioTracks = audio.length,
    mimeType = recordingMimeType(audioTracks > 0),
    startedAt = performance.now();
  // a camera that does not report its size counts as 720p: a modest rate, neither the floor nor Full HD's
  const trackSettings = (video || { getSettings: () => ({}) }).getSettings(),
    fps = trackSettings.frameRate || 30,
    bitsPerSecond = videoBitsPerSecond(trackSettings.width || 1280, trackSettings.height || 720, fps);
  let recorder;
  try {
    recorder = mimeType
      ? new MediaRecorder(recordingStream, { mimeType: mimeType, videoBitsPerSecond: bitsPerSecond })
      : new MediaRecorder(recordingStream, { videoBitsPerSecond: bitsPerSecond });
  } catch (error) {
    return { error: error };
  }
  recorder.videoTrack = recordingStream === cameraStream ? video : recordingStream.getVideoTracks()[0];
  recorder.audioTrack = audio[0];
  const visit = (recorder.clip = {
    rotationDegrees: rotation,
    started: Date.now(),
    chunks: [],
    bytes: 0,
    thumb: null,
    photo: null,
    extras: [],
    confidence: 0,
    species: null,
    ended: 0,
    fps: Math.round(fps) || null,
    audioTracks,
    birdBox: null,
  });
  recorder.ondataavailable = (chunkEvent) => {
    if (!visit.closed && chunkEvent.data && chunkEvent.data.size) {
      visit.chunks.push(chunkEvent.data);
      visit.bytes += chunkEvent.data.size;
    }
  };
  // a standby recorder that never became a visit is just dropped
  recorder.onstop = () => queueMicrotask(() => completeRecording(recorder));
  recorder.onerror = () => {
    if (visitRecorder === recorder && recording) finishVisit();
    else if (!recorder.isVisit) releasePreroll(recorder);
  };
  try {
    recorder.start(1000);
  } catch (error) {
    return { error: error };
  } finally {
    noteStep("new recorder", startedAt);
    noteRecorderEvent("new");
  }
  if (!recorderConfigurationReported) {
    recorderConfigurationReported = true;
    log(
      `recorder: ${recorder.mimeType || mimeType || "browser default"} · ${Math.round(bitsPerSecond / 1e5) / 10} Mb/s`,
    );
  }
  return recorder;
}
// The seconds before the bird: a recorder started when the finder sees the bird misses a quick visit (Safari needs about
// a second to start one), so the bird would be in the photo but not in the video.
// Two standbys start half a period apart, so the older one holds the last four to eight seconds: a bird the
// finder takes a few seconds to score still has its landing in the video. A single standby needs a longer window
// to keep the arrival through slower background looks. Chunks stay in memory until adoption or expiry. Privacy,
// stream and rotation checks apply throughout the window.
export const PREROLL_LIFETIME_MS = 8000,
  PREROLL_MAX_AGE_MS = 12000,
  PREROLL_OVERLAP_MS = 1500;
const SINGLE_PREROLL_MIN_MS = 9000;
export let prerollRecorders = [],
  maxPrerollRecorders = 2,
  prerollUnavailable = false;
// How long one lives: long enough for the decision on a bird (a look, two more on a near miss, the whole-picture look,
// the wait before the next look) to come while the oldest still holds the arrival. A slow finder needs longer.
const prerollLifetimeMs = (limit) =>
  Math.max(limit === 1 ? SINGLE_PREROLL_MIN_MS : PREROLL_LIFETIME_MS, 1500 + 5 * lookMs + (zone ? 1000 : 2000));
// Keep standbys while a motion-triggered look runs, a faint bird waits for another look, or a near miss is less
// than three seconds old. PREROLL_MAX_AGE_MS still limits memory so arrival frames remain available until the
// decision.
export function isBirdDecisionPending() {
  return (lookRunning && lookStartedByMotion) || weakHits > 0 || Date.now() < nearMissUntil + 1500;
}
// Privacy for the seconds before: a standby holds frames that no look checked for people. Something person-sized that
// moved outside the zone during its life (inside it, the bird looks see it) must be followed within privacyCoverageWindowMs() by a
// whole-picture look that saw nobody (nobodySeenTimes). A standby still waiting for that look is not used; one whose movement
// can no longer be checked is dropped.
export function privacyCoverageWindowMs() {
  return Math.max(2000, 600 + 5 * lookMs);
}
const isMotionCovered = (motionAt, coverageMs) =>
  nobodySeenTimes.some((cleanLookAt) => cleanLookAt >= motionAt && cleanLookAt - motionAt <= coverageMs);
export function isPrerollUsable(recorder) {
  if (recorder.state !== "recording") return false;
  const video = cameraStream?.getVideoTracks()[0];
  return matchesPreroll(recorder, video, streamForRecording(cameraStream, video));
}
function prerollMismatch(recorder, video, stream) {
  if (recorder.state !== "recording") return "state";
  if (recorder.stream !== stream || recorder.videoTrack !== video) return "stream";
  if (recorder.clip.rotationDegrees !== rotation) return "rotation";
  if (recorder.clip.hasBlocker || recorder.clip.discard) return "blocker";
  if (
    recorder.trialRestart &&
    (recorder.trialRestart !== guardOffUntil || !cleanTrialRestart(Date.now(), recorder.clip.started))
  )
    return "blocker";
  return "";
}
function matchesPreroll(recorder, video, stream) {
  return !prerollMismatch(recorder, video, stream);
}
export function isPrerollVerified(recorder, coverageMs) {
  return outsideMotionTimes.every(
    (motionAt) => motionAt < recorder.clip.started || isMotionCovered(motionAt, coverageMs),
  );
}
function canVerifyPreroll(recorder, coverageMs, nowAt) {
  return outsideMotionTimes.every(
    (motionAt) =>
      motionAt < recorder.clip.started ||
      isMotionCovered(motionAt, coverageMs) ||
      nowAt - motionAt <= coverageMs ||
      (fullLookStartedAt >= motionAt && fullLookStartedAt - motionAt <= coverageMs),
  );
}
function releasePreroll(recorder) {
  prerollRecorders = prerollRecorders.filter((candidateRecorder) => candidateRecorder !== recorder);
  if (recorder.state !== "inactive") {
    const startedAt = performance.now();
    try {
      recorder.stop();
    } catch (error) {}
    noteStep("released recorder", startedAt);
    noteRecorderEvent("released");
  }
  recorder.clip.chunks = [];
}
export function releasePrerolls() {
  prerollRecorders.slice().forEach(releasePreroll);
}
export function resetRecorders() {
  releasePrerolls();
  releaseNextPart();
  prerollUnavailable = false;
  forgetLooks();
}
export function maintainPrerolls() {
  const nowAt = Date.now();
  // While recording, prepare a standby in the last two seconds of the postroll so the next visit retains its
  // arrival. After a person is seen, wait for a clear full-frame privacy look.
  const nearVisitEnd =
    recording && nowAt > Math.max(lastSeenAt, lastRecordingSignAt) + $("setting-postroll-seconds").value * 1000 - 2000;
  // Standbys also stay off for a few seconds after the picture turns, so a brief flip and back starts no encoders.
  if (
    prerollUnavailable ||
    !watching ||
    (recording && !nearVisitEnd) ||
    outOfSpace ||
    document.hidden ||
    isRotationSettling(nowAt)
  ) {
    releasePrerolls();
    return;
  }
  // One fresh snapshot per synchronous pass, including both overlapping recorders. The same stream can
  // have a replacement track by the next tick, or by the time a visit adopts a standby.
  const videoTracks = cameraStream?.getVideoTracks();
  const waitForGuard = guardEndsAt > lastNobodySeenAt;
  if (
    !isCameraRunning(videoTracks) ||
    recordingMimeType() === null ||
    isGuardActive() ||
    (waitForGuard && !cleanTrialRestart(nowAt))
  ) {
    releasePrerolls();
    return;
  }
  const coverageMs = privacyCoverageWindowMs(),
    decisionPending = isBirdDecisionPending(),
    video = videoTracks[0],
    stream = prerollRecorders.length ? streamForRecording(cameraStream, video) : null;
  for (const prerollRecorder of prerollRecorders.slice())
    if (
      (waitForGuard && !prerollRecorder.trialRestart) ||
      !matchesPreroll(prerollRecorder, video, stream) ||
      !canVerifyPreroll(prerollRecorder, coverageMs, nowAt) ||
      nowAt - prerollRecorder.clip.started > PREROLL_MAX_AGE_MS
    )
      releasePreroll(prerollRecorder);
  // Defer standby expiration and creation during motion-triggered looks and for two seconds after visit start.
  // Encoder startup can hold ten camera frames against four camera buffers and stall capture. Empty-scene looks do
  // not defer turnover, avoiding unnecessary empty footage. Privacy discards never wait.
  if ((lookRunning && lookStartedByMotion) || nowAt - prerollAdoptedAt < 2000) return;
  // Use two overlapping encoders where supported (standbyRecorderLimit). One alone lives longer and overlaps its
  // successor for PREROLL_OVERLAP_MS during handover to preserve preroll while limiting encoder overlap.
  const recorderLimit = Math.min(
    maxPrerollRecorders,
    standbyRecorderLimit({
      nearVisitEnd,
      largePicture: $("setting-sharp-photos").checked,
      slowFinder: lookMs > 120,
      isIos: IS_IOS,
    }),
  );
  const lifetimeMs = prerollLifetimeMs(recorderLimit),
    overlapEnabled = maxPrerollRecorders > 1;
  // an expired one goes once a younger one has recorded long enough to take over (at once if two can't run together)
  if (!decisionPending)
    for (const expiredRecorder of prerollRecorders.slice())
      if (
        nowAt - expiredRecorder.clip.started > lifetimeMs &&
        (!overlapEnabled ||
          prerollRecorders.some(
            (youngerRecorder) =>
              youngerRecorder.clip.started > expiredRecorder.clip.started &&
              nowAt - youngerRecorder.clip.started >= PREROLL_OVERLAP_MS,
          ))
      )
        releasePreroll(expiredRecorder);
  const latestRecorder = prerollRecorders.at(-1),
    latestAgeMs = latestRecorder ? nowAt - latestRecorder.clip.started : Infinity;
  if (
    !(prerollRecorders.length < recorderLimit
      ? latestAgeMs >= lifetimeMs / recorderLimit
      : overlapEnabled &&
        recorderLimit === 1 &&
        prerollRecorders.length === 1 &&
        latestAgeMs >= (decisionPending ? PREROLL_MAX_AGE_MS : lifetimeMs) - PREROLL_OVERLAP_MS)
  )
    return;
  const recorder = createRecorder();
  if (recorder.error) {
    if (prerollRecorders.length) maxPrerollRecorders = 1;
    else {
      prerollUnavailable = true;
      log("no preroll: " + (recorder.error.message || recorder.error));
    }
    return;
  }
  if (waitForGuard) recorder.trialRestart = guardOffUntil;
  prerollRecorders.push(recorder);
}
// `nextRecorder`: the recorder of the next part of a long visit (splitVisit), already running
export function startVisit(birdBox, nextRecorder) {
  const mimeType = recordingMimeType();
  if (mimeType === null) {
    showStatus("status.thisBrowserCanTRecordVideoTryAnUp");
    return;
  }
  bestScore = birdBox ? birdBox.score : 0;
  replaceVotes();
  replaceVoteCount();
  resetCurrentSpeciesName();
  replaceSureClassifications();
  replaceSureConfidenceSums();
  replaceClearClassifications();
  replaceFirstSpecies(-1);
  replaceDistances();
  replaceBoxSizes();
  replaceMaxBirds(0);
  // the same bird looked at just before the recording (see takePrerollLooks) counts for this visit
  const prerollLooks = takePrerollLooks(birdBox);
  for (const look of prerollLooks) countSpeciesLook(look.predictions, look.box);
  if (prerollLooks.length) log(`species · ${prerollLooks.length} preroll looks in the same place`);
  // Classify species from the look that first found the bird while that frame is available. Page-based
  // classification waits one second to keep its 100-300 ms of work away from arrival recording; worker
  // classification can run immediately.
  replaceLastClassifiedAt(lookMs > 90 && !(speciesModel && speciesModel.inWorker) ? Date.now() - 1500 : 0);
  // a standby recorder becomes the visit (it already holds the moments before); the rest go. The youngest that started a
  // moment before the first sign of this bird (Safari's recorders have no frames for ~1.2 s): while a decision is pending
  // they live longer, and the oldest could open the video with many seconds of empty yard. Else the oldest.
  const rejected = [],
    usableRecorders = [];
  if (!nextRecorder && prerollRecorders.length) {
    const coverageMs = privacyCoverageWindowMs(),
      nowAt = Date.now(),
      video = cameraStream?.getVideoTracks()[0],
      stream = streamForRecording(cameraStream, video);
    for (const candidate of prerollRecorders) {
      const reason =
        prerollMismatch(candidate, video, stream) ||
        (nowAt - candidate.clip.started > PREROLL_MAX_AGE_MS && "age") ||
        (!isPrerollVerified(candidate, coverageMs) && "unverified");
      if (reason) rejected.push(reason);
      else usableRecorders.push(candidate);
    }
    usableRecorders.sort((left, right) => left.clip.started - right.clip.started);
  }
  const arrivalBeforeAt =
    (signsSince && Date.now() - signsSince < 8000 ? signsSince : Date.now() - 2000) - (IS_IOS ? 2500 : 1500);
  let recorder =
    nextRecorder ||
    usableRecorders.filter((candidateRecorder) => candidateRecorder.clip.started <= arrivalBeforeAt).at(-1) ||
    usableRecorders[0];
  resetSigns();
  prerollRecorders.filter((candidateRecorder) => candidateRecorder !== recorder).forEach(releasePreroll);
  prerollRecorders = [];
  const prerollSeconds = recorder ? (Date.now() - recorder.clip.started) / 1000 : 0;
  const adopted = !!recorder;
  if (!recorder) {
    recorder = createRecorder();
    if (recorder.error) {
      reportRecordingResult(Date.now(), "start failed");
      showStatus("status.couldnTStartRecording", { e: technicalDetail(recorder.error.message || recorder.error) });
      return;
    }
  }
  recorder.isVisit = true;
  const visit = recorder.clip;
  // The idle recheck may run after a country change. Keep only the list ID for that local job.
  visit.pendingBirdList = selectedRegion()?.id || "world";
  visit.visitStream = beginVisitStream(visit);
  visit.birdBox = birdBox
    ? {
        x: birdBox.x / frameWidth(),
        y: birdBox.y / frameHeight(),
        w: birdBox.w / frameWidth(),
        h: birdBox.h / frameHeight(),
        orientation: cameraOrientation(),
      }
    : null;
  // for the freeze measure (see measureFreeze): when the bird arrived (not for the next part of a long visit), the
  // finder in use, and the camera's frame counts now
  prerollAdoptedAt = Date.now();
  visit.arrivedAt = nextRecorder ? 0 : prerollAdoptedAt;
  visit.finderId = (finder && finder.id) || "basic";
  visit.stats0 = cameraFrameStats();
  // Diagnostic stallMs injects a page stall for testing.
  if (STALL_MS)
    setTimeout(() => {
      const startedAt = performance.now();
      while (performance.now() - startedAt < STALL_MS);
    }, 300);
  visitRecorder = recorder;
  setRecording(true);
  // Warm-up belongs to both files, but must not shorten every subsequent recording interval.
  visitStartedAt = visit.previousClipId ? prerollAdoptedAt : visit.started;
  $("camera-badge").classList.add("is-recording");
  // The initial bird crop provides a thumbnail and full-size photo, preferring a fresh arrival frame (see
  // addCandidatePhoto and storeRecordingOnce). Retain the initial crop box so the same look cannot offer the
  // byte-identical photo again.
  // photoBox: where the cover candidate's bird was, to check its place again when the visit ends (cover-choice.js)
  if (takePhoto(birdBox, visit, true)) visit.photoBox = placeOf(arrivalFrameBox);
  else {
    visit.initialPhotoBox = birdBox;
    visit.photoBox = placeOf(birdBox);
  }
  // The home engine reads this line to its end: «▶ video starts» with an optional « · preroll X s» and nothing
  // after it. Why no standby was taken goes on a line of its own.
  log("▶ video starts" + (prerollSeconds ? ` · preroll ${prerollSeconds.toFixed(1)} s` : ""));
  if (!adopted)
    log(`standby: none adopted · ${rejected.length}` + (rejected.length ? " · " + rejected.join(", ") : ""));
}

export let nextPartRecorder = null;
export function prepareNextPart() {
  const recorder = createRecorder();
  nextPartRecorder = recorder.error ? false : recorder;
  if (nextPartRecorder) setOverlappingClip(visitRecorder.clip, nextPartRecorder.clip);
}
export function releaseNextPart() {
  const recorder = nextPartRecorder;
  nextPartRecorder = null;
  if (recorder) {
    setOverlappingClip(visitRecorder.clip, null);
    if (recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch (error) {}
    }
    recorder.clip.chunks = [];
  }
}
export function splitVisit(linkClips) {
  const nextRecorder = nextPartRecorder;
  nextPartRecorder = null;
  if (!nextRecorder || !isPrerollUsable(nextRecorder) || nextRecorder.clip.discard || outOfSpace) {
    nextPartRecorder = nextRecorder || null;
    finishVisit();
    return;
  }
  const previousBox = lastBox,
    previousBoxUntil = lastBoxUntil,
    visitArea = visitRecorder && visitRecorder.clip && visitRecorder.clip.birdBox;
  // Store only the preceding phone id. The engine resolves it after both clips have passed review.
  const previous = visitRecorder.clip;
  if (linkClips) nextRecorder.clip.previousClipId = previous.started;
  finishVisit();
  setOverlappingClip(previous, null);
  keepBox(previousBox);
  noteBoxExpiry(previousBoxUntil);
  startVisit(previousBox, nextRecorder);
  if (visitArea && visitRecorder === nextRecorder) nextRecorder.clip.birdBox = { ...visitArea };
}
export function finishVisit() {
  releaseNextPart();
  forgetLooks();
  let finishedVisit = null;
  if (visitRecorder && visitRecorder.clip && (visitRecorder.state !== "inactive" || recording)) {
    finishedVisit = visitRecorder.clip;
    let speciesVerdict = null;
    // the verdict must never keep the recorder running (it can throw while the species model is being swapped)
    try {
      speciesVerdict = finalVerdict();
      const additionalSpecies = otherSpecies(speciesVerdict),
        speciesNameForIndex = (speciesIndex) => speciesLabels[speciesIndex][2] || speciesLabels[speciesIndex][1];
      const seenSpecies = new Set([
        ...(speciesVerdict && speciesVerdict.sure ? [speciesVerdict.i] : []),
        ...additionalSpecies.map((speciesEntry) => speciesEntry.i),
      ]);
      const speciesDistanceMeters = (speciesIndex) =>
        median(
          distances
            .filter(([distanceSpeciesIndex]) => distanceSpeciesIndex === speciesIndex)
            .map(([, distanceMeters]) => distanceMeters),
        );
      Object.assign(visitRecorder.clip, {
        species: speciesVerdict,
        speciesCandidates: speciesCandidates(),
        otherSpecies: additionalSpecies,
        confidence: bestScore,
        ended: Date.now(),
        maxBirds: maxBirds,
        distanceMeters:
          speciesVerdict && speciesVerdict.sure
            ? speciesDistanceMeters(speciesVerdict.i)
            : median(distances.map(([, distanceMeters]) => distanceMeters)),
        approximateDistance: false,
        photoName: firstSpecies >= 0 && seenSpecies.has(firstSpecies) ? speciesNameForIndex(firstSpecies) : null,
        extras: visitRecorder.clip.extras.filter((speciesPhoto) => seenSpecies.has(speciesPhoto.i)),
      });
      // keep photos of species that made the final list
      // no species to size it: as a sparrow, approximate
      if (!visitRecorder.clip.distanceMeters && boxSizes.length) {
        const boxSidePx = median(boxSizes),
          distanceMeters = boxSidePx ? distanceTo({ w: boxSidePx, h: boxSidePx }, FALLBACK_SIZE_SPECIES) : null;
        if (distanceMeters)
          Object.assign(visitRecorder.clip, { distanceMeters: distanceMeters, approximateDistance: true });
      }
    } catch (error) {
      console.warn("verdict:", error);
      Object.assign(visitRecorder.clip, { ended: Date.now(), confidence: bestScore });
      speciesVerdict = null;
    }
    // saved in onstop: an update waits for it
    if (!visitRecorder.clip.counted) {
      visitRecorder.clip.counted = true;
      beginStore();
    }
    visitRecorder.clip.stats1 = cameraFrameStats();
    const stopping = visitRecorder;
    stopping.clip.stopTimer = setTimeout(() => completeRecording(stopping, true), STOP_TIMEOUT_MS);
    try {
      if (visitRecorder.state !== "inactive") visitRecorder.stop();
    } catch (error) {
      log("recorder: stop failed · " + error.name);
    }
    // (an unsure guess is logged with its clear looks, to see in Multivista's log what the acceptance rule left out)
    log(
      `■ video ends · ${Math.round((Date.now() - visitRecorder.clip.started) / 1000)} s · ${
        speciesVerdict && speciesVerdict.sure ? speciesVerdict.es || speciesVerdict.en : "no sure species"
      }` +
        (speciesVerdict && !speciesVerdict.sure && !speciesVerdict.none
          ? ` (likeliest ${speciesVerdict.es || speciesVerdict.en}, clear looks: ${
              clearClassifications.get(speciesVerdict.i) || 0
            })`
          : ""),
    );
  }
  setRecording(false);
  resetBox();
  resetCurrentSpeciesName();
  $("camera-badge").classList.remove("is-recording");
  // (its save waits for it: see storeRecordingOnce)
  if (finishedVisit && $("setting-check-at-end").checked) finishedVisit.review = checkPrivacyAtEnd(finishedVisit);
}
// A person or pet showed up while recording: stop and throw the clip away.
export function discardVisit() {
  discardCurrentVisit();
  showStatus(
    isBlockerAPerson() ? "status.aPersonShowedUpThatVideoWasnTSaved" : "status.aPetShowedUpThatVideoWasnTSaved",
  );
}
export function discardStillVisit() {
  discardCurrentVisit();
  showStatus("status.somethingStillLookedLikeABird");
}
function discardCurrentVisit() {
  releaseNextPart();
  if (visitRecorder && visitRecorder.state !== "inactive") {
    markVisitForDiscard(visitRecorder.clip);
    try {
      visitRecorder.stop();
    } catch (error) {}
  }
  setRecording(false);
  resetBox();
  resetCurrentSpeciesName();
  $("camera-badge").classList.remove("is-recording");
}

export function addPhotoCandidate(target, item) {
  return target.push(item);
}
export function appendSpeciesPhoto(item) {
  return visitRecorder.clip.extras.push(item);
}
export function extendVisitBox(item, item2) {
  return Object.assign(item, item2);
}
export function markVisitCounted(target) {
  return (target.clip.counted = true);
}
export function markVisitForDiscard(target) {
  target.visitStream?.cancel();
  return (target.discard = true);
}
export function markVisitHasBlocker(target) {
  target.clip.visitStream?.cancel();
  return (target.clip.hasBlocker = true);
}
export function noteCandidateEncoding(target, value) {
  return (target.promise = value);
}
export function notePhotoBirdBox(target, value) {
  return (target.lastPhotoBirdBox = value);
}
export function notePhotoCandidateAt(target, value) {
  return (target.lastPhotoCandidateAt = value);
}
export function notePhotoJump(target, value) {
  return (target.largestPhotoMotion = value);
}
export function noteRecordingSign() {
  return (lastRecordingSignAt = Date.now());
}
export function noteScore(value) {
  return (bestScore = value);
}
export function resetPhotoCandidates(target) {
  return (target.candidatePhotos = []);
}
export function setOutOfSpace(value) {
  return (outOfSpace = value);
}
export function rankPhotoCandidates(target) {
  // Pending candidates still have to be measured. Bound the number of ranked photos that proceed to encoding.
  target.sort(
    (first, second) =>
      Number(second.sharpness === undefined) - Number(first.sharpness === undefined) ||
      compareCoverQuality(first, second) ||
      first.t - second.t,
  );
  const firstRanked = target.findIndex((candidate) => candidate.sharpness !== undefined);
  if (target.length > firstRanked + MAX_CANDIDATE_PHOTOS) target.length = firstRanked + MAX_CANDIDATE_PHOTOS;
}
export function updateRecordedPhoto(target, value) {
  return (target.photo = value);
}
export function updateRecordedThumbnail(target, value) {
  return (target.thumb = value);
}
