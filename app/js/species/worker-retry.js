// When the species worker is prepared again after it failed to start or stopped working.
// A start can fail for a moment (the computer serving the app is busy, the app is being updated), and the page's
// fallback holds the camera for a quarter second per look. So the worker is tried again a few times per session,
// waiting longer each time, and again whenever the page comes back to the front, at most once per 30 seconds.
export const WORKER_RETRY_DELAYS_MS = [10e3, 60e3, 5 * 60e3, 15 * 60e3],
  FRONT_RETRY_MIN_GAP_MS = 30e3;

// prepare() makes a worker (a promise); onReady(worker) takes one that is ready. Returns the controls: failed()
// after a failure, pageShown() when the page is on screen again, stop() when the model is released.
export function createWorkerRetry({
  prepare,
  onReady,
  log = () => {},
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  let timedRetries = 0,
    lastAttemptAt = -Infinity,
    workerDown = false,
    attemptRunning = false,
    retryTimer = null,
    stopped = false;
  function attempt() {
    retryTimer = null;
    attemptRunning = true;
    lastAttemptAt = now();
    prepare().then(
      (worker) => {
        attemptRunning = false;
        if (stopped) worker.terminate();
        else {
          workerDown = false;
          onReady(worker);
        }
      },
      (error) => {
        attemptRunning = false;
        if (stopped) return;
        log(`species: the worker failed to start again (${(error && error.message) || error})`);
        failed();
      },
    );
  }
  function failed() {
    workerDown = true;
    if (stopped || attemptRunning || retryTimer) return;
    const delayMs = WORKER_RETRY_DELAYS_MS[timedRetries];
    if (delayMs === undefined) {
      log("species: the worker is tried again when the page comes back to the front");
      return;
    }
    timedRetries++;
    retryTimer = setTimer(attempt, delayMs);
  }
  function pageShown() {
    if (stopped || !workerDown || attemptRunning || now() - lastAttemptAt < FRONT_RETRY_MIN_GAP_MS) return;
    // a waiting timed retry is not spent: this attempt takes its place
    if (retryTimer) {
      clearTimer(retryTimer);
      timedRetries--;
    }
    attempt();
  }
  function stop() {
    stopped = true;
    if (retryTimer) clearTimer(retryTimer);
    retryTimer = null;
  }
  return { failed, pageShown, stop };
}
