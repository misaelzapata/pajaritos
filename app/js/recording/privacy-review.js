// Pending privacy looks that must settle before a recording can be kept or sent.
import { photoCropAround } from "../photos/photo-crop.js";

const pendingLooks = new WeakMap();
// A warm encoder already holds the same frames. Include it in every look that starts during the
// overlap, including the closing look, even if that look returns after the handoff.
const overlappingClips = new WeakMap();
export function setOverlappingClip(clip, next) {
  if (next) overlappingClips.set(clip, next);
  else overlappingClips.delete(clip);
}

function discardUncheckedClip(clip) {
  clip.discard = true;
  clip.hasBlocker = true;
  clip.visitStream?.cancel();
}

export function beginPrivacyLook(clips, { required = true } = {}) {
  const targets = [...new Set(clips)].filter((clip) => clip && typeof clip === "object");
  for (const clip of targets) {
    const next = overlappingClips.get(clip);
    if (next && !targets.includes(next)) targets.push(next);
  }
  if (!required) {
    for (const clip of targets) {
      clip.visitStream?.cancel();
      noteGuardTrial(clip);
    }
    return { finish() {} };
  }
  // Bytes arriving during inference belong to a later look. A standby adopted during this look
  // must wait for the next full picture before sending anything.
  let snapshots,
    settled = false,
    resolveLook;
  const completed = new Promise((resolve) => {
    resolveLook = resolve;
  });
  for (const clip of targets) {
    let pending = pendingLooks.get(clip);
    if (!pending) pendingLooks.set(clip, (pending = new Set()));
    pending.add(completed);
    if (clip.visitStream) (snapshots ??= new Map()).set(clip, clip.bytes);
  }
  return {
    finish({ verified = false, blocked = false, fullFrame = false } = {}) {
      if (settled) return;
      settled = true;
      for (const clip of targets) {
        if (blocked || !verified) discardUncheckedClip(clip);
        const pending = pendingLooks.get(clip);
        pending.delete(completed);
        if (!pending.size) {
          pendingLooks.delete(clip);
          if (fullFrame && snapshots?.has(clip) && !clip.discard && !clip.hasBlocker)
            clip.visitStream?.reviewed(snapshots.get(clip));
        }
      }
      resolveLook();
    },
  };
}

export async function waitForPrivacyLooks(clip, { timeoutMs = 5000 } = {}) {
  if (!clip || typeof clip !== "object") return false;
  if (clip.discard || clip.hasBlocker) return false;
  if (!pendingLooks.get(clip)?.size) return true;
  let timeout;
  const expired = new Promise((resolve) => {
    timeout = setTimeout(
      () => {
        discardUncheckedClip(clip);
        resolve(false);
      },
      Math.max(0, Number.isFinite(timeoutMs) ? timeoutMs : 5000),
    );
  });
  try {
    while (pendingLooks.get(clip)?.size) {
      const completed = Promise.all([...pendingLooks.get(clip)]).then(() => true);
      if (!(await Promise.race([completed, expired]))) return false;
      if (clip.discard || clip.hasBlocker) return false;
    }
    return !clip.discard && !clip.hasBlocker;
  } finally {
    clearTimeout(timeout);
  }
}

// A temporary guard exception does not approve the recording's cover, even after the exception expires.
// Only the recording in progress can receive the separate, checked still. Never persist it for retries.
const trials = new WeakMap();

function noteGuardTrial(clip) {
  if (!trials.has(clip)) trials.set(clip, { poster: null, started: false });
}

export function trialPoster(clip) {
  return trials.get(clip);
}

// Called after a clean look. Use only pixels inside its region and never fall back to the live camera.
// Encode at most once per recording, without blocking the next look or waiting at the end of the visit.
export function keepTrialPoster(clip, region, bird) {
  const trial = trials.get(clip);
  if (!trial || trial.started || clip.discard || clip.hasBlocker || clip.closed) return;
  const frame = bird.frame;
  if (!frame || frame.c.n !== frame.n) return;
  const source = frame.c.cv;
  const left = Math.max(0, Math.ceil(region.x)),
    top = Math.max(0, Math.ceil(region.y)),
    width = Math.min(source.width, Math.floor(region.x + region.w)) - left,
    height = Math.min(source.height, Math.floor(region.y + region.h)) - top;
  if (!(width > 0 && height > 0)) return;
  const crop = photoCropAround({ ...bird, x: bird.x - left, y: bird.y - top }, width, height);
  if (!(crop.w > 0 && crop.h > 0 && crop.w <= width && crop.h <= height)) return;
  trial.started = true;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 480;
    canvas.height = 360;
    canvas.getContext("2d").drawImage(source, left + crop.x, top + crop.y, crop.w, crop.h, 0, 0, 480, 360);
    canvas.toBlob(
      (jpeg) => {
        if (!clip.discard && !clip.hasBlocker) trial.poster = jpeg;
      },
      "image/jpeg",
      0.8,
    );
  } catch {
    // The optional poster cannot interrupt detection or the regular whole-video upload.
  }
}
