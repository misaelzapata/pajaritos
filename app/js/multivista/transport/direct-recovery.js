// A direct connection's lifetime: bounded liveness checks and retries across sleep and wake.
const RETRY_AFTER_MS = 2000;
const RETRY_AFTER_MAX_MS = 30000;
const PROBE_IDLE_MS = 2000;
// A busy computer can briefly stall the channel. Five seconds leaves room for a delayed
// response while the full idle and probe interval stays below the viewer's retry deadline.
const PROBE_WITHIN_MS = 5000;

const aborted = () => new DOMException("The connection was replaced", "AbortError");

// Owns one opening attempt or live connection. `probe` proves that the application channel still answers;
// ICE consent alone can keep succeeding after a restarted engine has lost its DTLS and SCTP session.
export function createDirectRecovery({ connect, probe, retire, onState, probeOnWake = false }) {
  let current = null;
  let active = false;
  let connectedBefore = false;
  let failedAt = -Infinity;
  let failuresInARow = 0;
  let retryTimer = null;
  let wakeTimer = null;
  let pageAway = false;
  const page = globalThis.document;
  const browser = globalThis.window;
  // The browser's online flag is not consulted: it can say offline while the home network works, and the computer
  // is on the home network, which needs no internet. A network change still brings a quick retry ("online").
  const available = () => !pageAway;
  const later = (callback, milliseconds) => {
    const timer = setTimeout(callback, milliseconds);
    timer?.unref?.();
    return timer;
  };
  const retryDelay = () =>
    connectedBefore
      ? RETRY_AFTER_MS
      : Math.min(RETRY_AFTER_MS * 2 ** Math.max(0, failuresInARow - 1), RETRY_AFTER_MAX_MS);

  function clearRetry() {
    clearTimeout(retryTimer);
    retryTimer = null;
  }

  function retry() {
    clearRetry();
    if (!active || !available()) return;
    retryTimer = later(
      () => {
        retryTimer = null;
        get().catch(() => {});
      },
      Math.max(0, retryDelay() - (Date.now() - failedAt)),
    );
  }

  function discard(attempt) {
    clearTimeout(attempt.healthTimer);
    attempt.channelClosed?.();
    attempt.controller.abort(aborted());
    if (attempt.live) retire(attempt.live);
  }

  function lost(attempt) {
    if (current !== attempt) return;
    current = null;
    discard(attempt);
    onState("closed");
    retry();
  }

  function checkLater(attempt) {
    attempt.probing = false;
    if (current !== attempt || !active || !available()) return;
    const idle = Date.now() - attempt.live.lastReceivedAt;
    attempt.healthTimer = later(() => check(attempt), Math.max(1, PROBE_IDLE_MS - idle));
  }

  function check(attempt, force = false) {
    if (current !== attempt || !active || !available() || attempt.probing) return;
    if (!force && Date.now() - attempt.live.lastReceivedAt < PROBE_IDLE_MS) return checkLater(attempt);
    attempt.probing = true;
    const receivedFrames = attempt.live.receivedFrames;
    let bufferedAmount = attempt.live.channel.bufferedAmount;
    let checkedAt = Date.now();
    const controller = new AbortController();
    const cancelProbe = () => controller.abort(aborted());
    attempt.controller.signal.addEventListener("abort", cancelProbe, { once: true });
    const expire = () => {
      if (current !== attempt) return;
      // Any frame received meanwhile proves the channel is alive, even when the probe's answer was queued.
      if (attempt.live.receivedFrames !== receivedFrames) {
        controller.abort(aborted());
        checkLater(attempt);
        return;
      }
      const queued = attempt.live.channel.bufferedAmount;
      const drained = queued < bufferedAmount || attempt.live.lastDrainedAt > checkedAt;
      bufferedAmount = queued;
      checkedAt = Date.now();
      if (drained) {
        // A probe shares the ordered channel with uploads. Actual queue drain grants another response window;
        // enqueuing more data does not, so a stalled channel is still replaced after bounded silence.
        attempt.healthTimer = later(expire, PROBE_WITHIN_MS);
      } else {
        controller.abort(aborted());
        lost(attempt);
      }
    };
    attempt.healthTimer = later(expire, PROBE_WITHIN_MS);
    Promise.resolve()
      .then(() => probe(attempt.live, controller.signal))
      .then(
        () => {
          if (current !== attempt || controller.signal.aborted) return;
          clearTimeout(attempt.healthTimer);
          checkLater(attempt);
        },
        () => {
          if (current !== attempt || controller.signal.aborted) return;
          clearTimeout(attempt.healthTimer);
          // A valid reset (for example, a busy engine) also proves the application channel is alive.
          if (attempt.live.receivedFrames !== receivedFrames) checkLater(attempt);
          else lost(attempt);
        },
      )
      .finally(() => attempt.controller.signal.removeEventListener("abort", cancelProbe));
  }

  function listen() {
    if (active) return;
    active = true;
    pageAway = false;
    page?.addEventListener?.("visibilitychange", visibilityChanged);
    browser?.addEventListener?.("pageshow", pageshow);
    browser?.addEventListener?.("online", wake);
    browser?.addEventListener?.("pagehide", suspend);
  }

  function suspend(event) {
    if (event?.type === "pagehide") pageAway = true;
    clearRetry();
    clearTimeout(wakeTimer);
    wakeTimer = null;
    if (current) {
      const attempt = current;
      current = null;
      discard(attempt);
      onState("closed");
    }
  }

  function visibilityChanged() {
    if (page.visibilityState === "visible") wake();
    // A background camera can still record and report. Visibility alone must not close its working channel.
  }

  function pageshow(event) {
    // Initial loading can still be joining when the first pageshow arrives; only a restored page needs recovery.
    if (event.persisted !== false) wake();
  }

  function wake() {
    if (!active) return;
    pageAway = false;
    if (!available()) return;
    clearRetry();
    failedAt = -Infinity;
    failuresInARow = 0;
    // A renewed token can reopen a closed transport in the first foreground event.
    // The next event must share that handshake or the pairing check loses its channel.
    // Pagehide still suspends it, and the usual opening deadlines apply.
    if (current?.reopening && !current.live) return;
    if (wakeTimer !== null) return;
    // A wake commonly brings visibilitychange, pageshow and online together.
    wakeTimer = later(() => {
      wakeTimer = null;
      if (!active || !available()) return;
      // Foreground events also fire on ordinary tab switches. The live channel already
      // has a bounded health check, and replacing it abandons every pending request.
      if (current?.live && !current.live.closed) {
        // The viewer can check now instead of waiting for the idle timer. Never hit a
        // healthy camera twice or clear the expiry of a probe that is still in flight.
        if (probeOnWake && !current.probing && Date.now() - current.lastWakeProbe >= 500) {
          current.lastWakeProbe = Date.now();
          clearTimeout(current.healthTimer);
          check(current, true);
        }
        return;
      }
      if (current) {
        const attempt = current;
        current = null;
        discard(attempt);
      }
      get().catch(() => {});
    }, 0);
  }

  function opening(attempt) {
    const signal = attempt.controller.signal;
    return new Promise((resolve, reject) => {
      const cancel = () => reject(signal.reason);
      signal.addEventListener("abort", cancel, { once: true });
      Promise.resolve()
        .then(() => connect(signal))
        .then(
          (live) => {
            signal.removeEventListener("abort", cancel);
            if (signal.aborted) retire(live);
            else resolve(live);
          },
          (error) => {
            signal.removeEventListener("abort", cancel);
            reject(error);
          },
        );
    });
  }

  function get() {
    const reopening = !active && connectedBefore;
    listen();
    if (!available()) {
      suspend();
      return Promise.reject(new TypeError("Failed to fetch: the page is away"));
    }
    if (current) return current.promise;
    if (Date.now() - failedAt < retryDelay()) {
      return Promise.reject(new TypeError("Failed to fetch: the home computer is out of reach"));
    }
    clearRetry();
    const attempt = {
      reopening,
      controller: new AbortController(),
      live: null,
      healthTimer: null,
      lastWakeProbe: -Infinity,
      probing: false,
    };
    current = attempt;
    attempt.promise = opening(attempt)
      .then((live) => {
        if (current !== attempt || attempt.controller.signal.aborted) {
          retire(live);
          throw aborted();
        }
        if (live.closed) throw new TypeError("Failed to fetch: the channel closed");
        attempt.live = live;
        const closed = () => lost(attempt);
        live.channel.addEventListener("close", closed);
        attempt.channelClosed = () => live.channel.removeEventListener("close", closed);
        failedAt = -Infinity;
        failuresInARow = 0;
        connectedBefore = true;
        onState("connected");
        checkLater(attempt);
        return live;
      })
      .catch((error) => {
        // A replaced attempt must not overwrite the new connection's state or its retry clock.
        if (current === attempt) {
          current = null;
          discard(attempt);
          failedAt = Date.now();
          failuresInARow++;
          onState(error.reason || "unreachable");
          retry();
        }
        throw error;
      });
    onState("connecting");
    return attempt.promise;
  }

  function retryNow() {
    // The user asked to retry. Share any channel in progress, including its pending requests.
    if (!current && available()) {
      failedAt = -Infinity;
      clearRetry();
    }
    return get();
  }

  function close() {
    active = false;
    suspend();
    page?.removeEventListener?.("visibilitychange", visibilityChanged);
    browser?.removeEventListener?.("pageshow", pageshow);
    browser?.removeEventListener?.("online", wake);
    browser?.removeEventListener?.("pagehide", suspend);
  }

  return { get, retryNow, close, connected: () => current?.live };
}
