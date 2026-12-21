// The near-miss check, a beta setting that is off by default. A bird box that COCO-SSD scores too low to record gets
// one look by the tuned finder on the same frame, and a bird there starts the visit as a sure COCO-SSD box would.
// COCO-SSD stays the searcher with its own rule unchanged, and the tuned finder still loads on demand and is let go
// after idle (finder.js). With the setting off nothing here looks or loads, nor while the battery runs down
// (battery-pause.js).
import { withTimeout } from "../core/timing.js";
import { frameHeight, frameWidth, squareAround } from "../camera/frame.js";
import { frameOf } from "../camera/look-frames.js";
import { inZone } from "../camera/zone.js";
import { recording } from "../state/activity.js";
import { isNearMissCheckOn, minScore } from "../state/settings.js";
import { tunedFraction, tunedMs } from "../state/tuning.js";
import { checksPausedForBattery } from "./battery-pause.js";
import {
  CONFIRMATION_BIRD_SCORE,
  IS_TWO_STEP_ENABLED,
  currentConfirmationFinder,
  loadConfirmationFinder,
  noteConfirmationLook,
  rescaleBirdScore,
  retireConfirmationFinder,
} from "../finder/finder.js";

// COCO-SSD scores a small brown bird on green grass as low as 10 %; the tuned finder's look decides those.
export const NEAR_MISS_FLOOR = 0.1;
// A tuned look takes about 0.7 s on an Android: one every 3 s leaves COCO-SSD most of the phone.
export const NEAR_MISS_INTERVAL_MS = 3000;
// The watch loop waits for this look, so a late answer counts as no bird rather than holding the searcher.
export const NEAR_MISS_LOOK_TIMEOUT_MS = 5000;

// The floor, the interval and the tuned finder's bar in effect: the constants, or a debug tuning (state/tuning.js).
export function nearMissFloor() {
  return tunedFraction("nearMissFloorPercent") ?? NEAR_MISS_FLOOR;
}
export function nearMissIntervalMs() {
  return tunedMs("nearMissEverySeconds") ?? NEAR_MISS_INTERVAL_MS;
}
export function nearMissBar() {
  return tunedFraction("tunedBarPercent") ?? CONFIRMATION_BIRD_SCORE;
}

let lastCheckAt = -Infinity;

// Why a near miss gets no tuned look now, or "" when it gets one. "not ready" means the tuned finder is not loaded.
export function nearMissSkip({
  on,
  twoStep,
  watcherId,
  isRecording,
  batteryPaused = false,
  score,
  threshold,
  isInZone,
  now,
  lastAt,
  ready,
  floor = NEAR_MISS_FLOOR,
  intervalMs = NEAR_MISS_INTERVAL_MS,
}) {
  if (!on || !twoStep) return "off";
  // The tuned finder only vouches for the searcher it is paired with.
  if ((watcherId || "basic") !== "basic") return "not COCO-SSD";
  if (isRecording) return "recording";
  if (batteryPaused) return "battery falling";
  if (!(score >= floor && score < threshold)) return "out of range";
  if (!isInZone) return "outside the zone";
  if (now - lastAt < intervalMs) return "too soon";
  if (!ready) return "not ready";
  return "";
}

// The best bird the tuned finder sees in a square around the box, on the app's score scale. The square is the one the
// idle re-check cuts from a visit's frames, where the confirmation bar was measured.
async function tunedBirdScore(tunedFinder, birdBox) {
  const sidePx = tunedFinder.inputSize || 480,
    crop = squareAround(birdBox, 2.5, Math.min(frameWidth(), frameHeight()) * 0.5),
    canvas = document.createElement("canvas");
  canvas.width = canvas.height = sidePx;
  noteConfirmationLook();
  try {
    canvas.getContext("2d").drawImage(frameOf(birdBox), crop.x, crop.y, crop.w, crop.h, 0, 0, sidePx, sidePx);
    let detections;
    try {
      detections = await withTimeout(tunedFinder.detect(canvas, 10, 0.2), NEAR_MISS_LOOK_TIMEOUT_MS);
    } catch (error) {
      // A stopped worker would fail the visits' own confirmation as well; a slow one is only skipped this time.
      if (error?.code !== "timeout") retireConfirmationFinder(tunedFinder);
      throw error;
    }
    return Math.max(
      0,
      ...detections
        .filter((detection) => detection.class === "bird")
        .map((detection) =>
          tunedFinder.birdThreshold ? rescaleBirdScore(detection.score, tunedFinder.birdThreshold) : detection.score,
        ),
    );
  } finally {
    noteConfirmationLook();
    canvas.width = canvas.height = 0;
  }
}

// The tuned finder's verdict on a box below the recording threshold: { cocoScore, tunedScore, confirmed, failure }, or
// null when the box gets no look. A tuned finder that is not loaded starts loading and the box goes without a look: the
// watch loop never waits for a load.
export async function checkNearMiss(birdBox, watcherId) {
  const now = Date.now(),
    tunedFinder = currentConfirmationFinder(),
    skip = nearMissSkip({
      on: isNearMissCheckOn(),
      twoStep: IS_TWO_STEP_ENABLED,
      watcherId,
      isRecording: recording,
      batteryPaused: checksPausedForBattery(),
      score: birdBox.score,
      threshold: minScore(),
      isInZone: inZone(birdBox),
      now,
      lastAt: lastCheckAt,
      ready: !!tunedFinder,
      floor: nearMissFloor(),
      intervalMs: nearMissIntervalMs(),
    });
  if (skip && skip !== "not ready") return null;
  lastCheckAt = now;
  const verdict = { cocoScore: birdBox.score, tunedScore: null, confirmed: false, failure: "" };
  if (skip) {
    loadConfirmationFinder();
    return { ...verdict, failure: "not loaded yet" };
  }
  try {
    const tunedScore = await tunedBirdScore(tunedFinder, birdBox);
    return { ...verdict, tunedScore, confirmed: tunedScore >= nearMissBar() };
  } catch (error) {
    return {
      ...verdict,
      failure: error?.code === "timeout" ? `no answer in ${NEAR_MISS_LOOK_TIMEOUT_MS / 1000} s` : "failed",
    };
  }
}

const percent = (fraction) => Math.round(fraction * 100) + " %";

// One log line per check, in the words of the look line: what the tuned finder saw, then what the watch did.
export function nearMissLine(verdict, decision) {
  const tuned = verdict.tunedScore == null ? verdict.failure : percent(verdict.tunedScore);
  return `near miss ${percent(verdict.cocoScore)} → tuned finder ${tuned} · ${verdict.confirmed ? decision : "no"}`;
}
