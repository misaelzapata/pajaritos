// Budget the watch finder's actual round trips, including retries and whole-picture checks.
// Only the next ordinary look waits. A look in progress always finishes its privacy work.
export function createFinderDuty(percent = 50, clock = () => performance.now()) {
  const maximum = percent >= 20 && percent <= 50 ? percent / 100 : 0.5;
  let windowStart = clock();
  let readyAt = windowStart;
  let busyMs = 0;
  let activeSince = null;
  let completed = 0;
  let totalMs = 0;
  let limit = maximum;

  // A low battery stretches only the search for the next visit. It must not
  // turn the last few seconds of a bird already in view into a new clip.
  function update(battery, recording = false) {
    limit = !recording && battery?.charging === false && battery.level <= 0.2 ? Math.min(maximum, 1 / 3) : maximum;
  }

  // The watch lock serializes these calls. Charge every pass to the same budget, even if several
  // passes run before the next tick. Bound recovery after an isolated timeout to avoid a blind interval.
  // A crop compared on the page starts at pixel readback. On a miss include that same read in the round trip.
  function start(startAt = clock(), threads = 1) {
    // Count the actual worker at dispatch. An ONNX worker can fall back to
    // one thread. COCO and finders without a declared count keep one share.
    const parallelism = threads === 2 ? 2 : 1;
    activeSince = startAt;
    return (succeeded = true) => {
      const endAt = clock();
      const duration = endAt - startAt;
      busyMs += endAt - activeSince;
      activeSince = null;
      totalMs += duration;
      completed++;
      // Always leave a full rest after a successful call. Bound accumulated debt from urgent checks,
      // so a long recording cannot postpone the first ordinary look for minutes after it ends.
      const cycleMs = (duration * parallelism) / limit;
      const restMs = succeeded ? Math.max(3000, cycleMs - duration) : 3000;
      readyAt = Math.min(endAt + restMs, Math.max(readyAt, startAt) + cycleMs);
    };
  }

  // Split an in-flight look at the reporting boundary. Its latency belongs to the minute it finishes.
  function report() {
    const now = clock();
    const elapsed = now - windowStart;
    if (elapsed < 60000) return null;
    if (activeSince !== null) {
      busyMs += now - activeSince;
      activeSince = now;
    }
    const sample = {
      busy: Math.round((100 * busyMs) / elapsed),
      target: Math.round(100 * limit),
      perMinute: Math.round((60000 * completed) / elapsed),
      meanMs: completed ? Math.round(totalMs / completed) : 0,
    };
    windowStart = now;
    busyMs = completed = totalMs = 0;
    return sample;
  }

  return { update, start, ready: () => clock() >= readyAt, report };
}

// The once-a-minute line for the paired computer's log. The threads, the battery and the camera's rate
// are what a budget or a low-battery change must be read against.
export function dutyLine(usage, { threads, battery, frameRate }) {
  const power = battery
    ? `${Math.round(battery.level * 100)}% ${battery.charging === false ? "not charging" : "charging"}`
    : "unknown";
  return (
    `watch finder duty: ${usage.busy}% busy, target ${usage.target}%, ${usage.perMinute} looks/min, ` +
    `${usage.meanMs} ms/look, ${threads === 2 ? 2 : 1} thread${threads === 2 ? "s" : ""}, battery ${power}, ` +
    `camera ${frameRate || "?"} fps`
  );
}

let finderDuty;
export function currentFinderDuty() {
  return (finderDuty ??= createFinderDuty());
}

export function resetFinderDuty(percent) {
  finderDuty = createFinderDuty(percent);
}

// A confirmed bird needs less frequent tracking. A miss restores the ordinary recovery interval.
export function trackingInterval(interval, lookMs, confirmed) {
  return confirmed ? Math.max(interval, Math.min(3000, Math.max(1000, 3 * lookMs))) : interval;
}
