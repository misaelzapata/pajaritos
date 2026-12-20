// Overnight pause for a quiet, dark iPhone camera.
const DARK_SETTLE_MS = 10000;
const DARK_LOOK_INTERVAL_MS = 15000;

// Each watching session owns its history. The camera and small motion grid keep running at their usual pace.
export function createPhoneLooks() {
  let darkSince = null;
  let paused = false;
  let wakePending = false;

  // Evaluate every motion picture, even while another look owns the finder. A single brighter picture must
  // survive the lock and bypass both the night interval and the ordinary idle interval.
  function update(nowAt, motion, canPause) {
    const dark = canPause && motion.dark && !motion.ratio && !motion.outsideChangedCells;
    const hour = dark ? new Date(nowAt).getHours() : null;
    if (dark && (hour >= 22 || hour < 6)) {
      darkSince ??= nowAt;
      paused = nowAt - darkSince >= DARK_SETTLE_MS;
    } else {
      if (paused) wakePending = true;
      darkSince = null;
      paused = false;
    }
    return paused;
  }

  function started() {
    wakePending = false;
  }

  function due(elapsedMs, ordinaryLookDue) {
    return wakePending || (paused ? elapsedMs >= DARK_LOOK_INTERVAL_MS : ordinaryLookDue);
  }

  return { update, started, due };
}
