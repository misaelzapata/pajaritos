// A phone that gives no battery reading, such as an iPhone, never gets the battery pause (battery-pause.js), yet the
// idle photo re-check can keep it working hard enough to run hot. Two signs say so: the watch's looks take well over
// their usual time, or the confirming finder takes seconds per look. Either one pauses the re-check for half an hour.
import { battery, IS_MOBILE } from "../core/device.js";
import { log } from "../core/log.js";
import { watching } from "../state/activity.js";

// The watch's looks count as slow past twice their usual time, the median of one reading a minute while watching (a
// cool iPhone's minutes range over about twice their median). The confirming finder takes about 0.7 s a look on a
// cool iPhone; 4 s and more is a phone that is hot or busy with something else.
export const STRAIN_LOOK_FACTOR = 2,
  STRAIN_CONFIRMATION_LOOK_MS = 4000,
  STRAIN_PAUSE_MS = 30 * 60e3;
const LOOK_READING_EVERY_MS = 60e3,
  LOOK_READINGS_KEPT = 240,
  LOOK_READINGS_NEEDED = 5;

let lookReadings = [],
  lastReadingAt = -Infinity,
  pausedUntil = 0,
  resumeLogged = true;

const applies = () => IS_MOBILE && !battery;

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)];
}

function pause(sign, now) {
  if (now < pausedUntil) return;
  pausedUntil = now + STRAIN_PAUSE_MS;
  resumeLogged = false;
  log(`photo re-check paused: phone working hard (${sign}) · ${STRAIN_PAUSE_MS / 60e3} min`);
}

// The watch's estimated time per look (finder.js lookMs). One reading a minute while watching; a slow one pauses the
// re-check and is kept out of the usual time.
export function noteWatchLookMs(ms, now = Date.now()) {
  if (!applies() || !watching || !(ms > 0) || now - lastReadingAt < LOOK_READING_EVERY_MS) return;
  lastReadingAt = now;
  const usualMs = median(lookReadings);
  if (lookReadings.length >= LOOK_READINGS_NEEDED && ms > usualMs * STRAIN_LOOK_FACTOR)
    return pause(`looks ${Math.round(ms)} ms, usually ${Math.round(usualMs)} ms`, now);
  lookReadings.push(ms);
  if (lookReadings.length > LOOK_READINGS_KEPT) lookReadings.shift();
}

// The time one look of the confirming finder took, from a visit's confirmation or the re-check.
export function noteConfirmationLookMs(ms, now = Date.now()) {
  if (applies() && ms >= STRAIN_CONFIRMATION_LOOK_MS) pause(`confirming finder ${Math.round(ms)} ms/look`, now);
}

// Whether the re-check waits for the phone to rest. One line when the rest is over.
export function recheckPausedForHeat(now = Date.now()) {
  if (now < pausedUntil) return true;
  if (!resumeLogged) {
    resumeLogged = true;
    log("photo re-check resumed: the phone rested");
  }
  return false;
}
