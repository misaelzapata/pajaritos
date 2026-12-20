// A live track can stay muted or stop producing pictures without ever ending.
// Only a new frame clears an interruption. A hidden page never tries to take the camera.
const STALL_MS = 6000;
const RETRY_MS = 2000;

export function cameraRecovery() {
  let issue = "",
    track = null,
    frame = null,
    changedAt = 0,
    retryAt = 0;
  function interrupt(reason, now) {
    if (issue !== reason) {
      issue = reason;
      retryAt = now + (reason === "ended" ? 0 : RETRY_MS);
    }
  }
  function sample({ now, hidden, source, muted, playing, position, stalled }) {
    const replaced = source !== track;
    const advanced = !replaced && playing && position !== frame;
    if (replaced || advanced || hidden) changedAt = now;
    track = source;
    frame = position;
    if (hidden) interrupt("hidden", now);
    else if (issue === "hidden") {
      changedAt = now;
      interrupt("stalled", now);
    }
    if (!hidden) {
      if (source?.readyState !== "live") {
        if (issue !== "busy") interrupt("ended", now);
      } else if (muted) interrupt("muted", now);
      else if (stalled) interrupt("stalled", now);
      else if (advanced) issue = "";
      else if (now - changedAt >= STALL_MS && !issue) interrupt("stalled", now);
    }
    return { issue, reopen: !!issue && !hidden && now >= retryAt };
  }
  return {
    sample,
    busy(now) {
      issue = "busy";
      retryAt = now + RETRY_MS;
    },
    opened(now) {
      // Give a replacement stream time to present its first frames.
      retryAt = now + STALL_MS;
    },
  };
}
