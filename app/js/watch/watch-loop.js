// The recurring camera look and detection loop.
import { msg, spanishText } from "../i18n/i18n.js";
import { $ } from "../core/dom.js";
import { battery, IS_IOS, USER_AGENT } from "../core/device.js";
import { IS_MULTIVISTA } from "../core/env.js";
import { yieldToPage } from "../core/timing.js";
import { overlap } from "../core/geometry.js";
import { noteStepIfSlow } from "../core/steps.js";
import { log } from "../core/log.js";
import { formatDistance, formatDuration } from "../i18n/format.js";
import { speciesName } from "../i18n/species-names.js";
import { showBadge, showStatus } from "../ui/status.js";
import { showScreenLockRefusal } from "./screen-lock.js";
import { textIdOf } from "../i18n/text-bindings.js";
import { watchStatusFor } from "./recording-status.js";
import { cameraIssue, isRecorderRunning, recording, watching } from "../state/activity.js";
import { isNearMissCheckOn, minScore, motionThreshold, twoInARowScore } from "../state/settings.js";
import {
  cameraReopenPending,
  cameraStream,
  cameraVideo,
  clearCameraReopenRequest,
  currentFrameRate,
  isCameraRunning,
  openCamera,
} from "../camera/camera.js";

import { frameHeight, frameWidth, rotation, squareAround } from "../camera/frame.js";
import { syncZoneWithOrientation, zone } from "../camera/zone.js";
import { motionFrameReader, readMotionFrame, reportMotionReaderTiming } from "../motion/frame-reader.js";
import {
  changedShareIn,
  includeLocalMotion,
  measureMotion,
  motionCentroid,
  resetMotionBackground,
} from "../motion/motion.js";
import { hadSceneChangeIn, measureSceneChanges, noteSceneLook } from "../motion/scene-changes.js";
import { speciesLabels, speciesModel } from "../species/species-model.js";
import { classifyBox } from "../species/classify.js";
import {
  countSpeciesLook,
  finalVerdict,
  firstSpecies,
  lastClassifiedAt,
  maxBirds,
  noteBoxSize,
  replaceFirstSpecies,
  replaceLastClassifiedAt,
  replaceMaxBirds,
  setCurrentSpeciesName,
  voteCount,
} from "../species/visit-verdict.js";
import { rememberLook } from "../species/preroll-looks.js";

import { reportBuiltInFinderTiming } from "../finder/built-in-finder.js";
import { finder, lookMs } from "../finder/finder.js";
import {
  blockers,
  guardEndsAt,
  guardOffUntil,
  isBlockerAPerson,
  isGuardActive,
  lastNobodySeenAt,
  nobodySeenTimes,
  noteMotionOutsideZone,
  outsideMotionTimes,
  trimNobodySeenTimes,
  trimOutsideMotionTimes,
} from "../privacy/people-guard.js";

import {
  beginLoopLook,
  countModelCall,
  endLook,
  lastLookAt,
  lookRunning,
  lookStartedAt,
  modelCallsThisTick,
  noteLastLookAt,
  noteLookStartedAt,
  noteLookStartedByMotion,
  replaceModelCallCount,
} from "../detection/look-lock.js";

import {
  birdPresent,
  keepBox,
  keepNearMiss,
  lastBox,
  lastBoxUntil,
  lastSeenAt,
  nearMissBox,
  nearMissUntil,
  noteBirdPresence,
  noteBoxExpiry,
  noteLastSeenAt,
  noteNearMissExpiry,
  noteSign,
  replaceWeakHits,
  resetBox,
  resetSigns,
  resetWeakHits,
  setLookRegion,
  signsSince,
  weakHits,
} from "../detection/bird-track.js";

import { createVisitTrack } from "../detection/visit-tracker.js";
import { addStillSpot, checkStillBird } from "../detection/still-spots.js";
import {
  aroundBox,
  hasVisitNeverMoved,
  hasVisitStayedPut,
  NEVER_MOVED_AFTER_MS,
  STILL_BOX_AFTER_MS,
} from "../detection/never-moved.js";
import { birdsInLastLook, detectIn, replaceLastWeakBird, replaceLastWeakBirdAt } from "../detection/detect.js";
import { addCandidatePhoto, addSpeciesPhoto, classifyOtherBirds, noteActionPhoto } from "../photos/visit-photos.js";
import { noteActivity } from "../photos/photo-recheck.js";
import { needsSoundPrivacyLook, updateRecordingSound } from "../recording/sound-stream.js";
import { watchFrames } from "../recording/freeze-monitor.js";
import { isThrottled, throttledLookInterval } from "../recording/look-throttle.js";
import {
  isEndLookDue,
  isLightRecording,
  lightLookInterval,
  looksForSpeciesWhileRecording,
} from "../recording/light-recording.js";
import { continueRecording } from "../recording/segment-policy.js";
import { checkRecorders } from "../recording/recorder-recovery.js";
import { endChecksWaiting } from "../recording/end-check.js";
import {
  PREROLL_MAX_AGE_MS,
  bestScore,
  discardStillVisit,
  discardVisit,
  extendVisitBox,
  finishVisit,
  inArrivalWindow,
  isBirdDecisionPending,
  isPrerollUsable,
  isPrerollVerified,
  lastRecordingSignAt,
  maintainPrerolls,
  markVisitForDiscard,
  noteRecordingSign,
  noteScore,
  outOfSpace,
  prerollRecorders,
  releasePrerolls,
  privacyCoverageWindowMs,
  startVisit,
  visitRecorder,
  visitStartedAt,
} from "../recording/recorder.js";

import { lastFrameSentAt, lastShotAt, sendFrame, sendShot } from "../multivista/pictures.js";
import { noteLookDistance, noteVisitLook } from "../track/visit-looks.js";
import { gazeAtBox, gazeUntil } from "../screens/watch-eyes.js";
import { makeSpaceForRecording } from "../visits/free-space.js";
import { drawOverlay } from "../screens/watch-overlay.js";
import { chooseLookRegion, nextTrackingRegion } from "./look-region.js";
import { currentFinderDuty, dutyLine, resetFinderDuty, trackingInterval } from "./finder-duty.js";
import { lookSignals } from "./look-signals.js";
import { createPhoneLooks } from "./phone-looks.js";
import { checkNearMiss, nearMissLine } from "./near-miss-check.js";
import { stillBirdScore } from "./watch-numbers.js";
let phoneLooks = null;
let visitTrack = null;
export function resetVisitTrack() {
  visitTrack = null;
}
let armedAt = 0;
let countdownSeconds = 0;
const RECORD_AFTER_LAST_SEEN_MS = 8000;
// Limit motion-only continuation to avoid empty tails from moving plants.
const RECORD_ON_MOTION_ONLY_MS = 2500;
let lastFullLookAt = 0;

let lookLoggedAt = 0;
let lastEdgeLookAt = 0;
// (see detectIn: the closer look at a faint box)
let recordingLookMisses = 0;
let lastSignAt = 0;
// lastMotionAt records actual motion, excluding faint bird boxes.
let lastMotionAt = 0;
// A bird box with no motion and no change in the learned scene around it for this long is a bird where nothing moved.
const STILL_SCENE_MS = 4000;
// A privacy check may occupy one extra box lifetime, never indefinitely.
const BOX_LIFETIME_MS = 1500;
// Whether the current near miss already had its look outside the finder's budget.
let nearMissFollowed = false;
// Diagnostic pictures are scheduled only during recording or a possible arrival, not continuously.
export async function tick() {
  if (!watching || cameraIssue || !isCameraRunning()) return;
  updateRecordingSound();
  if (cameraVideo.readyState < 2) return;
  // The motion picture comes from the worker (see readMotionFrame): the tick waits for it between two tasks, and a tick
  // that comes meanwhile is skipped. The tick goes on from when it arrived, after checking nothing ended meanwhile.
  if (motionFrameReader.busy) return;
  syncZoneWithOrientation();
  let motionPixels = null;
  if (motionFrameReader.enabled) {
    const sourceStream = cameraStream;
    motionPixels = await readMotionFrame();
    if (
      motionPixels === false ||
      !watching ||
      cameraIssue ||
      cameraStream !== sourceStream ||
      !isCameraRunning() ||
      cameraVideo.readyState < 2
    )
      return;
  }
  reportMotionReaderTiming();
  reportBuiltInFinderTiming();
  const nowAt = Date.now(),
    motion = measureMotion(motionPixels, !!phoneLooks && !recording);
  // The learned scene must not absorb a bird that is being recorded or waits for its next look.
  const scene = measureSceneChanges(motion.pixels, {
    at: nowAt,
    width: frameWidth(),
    height: frameHeight(),
    zone,
    protectedBoxes: [
      (recording || nowAt < lastBoxUntil + BOX_LIFETIME_MS) && lastBox,
      nowAt < nearMissUntil && nearMissBox,
    ],
  });
  const threshold = motionThreshold();
  const signals = lookSignals(motion, scene, threshold, { recording, zone: !!zone });
  // something person-sized moving outside the zone: a whole-picture look has to follow (see isPrerollVerified)
  if (signals.outsideCells >= OUTSIDE_MOTION_CELL_THRESHOLD) noteMotionOutsideZone(nowAt);
  if (outsideMotionTimes.length && nowAt - outsideMotionTimes[0] > PREROLL_MAX_AGE_MS + 5000)
    trimOutsideMotionTimes(outsideMotionTimes.filter((observedAt) => nowAt - observedAt <= PREROLL_MAX_AGE_MS + 5000));
  if (nobodySeenTimes.length > 1 && nowAt - nobodySeenTimes[0] > PREROLL_MAX_AGE_MS + 5000)
    trimNobodySeenTimes(nobodySeenTimes.filter((observedAt) => nowAt - observedAt <= PREROLL_MAX_AGE_MS + 5000));
  // every look and species step has its own time limit (withTimeout); this only catches anything else that never ends
  if (lookRunning && nowAt - lookStartedAt > 60000) {
    endLook();
    log("a look did not finish in 60 s: watching goes on");
  }
  // Update the level bar, badge and watch.nobodyIsHere control only when their values change: drawOverlay reads the
  // overlay size and can force layout after a DOM update.
  const motionLevelPercent = Math.round(Math.min(100, (signals.ratio * 100) / 0.25)) + "%";
  if ($("motion-level").style.width !== motionLevelPercent) $("motion-level").style.width = motionLevelPercent;
  if (nowAt < armedAt) {
    showCountdown(nowAt);
    drawOverlay();
    return;
  }
  if (countdownSeconds) {
    countdownSeconds = 0;
    if (textIdOf($("status")) === "status.startsInS") showStatus("status.watchingWaitingForBirds");
    showScreenLockRefusal();
  }
  const finderDuty = currentFinderDuty();
  finderDuty.update(battery, recording);
  if (IS_MULTIVISTA) {
    const usage = finderDuty.report();
    if (usage) log(dutyLine(usage, { threads: finder?.threads, battery, frameRate: currentFrameRate() }));
  }
  const pacing = phoneLooks;
  // The overnight pause of a dark iPhone camera (phone-looks.js) reads the raw grid: any change at all wakes it.
  const canWait =
    !!pacing &&
    !recording &&
    !isBirdDecisionPending() &&
    !motion.borderBox &&
    !isGuardActive() &&
    guardEndsAt <= lastNobodySeenAt &&
    !needsSoundPrivacyLook() &&
    !(prerollRecorders.length && outsideMotionTimes.at(-1) > lastFullLookAt);
  const darkPause = pacing?.update(nowAt, motion, canWait && !signsSince);
  const prerollStartedAt = performance.now();
  // A standby must not carry unexamined footage across a dark pause. Restart it on the first brighter picture.
  if (darkPause) {
    if (prerollRecorders.length) releasePrerolls();
  } else maintainPrerolls();
  checkRecorders(nowAt);
  noteStepIfSlow("prerolls", prerollStartedAt);
  // While no visit records, motion means a change in the learned scene, not wind or flicker (see look-signals.js).
  const { hasMotion, hasSmallMotion } = signals;
  // the photo re-check waits for a quiet moment
  if (hasMotion || hasSmallMotion || recording) noteActivity(nowAt);
  if (hasMotion || hasSmallMotion) {
    if (!signsSince) noteSign(nowAt);
    lastSignAt = nowAt;
  } else if (signsSince && !isBirdDecisionPending() && nowAt - lastSignAt > 3000) resetSigns();
  // An actual pair of changed cells is motion even below the extra-search threshold.
  // It can validate a perched bird without scheduling work or prolonging a recording.
  if (motion.ratio > threshold || motion.birdBox) lastMotionAt = nowAt;
  // the live picture is watched for freezes (see handleVideoFrame)
  if (recording || signsSince) watchFrames();
  // the eyes look there
  if ((hasMotion || hasSmallMotion) && signals.box && Date.now() > gazeUntil) gazeAtBox(signals.box, 900);
  // Reduce recording look frequency so page-based inference leaves time for camera and encoder frames. Worker-based
  // inference blocks the page less and needs only twice the look duration between turns. Longer gaps risk losing
  // the bird and splitting a continuous scene into separate visits.
  const isFinderSlow = lookMs > 90,
    // Moving the iOS basic finder to a worker must not triple the recording duty cycle.
    lookIntervalMultiplier = finder && (finder.inputSize || (finder.inWorker && !IS_IOS)) ? 2 : 6;
  // Use the recovery look after a miss instead of increasing the normal pace. After updateThrottle enables backoff,
  // recording uses fewer looks and one region at a time; full-frame privacy checks retain their pace.
  const shouldThrottle = recording && isThrottled();
  const lightRecording = isLightRecording(recording);
  const paceIntervalMs = recording
    ? shouldThrottle
      ? throttledLookInterval(lookMs)
      : isFinderSlow
        ? Math.max(500, lookMs * lookIntervalMultiplier)
        : 500
    : weakHits && nowAt < lastBoxUntil
      ? 500
      : signals.intervalMs;
  const lookIntervalMs = lightLookInterval(paceIntervalMs, lightRecording);
  const elapsed = nowAt - lastLookAt;
  const trackingGap = trackingInterval(lookIntervalMs, lookMs, recording && birdPresent);
  const endLookDue = isEndLookDue(
    lightRecording,
    nowAt,
    lastLookAt,
    Math.max(lastSeenAt, lastRecordingSignAt),
    $("setting-postroll-seconds").value * 1000,
  );
  const ordinaryLookDue = (elapsed > trackingGap || endLookDue) && finderDuty.ready();
  // The budget cannot delay a required check. When tracking can wait, use a single whole picture
  // for both privacy and detection instead of taking a crop before the check.
  const outsidePending = (recording || prerollRecorders.length) && outsideMotionTimes.at(-1) > lastFullLookAt;
  const privacyDue =
    needsSoundPrivacyLook() ||
    (!isGuardActive() &&
      (guardEndsAt > lastNobodySeenAt ||
        (outsidePending && nowAt - lastFullLookAt > Math.min(2000, Math.max(1000, 3 * lookMs))))) ||
    ((recording || hasMotion || birdPresent) && nowAt - lastFullLookAt > 2000);
  // Filtering a tiny change must never promote a pending privacy check to a slower idle interval: it keeps the pace it
  // had before the scene was learned.
  const privacyInterval = recording
    ? lookIntervalMs
    : motion.birdBox || signals.box
      ? 500
      : Math.min(lookIntervalMs, zone ? 1000 : 2000);
  const checkFirst = !ordinaryLookDue && elapsed > privacyInterval && privacyDue;
  // One persistent local change after quiet can use the first free look. Starting the look advances
  // lastLookAt past this signal. The finder still charges its duration and privacy keeps first choice.
  const firstLocal =
    !recording && (signals.news || (hasSmallMotion && signsSince > lastLookAt)) && elapsed > trackingGap;
  // Charge the follow-up in full. A possible arrival gets one decision before the
  // normal budget recovers. A due whole-picture check still takes the first slot.
  // A box that keeps scoring just under the line gets one such look, not one after every near miss.
  if (nowAt >= nearMissUntil) nearMissFollowed = false;
  const nearMissPending = !weakHits && nowAt < nearMissUntil && !nearMissFollowed;
  const pendingDecision =
    !recording &&
    !isGuardActive() &&
    elapsed > trackingGap &&
    ((weakHits === 1 && nowAt < lastBoxUntil) || nearMissPending);
  const searchDue = ordinaryLookDue || firstLocal || pendingDecision;
  const nearMissLook = pendingDecision && nearMissPending && !ordinaryLookDue && !firstLocal && !!nearMissBox;
  const lookDue = pacing ? pacing.due(elapsed, searchDue) : searchDue;
  // Follow a single confirmed bird between finder looks. A lost match stays lost until another real look.
  // Nothing inferred from motion changes the last sighting, the recording clock or the guard's deadlines.
  let prediction = null;
  if (visitTrack) {
    if (
      recording &&
      birdPresent &&
      visitRecorder === visitTrack.recorder &&
      cameraStream === visitTrack.stream &&
      rotation === visitTrack.rotation &&
      finder === visitTrack.finder &&
      lastBox === visitTrack.box &&
      frameWidth() === visitTrack.width &&
      frameHeight() === visitTrack.height &&
      !isGuardActive() &&
      !outsidePending &&
      !motion.borderBox &&
      !needsSoundPrivacyLook()
    )
      prediction = visitTrack.match.follow(motion.pixels, nowAt);
    if (!prediction) visitTrack = null;
  }
  // (endChecksWaiting: a visit that ended outside this loop waits for the finder to look at its end first, see checkPrivacyAtEnd)
  if (!lookRunning && !endChecksWaiting && finder && (lookDue || checkFirst)) {
    pacing?.started();
    beginLoopLook();
    const previousLookAt = lastLookAt;
    noteLastLookAt(noteLookStartedAt(nowAt));
    noteLookStartedByMotion(hasMotion || hasSmallMotion || !!signals.border);
    replaceModelCallCount();
    // the picture turned (or the camera changed) while the finder looked: its boxes belong to the old picture
    const lookRotationDegrees = rotation,
      lookStream = cameraStream,
      hasFrameChanged = () => cameraIssue || rotation !== lookRotationDegrees || cameraStream !== lookStream;
    // The steps of a look let the page (and the next ticks of this loop) run in between (see yieldToPage). If anything else
    // ended or changed the visit, or observing stopped, meanwhile, the look stops there (this look's own starts and
    // discards are noted with noteOwnRecordingChange()).
    let lookRecorder = visitRecorder,
      wasRecordingForLook = recording;
    const noteOwnRecordingChange = () => {
      lookRecorder = visitRecorder;
      wasRecordingForLook = recording;
    };
    const shouldStopLook = () => {
      if (hasFrameChanged()) {
        resetBox();
        resetWeakHits();
        return true;
      }
      return !watching || visitRecorder !== lookRecorder || recording !== wasRecordingForLook;
    };
    // the guard stays set through the (async) species step so two looks never overlap
    try {
      let selectedLookRegion;
      // The first clear view must cover the whole frame even when the feeder zone or motion selects a crop.
      const privacyFirst = checkFirst || needsSoundPrivacyLook();
      if (privacyFirst) selectedLookRegion = { x: 0, y: 0, w: frameWidth(), h: frameHeight() };
      // something moving just outside the zone, nothing inside: a look there now and then, for the arrival photo
      else if (!hasMotion && !hasSmallMotion && !recording && signals.border && nowAt - lastEdgeLookAt > 1500) {
        lastEdgeLookAt = nowAt;
        selectedLookRegion = squareAround(signals.border, 1.6, Math.min(frameWidth(), frameHeight()) * 0.3);
      }
      // The look a near miss gets outside the budget goes back to that box, not to the next sweep tile.
      else if (nearMissLook) {
        nearMissFollowed = true;
        selectedLookRegion = squareAround(nearMissBox, 1.6, Math.min(frameWidth(), frameHeight()) * 0.3);
      }
      // a slow phone has no time for a second look: after a miss, its next look goes where the bird may have gone
      else if (recording && lastBox && isFinderSlow && recordingLookMisses % 2)
        selectedLookRegion = nextTrackingRegion(chooseLookRegion({}), motion);
      else {
        selectedLookRegion = chooseLookRegion(hasMotion || hasSmallMotion ? { ...motion, birdBox: signals.box } : {});
        // A learned scene's change is measured cell by cell; only the raw grid's 8x8 blocks can miss a new patch.
        if (firstLocal && !ordinaryLookDue && !weakHits && !signals.fromScene)
          selectedLookRegion = includeLocalMotion(selectedLookRegion);
      }
      setLookRegion(selectedLookRegion);
      const isWholeFrame = selectedLookRegion.w >= frameWidth() * 0.99 && selectedLookRegion.h >= frameHeight() * 0.99;
      // A crop covered the changes inside it: they are no longer news, and the next look goes to a change that waited
      // longer. A whole picture is too coarse for a small bird, so it leaves them waiting for their own crop.
      if (!recording && !isWholeFrame) noteSceneLook(selectedLookRegion, nowAt, frameWidth(), frameHeight());
      const outcome = {};
      // A crop about to be followed by a required whole-picture check keeps both passes. Do not move
      // the check across its deadline by finishing the crop early.
      const tracking =
        visitTrack &&
        !isWholeFrame &&
        !privacyDue &&
        !shouldThrottle &&
        nowAt - lastFullLookAt + lookIntervalMs < 2000 &&
        prediction.x === lastBox.x &&
        prediction.y === lastBox.y
          ? visitTrack
          : null;
      const previousTrack = visitTrack;
      visitTrack = prediction = null;
      if (tracking) tracking.reused = false;
      // The look keeps its frame (keepFrame, for the photos and species from the moment the finder saw the bird) only
      // when something is going on: on a still yard (most looks of the day) that whole-frame copy is left out.
      const isIdle =
        !hasMotion && !hasSmallMotion && !recording && !weakHits && !signals.border && Date.now() > nearMissUntil;
      let birdBox = await detectIn(
        selectedLookRegion,
        (hasMotion || hasSmallMotion || recording) && !shouldThrottle,
        !isIdle,
        outcome,
        tracking,
      );
      if (shouldStopLook()) return;
      if (isWholeFrame) lastFullLookAt = outcome.completed ? nowAt : 0;
      // A forced privacy check sees the whole yard. If a distant bird is too
      // small there, check its last position before letting the post-roll expire.
      // Do not repeat a failed or blocked check, a full region, or a throttled look.
      const recoverBird =
        recording &&
        !isGuardActive() &&
        !shouldThrottle &&
        outcome.completed &&
        !outcome.blocked &&
        !(birdBox && birdBox.score >= twoInARowScore());
      if (recoverBird && (!isFinderSlow || (privacyFirst && lastBox))) {
        const retryRegion =
          privacyFirst && lastBox ? chooseLookRegion({}) : nextTrackingRegion(selectedLookRegion, motion);
        const fullRetry = retryRegion.w >= frameWidth() * 0.99 && retryRegion.h >= frameHeight() * 0.99;
        if (!isWholeFrame || !fullRetry) {
          const retryAt = Date.now(),
            retryBirdBox = await detectIn(retryRegion, false, true, outcome);
          if (shouldStopLook()) return;
          if (fullRetry) lastFullLookAt = outcome.completed ? retryAt : 0;
          if (retryBirdBox && (!birdBox || retryBirdBox.score > birdBox.score)) {
            birdBox = retryBirdBox;
            setLookRegion(retryRegion);
          }
        }
      }
      // checkStillBird stops counting a stationary box after STILL_AFTER_MS without local motion, both during and
      // before recording.
      if (birdBox && (!recording || birdBox.score >= twoInARowScore()) && checkStillBird(birdBox)) birdBox = null;
      let isBirdSure = birdBox && birdBox.score >= minScore(),
        isBirdAboveWeakThreshold = birdBox && birdBox.score >= twoInARowScore();
      // (the look that starts a clip is a sure one: it starts at 0)
      recordingLookMisses = recording && !isBirdAboveWeakThreshold ? recordingLookMisses + 1 : 0;
      // A clean, empty privacy check is neither a vote for the bird nor a
      // targeted miss. Only bridge a recent single hit across such a check.
      const keepPendingHit =
        privacyFirst &&
        !recording &&
        !birdBox &&
        weakHits === 1 &&
        nowAt < lastBoxUntil &&
        outcome.completed &&
        !outcome.blocked &&
        !isGuardActive();
      if (!keepPendingHit) {
        const recentHits = recording || nowAt < lastBoxUntil + BOX_LIFETIME_MS ? weakHits : 0;
        replaceWeakHits(isBirdAboveWeakThreshold ? recentHits + 1 : 0);
      }
      // Without motion for four seconds, require a clear bird box (stillBirdScore, 70 %) covering no more than 35 % of
      // the frame to start a visit. lastMotionAt records motion, so faint detections cannot refresh themselves. During
      // recording, checkStillBird ignores stationary boxes after STILL_AFTER_MS until motion resumes. Wind elsewhere
      // keeps the raw grid moving all day: a box where the learned scene saw nothing new is just as still.
      const isSceneStill =
        Date.now() - lastMotionAt > STILL_SCENE_MS ||
        (!!birdBox &&
          !hadSceneChangeIn(aroundBox(birdBox), Date.now() - STILL_SCENE_MS, frameWidth(), frameHeight()));
      const isStillBirdDoubtful =
        !recording &&
        birdBox &&
        isSceneStill &&
        (birdBox.score < stillBirdScore() || Math.max(birdBox.w / frameWidth(), birdBox.h / frameHeight()) > 0.35);
      noteBirdPresence(
        (isBirdSure || weakHits >= 2 || (recording && isBirdAboveWeakThreshold)) && !isStillBirdDoubtful,
      );
      // A box COCO-SSD's own rule does not record: with the beta check on, a bird in the tuned finder's look at it
      // makes it a sure box, so the visit starts through the same checks below.
      let nearMiss = null;
      if (
        isNearMissCheckOn() &&
        birdBox &&
        !birdPresent &&
        !recording &&
        !isStillBirdDoubtful &&
        !isGuardActive() &&
        outcome.completed &&
        !outcome.blocked
      ) {
        nearMiss = await checkNearMiss(birdBox, finder?.id);
        if (shouldStopLook()) return;
        if (nearMiss?.confirmed) {
          isBirdSure = isBirdAboveWeakThreshold = true;
          noteBirdPresence(true);
        }
      }
      const wasRecording = recording,
        shouldStartVisit = birdPresent && !recording,
        prerollCoverageMs = privacyCoverageWindowMs();
      // A bird: the visit starts now, with a standby that needs no more checking, so the whole-picture look below doesn't
      // delay it (that look can still throw it away if it sees a person, or a pet while that is on).
      if (
        shouldStartVisit &&
        !isGuardActive() &&
        !outOfSpace &&
        watching &&
        prerollRecorders.some(
          (prerollRecorder) =>
            isPrerollUsable(prerollRecorder) && isPrerollVerified(prerollRecorder, prerollCoverageMs),
        )
      ) {
        noteLastSeenAt();
        startVisit(birdBox);
        noteOwnRecordingChange();
      }
      // privacy: the bird looks use crops, so look at the whole picture every ~2 s while something moves or a clip
      // records, and right before a clip starts; every ~1 s while something moved outside the zone since the last one
      // (or nobody has been checked since a person was seen), and right away when a standby needs it to become the visit
      const needsWholeFrameLook =
        !isGuardActive() &&
        (((recording || prerollRecorders.length) &&
          outsideMotionTimes.some((observedAt) => observedAt > lastFullLookAt)) ||
          guardEndsAt > lastNobodySeenAt);
      const needsPrerollVerification =
        shouldStartVisit &&
        !recording &&
        prerollRecorders.some(
          (prerollRecorder) =>
            isPrerollUsable(prerollRecorder) && !isPrerollVerified(prerollRecorder, prerollCoverageMs),
        );
      if (
        (hasMotion || recording || birdPresent || needsWholeFrameLook) &&
        (needsPrerollVerification ||
          Date.now() - lastFullLookAt >
            Math.min(shouldStartVisit ? 700 : 2000, needsWholeFrameLook ? Math.max(1000, 3 * lookMs) : Infinity))
      ) {
        // One extra check only if new outside motion arrived while the first
        // frame was in flight. Never adopt on an error, a blocker or stale coverage.
        for (let pass = 0; pass < 2; pass++) {
          const fullLookAt = Date.now();
          const required = !(IS_MULTIVISTA && fullLookAt < guardOffUntil);
          await detectIn({ x: 0, y: 0, w: frameWidth(), h: frameHeight() }, false, false, outcome);
          lastFullLookAt = outcome.completed ? fullLookAt : 0;
          // a visit that something else ended during this look, which saw a person (or a pet while that is on): thrown
          // away too (its save checks again, see storeRecordingOnce)
          if (
            isGuardActive() &&
            wasRecordingForLook &&
            !recording &&
            visitRecorder === lookRecorder &&
            visitRecorder &&
            visitRecorder.clip
          )
            markVisitForDiscard(visitRecorder.clip);
          if (shouldStopLook()) return;
          // With no eligible standby, a fallback recorder would be outside the failed look's clip snapshots.
          if (required && !outcome.completed && !recording) {
            noteBirdPresence(false);
            resetWeakHits();
            return;
          }
          if (
            pass ||
            recording ||
            !needsPrerollVerification ||
            !outcome.completed ||
            outcome.blocked ||
            isGuardActive() ||
            !watching ||
            outOfSpace ||
            !(outsideMotionTimes.at(-1) > fullLookAt)
          )
            break;
          const available = prerollRecorders.filter(
            (candidate) => isPrerollUsable(candidate) && Date.now() - candidate.clip.started <= PREROLL_MAX_AGE_MS,
          );
          if (!available.length || available.some((candidate) => isPrerollVerified(candidate, prerollCoverageMs)))
            break;
        }
      }
      if (birdBox && isBirdAboveWeakThreshold && recording) noteBoxSize(Math.max(birdBox.w, birdBox.h));
      // a bird: the eyes look at it
      if (birdBox && isBirdAboveWeakThreshold) {
        keepBox(birdBox);
        noteBoxExpiry(Date.now() + BOX_LIFETIME_MS);
        gazeAtBox(birdBox, 2500);
        replaceLastWeakBird(birdBox);
        replaceLastWeakBirdAt();
      } else if (birdBox && birdBox.score >= 0.25) {
        keepNearMiss(birdBox);
        noteNearMissExpiry();
      }
      // faint guesses aren't drawn
      if (birdBox && birdBox.score >= 0.25) {
        if (!signsSince) noteSign(nowAt);
        lastSignAt = Date.now();
      }
      if (isGuardActive()) {
        if (recording) {
          discardVisit();
          noteOwnRecordingChange();
        }
        noteBirdPresence(false);
      }
      if (birdPresent) {
        noteLastSeenAt();
        noteScore(Math.max(bestScore, birdBox.score));
        if (!recording && !outOfSpace && watching) {
          startVisit(birdBox);
          noteOwnRecordingChange();
        }
      }
      // Geometric evidence follows the arrival across recorder parts. Strong or moving bird evidence protects the
      // whole visit, so a later weak stationary tail cannot erase an earlier real bird.
      const firstVisitPart = !!(recording && visitRecorder && visitRecorder.clip && visitRecorder.clip.arrivedAt);
      const isVisitStillBox = !!(
        recording &&
        visitRecorder &&
        visitRecorder.clip &&
        hasVisitStayedPut(
          firstVisitPart ? visitRecorder.clip.started : null,
          isBirdAboveWeakThreshold ? birdBox : null,
          { width: frameWidth(), height: frameHeight() },
        )
      );
      // Stillness is measured around the box since the previous look, so plants swaying elsewhere cannot keep a
      // still thing recording.
      const isVisitNeverMoved = !!(
        firstVisitPart &&
        hasVisitNeverMoved(visitRecorder.clip.started, birdBox, (region) => changedShareIn(region, previousLookAt))
      );
      if (isVisitNeverMoved || isVisitStillBox) {
        addStillSpot(birdBox, Date.now(), { geometric: isVisitStillBox });
        discardStillVisit();
        noteOwnRecordingChange();
        noteBirdPresence(false);
        resetWeakHits();
        log(
          `"bird" ${Math.round(birdBox.score * 100)} % at ${Math.round(birdBox.x)},${Math.round(birdBox.y)} (${Math.round(
            birdBox.w,
          )}x${Math.round(birdBox.h)}) ${isVisitStillBox ? "stayed weak and geometrically still" : "never moved in a still box"} for ${
            (isVisitStillBox ? STILL_BOX_AFTER_MS : NEVER_MOVED_AFTER_MS) / 1000
          } s: video discarded, spot ignored until bird evidence changes`,
        );
      }
      if (
        recording &&
        visitRecorder &&
        birdPresent &&
        isBirdSure &&
        birdBox.score >= 0.7 &&
        birdsInLastLook === 1 &&
        outcome.completed &&
        !outcome.blocked &&
        finder?.id === "tuned" &&
        (finder.acceptsImageData || $("setting-show-boxes").checked)
      ) {
        // A repeated crop cannot extend the two-second deadline. Only a real finder look can re-anchor it.
        if (tracking?.reused) {
          tracking.box = birdBox;
          visitTrack = tracking;
        } else {
          const width = frameWidth(),
            height = frameHeight();
          const match = createVisitTrack(birdBox, motion.pixels, width, height, nowAt);
          if (match)
            visitTrack = {
              match,
              recorder: visitRecorder,
              stream: cameraStream,
              rotation,
              width,
              height,
              box: birdBox,
              finder,
              crop: tracking?.crop || (isWholeFrame ? previousTrack?.crop : null),
            };
        }
      }
      // A faint box near the last bird position can indicate a missed detection. A box of similar size keeps the
      // visit going for RECORD_AFTER_LAST_SEEN_MS after the last sure look; local bird-sized motion extends it for
      // RECORD_ON_MOTION_ONLY_MS. Restricting that motion avoids prolonging visits for nearby moving plants. These
      // signs also direct the next look toward the bird.
      let birdSign = "";
      if (recording && !birdPresent && lastBox && Date.now() - lastSeenAt < RECORD_AFTER_LAST_SEEN_MS) {
        const nearbyRegion = squareAround(lastBox, 3, 0),
          birdAreaPxSquared = lastBox.w * lastBox.h;
        if (
          birdBox &&
          birdBox.score >= 0.2 &&
          birdBox.w * birdBox.h > birdAreaPxSquared / 3 &&
          birdBox.w * birdBox.h < birdAreaPxSquared * 3 &&
          overlap(birdBox, nearbyRegion) > 0.5
        ) {
          birdSign = "faint bird";
          keepBox({ ...birdBox, score: lastBox.score });
        } else if (Date.now() - lastSeenAt < RECORD_ON_MOTION_ONLY_MS) {
          const motionCenter = motionCentroid(nearbyRegion, previousLookAt, lastBox);
          if (motionCenter) {
            birdSign = "motion";
            keepBox({ ...lastBox, x: motionCenter.x - lastBox.w / 2, y: motionCenter.y - lastBox.h / 2 });
          }
        }
        if (birdSign) noteRecordingSign();
      }
      // (the first 1.5 s of a visit on a slow phone: no candidate photos, see inArrivalWindow)
      if (
        recording &&
        birdBox &&
        isBirdAboveWeakThreshold &&
        visitRecorder &&
        visitRecorder.clip &&
        !inArrivalWindow()
      ) {
        noteActionPhoto(visitRecorder.clip, birdBox);
        addCandidatePhoto(visitRecorder.clip, birdBox, "best");
      }
      // the visit's route: every look with a box, for «Seguimiento» on its own video
      if (recording && birdBox && visitRecorder && visitRecorder.clip)
        noteVisitLook(
          visitRecorder.clip,
          birdBox,
          isBirdAboveWeakThreshold,
          tracking?.reused ? nowAt : Date.now() - lookMs,
          frameWidth(),
          frameHeight(),
        );
      // the visit's area: every place it saw its bird(s)
      if (
        recording &&
        birdBox &&
        isBirdAboveWeakThreshold &&
        visitRecorder &&
        visitRecorder.clip &&
        visitRecorder.clip.birdBox
      ) {
        const visitBox = visitRecorder.clip.birdBox,
          leftFraction = Math.min(visitBox.x, birdBox.x / frameWidth()),
          topFraction = Math.min(visitBox.y, birdBox.y / frameHeight());
        const rightFraction = Math.max(visitBox.x + visitBox.w, (birdBox.x + birdBox.w) / frameWidth()),
          bottomFraction = Math.max(visitBox.y + visitBox.h, (birdBox.y + birdBox.h) / frameHeight());
        extendVisitBox(visitBox, {
          x: leftFraction,
          y: topFraction,
          w: rightFraction - leftFraction,
          h: bottomFraction - topFraction,
        });
      }
      if (recording) replaceMaxBirds(Math.max(maxBirds, birdsInLastLook || 1));
      if (IS_MULTIVISTA) {
        // the first 1.5 s of a visit on a slow phone: no ?diag pictures (see inArrivalWindow)
        const isArrivalWindow = inArrivalWindow();
        if (!isArrivalWindow) {
          if (isRecorderRunning() && Date.now() - lastFrameSentAt >= (birdBox ? 3000 : 30000)) {
            await yieldToPage();
            if (shouldStopLook()) return;
          }
          sendFrame(birdBox, isGuardActive() ? "person" : birdPresent ? "recording" : birdBox ? "faint" : "none");
        }
        const formatScorePercent = (fraction) => Math.round(fraction * 100) + " %";
        const decision =
          isVisitNeverMoved || isVisitStillBox || (isStillBirdDoubtful && (isBirdSure || weakHits >= 2))
            ? "NOT recording: nothing moved"
            : isGuardActive()
              ? isBlockerAPerson()
                ? "NOT recording: person"
                : "NOT recording: pet"
              : birdPresent
                ? wasRecording
                  ? "keeps recording"
                  : outOfSpace
                    ? "NOT recording: no space"
                    : "STARTS recording"
                : (birdBox
                    ? `below threshold (records from ${formatScorePercent(minScore())}, or 2 in a row from ${formatScorePercent(
                        twoInARowScore(),
                      )})`
                    : "no bird") + (birdSign ? ` · keeps recording: ${birdSign} where it was` : "");
        if (nearMiss) log(nearMissLine(nearMiss, decision));
        if (
          birdBox ||
          birdSign ||
          hasMotion ||
          isGuardActive() ||
          (hasSmallMotion && Date.now() - lookLoggedAt > 2000) ||
          Date.now() - lookLoggedAt > 15000
        ) {
          lookLoggedAt = Date.now();
          log(
            `motion ${(motion.ratio * 100).toFixed(1)} %${
              hasSmallMotion ? " (small motion)" : ""
            } · look ${Math.round(selectedLookRegion.w)}x${Math.round(selectedLookRegion.h)} · bird ${
              birdBox
                ? formatScorePercent(birdBox.score) +
                  ` at ${Math.round(birdBox.x)},${Math.round(birdBox.y)} (${Math.round(birdBox.w)}x${Math.round(
                    birdBox.h,
                  )})`
                : "-"
            } · ${decision} · ${Math.round(lookMs)} ms/look`,
          );
        }
        // Skip constructing localized marks when the picture would immediately be rate-limited.
        const shotAge = Date.now() - lastShotAt;
        if (!isArrivalWindow && shotAge >= 3000 && (birdBox || isGuardActive() || shotAge > 20000)) {
          if (isRecorderRunning()) {
            await yieldToPage();
            if (shouldStopLook()) return;
          }
          sendShot(
            `bird ${birdBox ? formatScorePercent(birdBox.score) : "-"} · ${decision}`,
            [
              [selectedLookRegion, "region", spanishText("multivista.watching")],
              // the picture's marks carry words only: the viewer shows these pictures to people
              ...(birdBox
                ? [
                    [
                      birdBox,
                      isBirdAboveWeakThreshold ? "bird" : "unsure",
                      spanishText(isBirdAboveWeakThreshold ? "box.bird" : "box.maybeBird"),
                    ],
                  ]
                : []),
              ...blockers
                .filter((blocker) => Date.now() - blocker.t < 2500)
                .map((blocker) => [blocker, "blocker", spanishText("box." + blocker.name)]),
            ],
            birdBox,
          );
        }
        // only people seen now
      }
      // Classify species while the bird is visible, normally every 1.2 seconds, and combine multiple votes. Slow
      // devices limit consecutive model calls to protect recording; overdue classification still runs so finder and
      // privacy work cannot consume its entire budget.
      const isClassificationOverdue = Date.now() - lastClassifiedAt > (voteCount ? 5000 : 3000);
      // Worker species inference (loadRegionalModel) costs about 2 ms on the page and keeps its 1.2-second pace
      // without arrival, budget or backoff restrictions. Page inference uses all three limits: 2.5 seconds on slow
      // devices, no first-arrival work (inArrivalWindow), and still frames during shouldThrottle.
      // isClassificationOverdue still permits late work. A model that has a worker waits for it while its worker is
      // being prepared again: its page inference would hold the camera for a quarter second per look.
      const isMotionLow = motion.ratio < motionThreshold() * 0.5 && !hasSmallMotion,
        isClassificationInWorker = !!speciesModel && !!speciesModel.inWorker;
      if (
        recording &&
        looksForSpeciesWhileRecording() &&
        birdBox &&
        isBirdAboveWeakThreshold &&
        speciesModel &&
        !(speciesModel.workerOnlyWhileRecording && !isClassificationInWorker) &&
        Date.now() - lastClassifiedAt > (isFinderSlow && !isClassificationInWorker ? 2500 : 1200) &&
        (isClassificationInWorker ||
          (!(isFinderSlow && modelCallsThisTick > 1 && !isClassificationOverdue) &&
            !inArrivalWindow() &&
            (!shouldThrottle || isMotionLow || isClassificationOverdue)))
      ) {
        if (isRecorderRunning()) {
          await yieldToPage();
          if (shouldStopLook()) return;
        }
        replaceLastClassifiedAt(Date.now());
        if (!isClassificationInWorker) countModelCall();
        const speciesPredictions = await classifyBox(birdBox);
        if (shouldStopLook()) return;
        if (speciesPredictions && recording) {
          rememberLook(birdBox, speciesPredictions);
          const sureLook = countSpeciesLook(speciesPredictions, birdBox);
          if (sureLook) {
            const { speciesIndex, sureClassificationCount, distanceMeters } = sureLook;
            if (distanceMeters && visitRecorder && visitRecorder.clip)
              noteLookDistance(visitRecorder.clip, distanceMeters);
            if (IS_MULTIVISTA && distanceMeters)
              log(
                `${speciesLabels[speciesIndex][2] || speciesLabels[speciesIndex][1]} · distance ~${formatDistance(distanceMeters, "en")} (${Math.round(
                  Math.max(birdBox.w, birdBox.h),
                )} px)`,
              );
            // this species is really here: the first one is in the first-sight photo, a new one gets its own
            if (sureClassificationCount === 3) {
              if (firstSpecies < 0) replaceFirstSpecies(speciesIndex);
              else addSpeciesPhoto(birdBox, speciesIndex);
            }
          }
          const speciesVerdict = finalVerdict();
          setCurrentSpeciesName(speciesVerdict && speciesVerdict.sure ? speciesName(speciesVerdict) : null);
          if (isClassificationInWorker || !(isFinderSlow && modelCallsThisTick > 2))
            await classifyOtherBirds(birdBox, isFinderSlow);
        }
      }
    } finally {
      endLook();
    }
  }
  const watchStatus = watchStatusFor(textIdOf($("status")), !!recording);
  if (watchStatus) showStatus(watchStatus);
  if (recording) {
    const recordingDurationSeconds = (Date.now() - visitStartedAt) / 1000;
    showBadge(
      recordingDurationSeconds < 60
        ? msg("status.recordingABirdS", { n: Math.round(recordingDurationSeconds) })
        : msg("status.recordingABirdMin", {
            n: Math.floor(recordingDurationSeconds / 60),
            total: String(Math.floor(recordingDurationSeconds % 60)).padStart(2, "0"),
          }),
    );
    // Finish after a look started beyond the postroll finds no bird, or after RECORD_AFTER_LAST_SEEN_MS regardless.
    // Longer visits continue through splitVisit, whose recorder starts two seconds before the cut. While a look
    // yields to the page, other ticks must not end or replace its visit; the owning tick handles that when the look
    // finishes.
    const recordingEndsAt = Math.max(lastSeenAt, lastRecordingSignAt) + $("setting-postroll-seconds").value * 1000;
    if (!lookRunning) {
      if (lastLookAt > recordingEndsAt || Date.now() > recordingEndsAt + RECORD_AFTER_LAST_SEEN_MS) finishVisit();
      else continueRecording(recordingDurationSeconds, birdPresent);
    }
  } else showIdleBadge(hasMotion);
  // room left on the device
  if (Date.now() - lastSpaceCheckAt > 30000) {
    lastSpaceCheckAt = Date.now();
    makeSpaceForRecording();
  }
  // Apply sharpPhotos or slowMotion changes after the current visit ends.
  if (cameraReopenPending && !recording && !lookRunning && watching) {
    clearCameraReopenRequest();
    openCamera()
      .then(() => {
        resetMotionBackground();
        log(
          "camera: settings change applied · " +
            frameWidth() +
            "x" +
            frameHeight() +
            " at " +
            currentFrameRate() +
            " fps",
        );
      })
      .catch(() => {});
  }
  const isNobodyButtonHidden = !(isGuardActive() && blockers.some((blocker) => Date.now() - blocker.t < 4000));
  // Handle the explicit watch.nobodyIsHere action.
  if ($("nobody-here").hidden !== isNobodyButtonHidden) $("nobody-here").hidden = isNobodyButtonHidden;
  const drawingStartedAt = performance.now();
  drawOverlay(recording ? prediction : null);
  noteStepIfSlow("drawing", drawingStartedAt);
}

const OUTSIDE_MOTION_CELL_THRESHOLD = 8;
let lastSpaceCheckAt = 0;
function showCountdown(nowAt) {
  const n = Math.ceil((armedAt - nowAt) / 1000);
  if (n === countdownSeconds) return;
  countdownSeconds = n;
  showBadge(msg("status.startsInS", { n }));
  showStatus("status.startsInS", { n });
}
function showIdleBadge(hasMotion) {
  showBadge(
    isGuardActive()
      ? isBlockerAPerson()
        ? "status.aPersonIsHereNotRecording"
        : "status.aPetIsHereNotRecording"
      : outOfSpace
        ? "status.noSpaceSaveYourVideos"
        : hasMotion
          ? "status.somethingSMovingLookingForBirds"
          : "status.watching",
  );
}

export function armAt(source = "tap") {
  resetVisitTrack();
  resetFinderDuty(IS_MULTIVISTA ? Number(new URLSearchParams(location.search).get("finderDuty")) : 50);
  phoneLooks = /iPhone/.test(USER_AGENT) ? createPhoneLooks() : null;
  const nowAt = Date.now();
  // A tap and a newly scanned QR leave time to put the phone down. Only a verified
  // unattended restart can skip it. Never change the selected delay or the privacy checks.
  countdownSeconds = 0;
  const delay = IS_MULTIVISTA && source === "resume" ? 0 : Number($("setting-start-delay-seconds").value);
  armedAt = nowAt + (Number.isFinite(delay) ? Math.max(0, Math.min(delay, 60)) * 1000 : 0);
  // The Stop button appears before the first 250 ms tick. Match its state without starting an extra look.
  if (watching && !recording && !cameraIssue && isCameraRunning()) {
    if (armedAt > nowAt) showCountdown(nowAt);
    else showIdleBadge(false);
  }
  return armedAt;
}
