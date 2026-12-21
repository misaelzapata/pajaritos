// The numbers the watch decides with, and the home computer's debug tuning of them.
// Each is the owner's setting or the watch's own constant unless a tuning (state/tuning.js) is in effect.
import { log } from "../core/log.js";
import { minScore, twoInARowScore } from "../state/settings.js";
import { isTuned, setTuning, tunedFraction, tuningLine } from "../state/tuning.js";
import { nearMissBar, nearMissFloor, nearMissIntervalMs } from "./near-miss-check.js";

// With nothing moving for a while, a box must reach this score to start a visit (watch-loop.js).
export const STILL_BIRD_SCORE = 0.7;

export function stillBirdScore() {
  return tunedFraction("stillBirdPercent") ?? STILL_BIRD_SCORE;
}

// The numbers in effect now, as a person types them, keyed as state/tuning-numbers.js names them.
export function watchNumbers() {
  return {
    recordPercent: minScore() * 100,
    twoInARowPercent: twoInARowScore() * 100,
    stillBirdPercent: stillBirdScore() * 100,
    nearMissFloorPercent: nearMissFloor() * 100,
    nearMissEverySeconds: nearMissIntervalMs() / 1000,
    tunedBarPercent: nearMissBar() * 100,
  };
}

// Takes the tuning the home computer sent; one log line says the numbers in effect whenever they change, so the
// computer's log shows what each look was judged with.
export function applyTuning(raw) {
  const before = watchNumbers();
  if (setTuning(raw)) log(tuningLine(before, watchNumbers(), isTuned()));
}
