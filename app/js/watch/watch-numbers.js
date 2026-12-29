// The numbers the watch decides with, each tunable by the home computer (multivista/debug-tuning.js).
// Each is the owner's setting or the watch's own constant unless a tuning (state/tuning.js) is in effect.
import { minScore, twoInARowScore } from "../state/settings.js";
import { tunedFraction } from "../state/tuning.js";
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
