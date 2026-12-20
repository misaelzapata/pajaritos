// Detection pacing during recording.
import { log } from "../core/log.js";
import { THROTTLE_KEY } from "../storage/local-storage.js";
import { finder } from "../finder/finder.js";
import { isFrozenVisit } from "./frozen-visit.js";
// Recording backoff is retained per finder on this device. A frozen visit (isFrozenVisit) enables it: no extra
// mirrored, closer or second-region looks; eight look durations between looks, bounded below and above; species checks on the
// page only on still frames. Five consecutive clean visits disable it. Full-frame people and pet checks keep their
// pace.
// Bounding the interval keeps a slow running estimate from splitting one visit into several.
const MAX_THROTTLED_GAP_MS = 3000;
export function throttledLookInterval(lookMs, capMs = MAX_THROTTLED_GAP_MS) {
  return Math.min(capMs, Math.max(1000, 8 * lookMs));
}
let throttle = {};
export function initLookThrottle() {
  try {
    throttle = JSON.parse(localStorage.getItem(THROTTLE_KEY) || "{}") || {};
  } catch (caughtError) {
    throttle = {};
  }
}
export function isThrottled() {
  return !!(throttle[(finder && finder.id) || "basic"] || {}).on;
}
export function updateThrottle(freezeStats, finderId) {
  if (!freezeStats || freezeStats.source === "none" || !finderId) return;
  const finderThrottle = throttle[finderId] || { on: false, cleanVisits: 0 },
    wasThrottled = finderThrottle.on;
  if (isFrozenVisit(freezeStats)) {
    finderThrottle.on = true;
    finderThrottle.cleanVisits = 0;
  } else if (finderThrottle.on && ++finderThrottle.cleanVisits >= 5) {
    finderThrottle.on = false;
    finderThrottle.cleanVisits = 0;
  }
  throttle[finderId] = finderThrottle;
  try {
    localStorage.setItem(THROTTLE_KEY, JSON.stringify(throttle));
  } catch (caughtError) {}
  if (finderThrottle.on !== wasThrottled)
    log(
      finderThrottle.on
        ? `▣ throttle: videos freeze, looking less while recording (finder ${finderId})`
        : `▣ throttle: 5 visits without gaps, looking as usual again (finder ${finderId})`,
    );
}
