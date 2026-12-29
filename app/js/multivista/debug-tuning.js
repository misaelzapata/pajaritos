// The home computer's debug tuning, applied to the watch's numbers and to the live picture.
// One log line says every number in effect whenever any of them changes, so the computer's log shows what each look was
// judged with and what each live viewer was sent.
import { log } from "../core/log.js";
import { isTuned, setTuning, tuningLine } from "../state/tuning.js";
import { watchNumbers } from "../watch/watch-numbers.js";
import { liveNumbers } from "./live-encoding.js";
import { retuneLiveViews } from "./live-view.js";

const numbersInEffect = () => ({ ...watchNumbers(), ...liveNumbers() });

// Takes the tuning the home computer sent with the phone's instructions; an open live picture follows at once.
export function applyTuning(raw) {
  const before = numbersInEffect();
  if (!setTuning(raw)) return;
  const after = numbersInEffect();
  log(tuningLine(before, after, isTuned()));
  if (before.liveHeightPx !== after.liveHeightPx || before.liveFrameRate !== after.liveFrameRate) retuneLiveViews();
}
