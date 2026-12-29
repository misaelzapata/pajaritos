// The home computer's debug tuning of the watch's and the live picture's numbers, taken only by a linked debug build.
// While testing, the computer sends it with the phone's own instructions (multivista/instructions.js). The gate is the
// one of core/error-report.js; anywhere else nothing is kept and every number stays the app's own. Nothing is stored
// on the phone, so a reload starts from the app's numbers until the next instructions arrive.
import { IS_MULTIVISTA } from "../core/env.js";
import { debugEnabled } from "../core/flags.js";
import { TUNING_NUMBERS, readTuning } from "./tuning-numbers.js";

let tuning = {};

// Read at every use as well, so leaving Multivista drops the tuning at once.
export function isTuningAllowed() {
  return debugEnabled === true && IS_MULTIVISTA === true;
}

// Takes the computer's tuning; an absent or empty one gives the app's numbers back. Whether any number changed.
export function setTuning(raw) {
  const next = isTuningAllowed() ? readTuning(raw) : {};
  const hasChanged = TUNING_NUMBERS.some(({ key }) => next[key] !== tuning[key]);
  tuning = next;
  return hasChanged;
}

export function isTuned() {
  return isTuningAllowed() && Object.keys(tuning).length > 0;
}

// A tuned percentage as a fraction, or null when nothing tunes it here.
export function tunedFraction(key) {
  return isTuningAllowed() && key in tuning ? tuning[key] / 100 : null;
}

// A tuned number of seconds in milliseconds, or null when nothing tunes it here.
export function tunedMs(key) {
  return isTuningAllowed() && key in tuning ? tuning[key] * 1000 : null;
}

// A tuned number as a person types it (pixels, frames a second), or null when nothing tunes it here.
export function tunedNumber(key) {
  return isTuningAllowed() && key in tuning ? tuning[key] : null;
}

const shown = (value) => Math.round(value * 10) / 10;

// The log line for a change, from the numbers in effect before to those after, both as a person types them:
// «tuning: record 50→40 %, two in a row 35→25 %, still bird 70 %, …». «tuning off» when the app's own are back.
export function tuningLine(before, after, tuned) {
  const numbers = TUNING_NUMBERS.map(({ key, label, unit }) => {
    const was = shown(before[key]),
      now = shown(after[key]);
    return `${label} ${was === now ? now : was + "→" + now} ${unit}`;
  });
  return (tuned ? "tuning: " : "tuning off: ") + numbers.join(", ");
}
