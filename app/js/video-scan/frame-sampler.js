// Chosen video frame sampling on the device.
import { birdSharpness } from "../photos/sharpness.js";

export const SAMPLES_PER_SECOND = 2.5;
export const WORK_SIZE_MAX_PX = 1280;

const OPEN_TIMEOUT_MS = 15000;
const SEEK_TIMEOUT_MS = 10000;
const PRESENT_TIMEOUT_MS = 80;

function mediaError(code) {
  return Object.assign(new Error(`Video ${code}`), { code });
}

function positive(value, name) {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`Invalid ${name}`);
  return value;
}

function waitForMedia(video, events, ready, signal, timeoutMs, code, action) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      for (const event of events) video.removeEventListener(event, changed);
      video.removeEventListener("error", failed);
      signal.removeEventListener("abort", aborted);
    };
    const finish = (error) => {
      cleanup();
      if (error !== undefined) reject(error);
      else resolve();
    };
    const changed = () => {
      if (ready()) finish();
    };
    const failed = () => finish(mediaError(code));
    const aborted = () => {
      cleanup();
      reject(signal.reason);
    };
    const timer = setTimeout(failed, Math.max(0, timeoutMs));
    for (const event of events) video.addEventListener(event, changed);
    video.addEventListener("error", failed);
    signal.addEventListener("abort", aborted, { once: true });
    if (signal.aborted) return aborted();
    try {
      action?.();
      if (video.error) failed();
      else changed();
    } catch {
      failed();
    }
  });
}

function seek(video, timeSeconds, signal, timeoutMs = SEEK_TIMEOUT_MS, code = "stalled") {
  // An already decoded first frame needs no seek event; some engines omit it at the same time.
  if (!video.seeking && video.currentTime === timeSeconds && video.readyState >= 2) {
    signal.throwIfAborted();
    return Promise.resolve();
  }
  return waitForMedia(
    video,
    ["seeked"],
    () => !video.seeking && video.readyState >= 2,
    signal,
    timeoutMs,
    code,
    () => {
      video.currentTime = timeSeconds;
    },
  );
}

function presented(video, signal) {
  signal.throwIfAborted();
  if (!video.requestVideoFrameCallback) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let callback;
    const cleanup = () => {
      clearTimeout(timer);
      if (callback !== undefined) video.cancelVideoFrameCallback(callback);
      signal.removeEventListener("abort", aborted);
      video.removeEventListener("error", failed);
    };
    const done = () => {
      cleanup();
      resolve();
    };
    const aborted = () => {
      cleanup();
      reject(signal.reason);
    };
    const failed = () => {
      cleanup();
      reject(mediaError("stalled"));
    };
    // Paused videos may not present an identical frame twice.
    const timer = setTimeout(done, PRESENT_TIMEOUT_MS);
    signal.addEventListener("abort", aborted, { once: true });
    video.addEventListener("error", failed);
    callback = video.requestVideoFrameCallback(done);
  });
}

// Blob URLs let the decoder read ranges without copying the whole file into memory.
export async function openVideo(file, { signal, timeoutMs = OPEN_TIMEOUT_MS } = {}) {
  signal?.throwIfAborted();
  positive(timeoutMs, "timeoutMs");
  const video = document.createElement("video");
  const url = URL.createObjectURL(file);
  const lifetime = new AbortController();
  let closed = false;
  let started = false;

  function close() {
    if (closed) return;
    closed = true;
    signal?.removeEventListener("abort", abortOpen);
    lifetime.abort();
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.remove();
    URL.revokeObjectURL(url);
  }

  function abortOpen() {
    lifetime.abort(signal.reason);
    close();
  }

  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.setAttribute("aria-hidden", "true");
  // Attached, painted video elements keep frame decoding available in mobile WebKit.
  video.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none";

  try {
    signal?.addEventListener("abort", abortOpen, { once: true });
    document.body.append(video);
    const deadline = performance.now() + timeoutMs;
    const remaining = () => deadline - performance.now();
    await waitForMedia(
      video,
      ["loadedmetadata"],
      () => video.readyState >= 1,
      lifetime.signal,
      remaining(),
      "unreadable",
      () => {
        video.src = url;
        video.load();
      },
    );
    if (video.duration === Infinity) {
      // MediaRecorder WebM files can omit the duration until a seek discovers their end.
      await waitForMedia(
        video,
        ["durationchange", "seeked"],
        () => Number.isFinite(video.duration) && !video.seeking,
        lifetime.signal,
        remaining(),
        "unreadable",
        () => {
          video.currentTime = 1e10;
        },
      );
      await seek(video, 0, lifetime.signal, remaining(), "unreadable");
    }
    // Mobile WebKit loads no frame data for a paused element until a seek asks for a position.
    await waitForMedia(
      video,
      ["loadeddata", "canplay", "seeked"],
      () => video.readyState >= 2 && !video.seeking,
      lifetime.signal,
      remaining(),
      "unreadable",
      () => {
        if (video.readyState < 2 && !video.seeking) video.currentTime = 0;
      },
    );
    const durationSeconds = video.duration;
    const widthPx = video.videoWidth;
    const heightPx = video.videoHeight;
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || !widthPx || !heightPx) {
      throw mediaError("unreadable");
    }

    async function* frames({
      samplesPerSecond = SAMPLES_PER_SECOND,
      startSeconds = 0,
      maxSidePx = WORK_SIZE_MAX_PX,
      signal: frameSignal,
    } = {}) {
      if (started) throw new Error("Video frames already requested");
      started = true;
      const abortFrames = () => {
        lifetime.abort(frameSignal.reason);
        close();
      };
      try {
        frameSignal?.addEventListener("abort", abortFrames, { once: true });
        if (frameSignal?.aborted) abortFrames();
        lifetime.signal.throwIfAborted();
        positive(samplesPerSecond, "samplesPerSecond");
        positive(maxSidePx, "maxSidePx");
        if (!Number.isFinite(startSeconds) || startSeconds < 0) throw new RangeError("Invalid startSeconds");
        const scale = Math.min(1, Math.min(maxSidePx, WORK_SIZE_MAX_PX) / Math.max(widthPx, heightPx));
        // Reusing the drawing surface bounds memory independently of the video's length.
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.floor(widthPx * scale));
        canvas.height = Math.max(1, Math.floor(heightPx * scale));
        const context = canvas.getContext("2d");
        const timeAt = (index) => startSeconds + index / samplesPerSecond;
        let count = Math.max(0, Math.ceil((durationSeconds - startSeconds) * samplesPerSecond));
        while (count > 0 && timeAt(count - 1) >= durationSeconds) count -= 1;
        for (let index = 0; index < count; index += 1) {
          lifetime.signal.throwIfAborted();
          const timeSeconds = timeAt(index);
          await seek(video, timeSeconds, lifetime.signal);
          await presented(video, lifetime.signal);
          lifetime.signal.throwIfAborted();
          if (video.error) throw mediaError("stalled");
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
          yield { index, count, timeSeconds, canvas, sharpnessOf: (box) => birdSharpness(video, box) };
        }
        lifetime.signal.throwIfAborted();
      } catch (error) {
        close();
        throw error;
      } finally {
        frameSignal?.removeEventListener("abort", abortFrames);
      }
    }

    async function frameAt(timeSeconds, { maxSidePx = Math.max(widthPx, heightPx), signal: frameSignal } = {}) {
      const abortFrame = () => {
        lifetime.abort(frameSignal.reason);
        close();
      };
      try {
        frameSignal?.addEventListener("abort", abortFrame, { once: true });
        if (frameSignal?.aborted) abortFrame();
        lifetime.signal.throwIfAborted();
        positive(maxSidePx, "maxSidePx");
        if (!Number.isFinite(timeSeconds) || timeSeconds < 0 || timeSeconds >= durationSeconds)
          throw new RangeError("Invalid timeSeconds");
        await seek(video, timeSeconds, lifetime.signal);
        await presented(video, lifetime.signal);
        lifetime.signal.throwIfAborted();
        if (video.error) throw mediaError("stalled");
        const scale = Math.min(1, maxSidePx / Math.max(widthPx, heightPx)),
          canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.floor(widthPx * scale));
        canvas.height = Math.max(1, Math.floor(heightPx * scale));
        canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
        return canvas;
      } catch (error) {
        close();
        throw error;
      } finally {
        frameSignal?.removeEventListener("abort", abortFrame);
      }
    }

    return { durationSeconds, widthPx, heightPx, frames, frameAt, close };
  } catch (error) {
    close();
    throw error;
  }
}
