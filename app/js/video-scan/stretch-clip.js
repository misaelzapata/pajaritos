// Silent canvas recording of one kept stretch of a chosen video.
import { recordingMimeType } from "../core/device.js";
import { videoBitsPerSecond } from "../recording/bitrate.js";

function waitForVideo(video, event, ready, signal, action) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      for (const name of [event, "loadeddata", "canplay"]) video.removeEventListener(name, changed);
      video.removeEventListener("error", failed);
      signal?.removeEventListener("abort", aborted);
    };
    const finish = (error) => {
      cleanup();
      if (error) reject(error);
      else resolve();
    };
    const changed = () => {
      if (ready()) finish();
    };
    const failed = () => finish(new Error("Video clip could not be decoded"));
    const aborted = () => finish(signal.reason);
    const timer = setTimeout(failed, 15000);
    for (const name of [event, "loadeddata", "canplay"]) video.addEventListener(name, changed);
    video.addEventListener("error", failed);
    signal?.addEventListener("abort", aborted, { once: true });
    if (signal?.aborted) return aborted();
    try {
      action?.();
      changed();
    } catch (error) {
      finish(error);
    }
  });
}

export async function clipOfStretch(file, startSeconds, endSeconds, { signal } = {}) {
  signal?.throwIfAborted();
  if (!Number.isFinite(startSeconds) || !Number.isFinite(endSeconds) || startSeconds < 0 || endSeconds <= startSeconds)
    throw new RangeError("Invalid video stretch");
  const video = document.createElement("video"),
    canvas = document.createElement("canvas");
  const url = URL.createObjectURL(file),
    chunks = [];
  let stream, recorder, stopped, recorderError, cancelPlayback;
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.setAttribute("aria-hidden", "true");
  // Painted elements keep decoding available in mobile WebKit; muting prevents any sound playing aloud.
  // Only the canvas track is captured, so this slice keeps no sound.
  video.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none";
  try {
    document.body.append(video);
    await waitForVideo(
      video,
      "loadedmetadata",
      () => video.readyState >= 1,
      signal,
      () => {
        video.src = url;
        video.load();
      },
    );
    if (startSeconds >= video.duration || endSeconds > video.duration + 0.05)
      throw new RangeError("Video stretch exceeds duration");
    await waitForVideo(
      video,
      "seeked",
      () => !video.seeking && video.readyState >= 2,
      signal,
      () => {
        video.currentTime = startSeconds;
      },
    );
    const scale = Math.min(1, 1920 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.floor(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.floor(video.videoHeight * scale));
    const context = canvas.getContext("2d");
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    stream = canvas.captureStream(30);
    const mimeType = recordingMimeType();
    recorder = new MediaRecorder(stream, {
      ...(mimeType ? { mimeType } : {}),
      videoBitsPerSecond: videoBitsPerSecond(canvas.width, canvas.height, 30),
    });
    recorder.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    stopped = new Promise((resolve) => {
      recorder.onstop = resolve;
    });
    await new Promise((resolve, reject) => {
      let callback,
        settled = false;
      const hasFrameCallback = !!video.requestVideoFrameCallback;
      const cleanup = () => {
        if (callback !== undefined) {
          if (hasFrameCallback) video.cancelVideoFrameCallback(callback);
          else cancelAnimationFrame(callback);
        }
        document.removeEventListener("visibilitychange", visibilityChanged);
        video.removeEventListener("ended", ended);
        video.removeEventListener("error", failed);
        signal?.removeEventListener("abort", aborted);
      };
      const finish = (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        video.pause();
        if (error) reject(error);
        else resolve();
      };
      const ended = () => finish();
      const failed = () => finish(new Error("Video clip playback failed"));
      const aborted = () => finish(signal.reason);
      const play = () => {
        video.play().catch((error) => {
          if (!settled && !document.hidden) finish(error);
        });
      };
      const visibilityChanged = () => {
        if (document.hidden) {
          video.pause();
          if (recorder.state === "recording") recorder.pause();
        } else {
          if (recorder.state === "inactive") recorder.start();
          else if (recorder.state === "paused") recorder.resume();
          play();
        }
      };
      const frame = () => {
        if (settled) return;
        if (video.currentTime >= endSeconds || video.ended) return finish();
        try {
          if (!document.hidden) context.drawImage(video, 0, 0, canvas.width, canvas.height);
          callback = hasFrameCallback ? video.requestVideoFrameCallback(frame) : requestAnimationFrame(frame);
        } catch (error) {
          finish(error);
        }
      };
      cancelPlayback = cleanup;
      recorder.onerror = (event) => {
        recorderError = event.error || new Error("Video clip recording failed");
        finish(recorderError);
      };
      document.addEventListener("visibilitychange", visibilityChanged);
      video.addEventListener("ended", ended);
      video.addEventListener("error", failed);
      signal?.addEventListener("abort", aborted, { once: true });
      if (signal?.aborted) return aborted();
      visibilityChanged();
      frame();
    });
    recorder.stop();
    await stopped;
    signal?.throwIfAborted();
    if (recorderError) throw recorderError;
    const type = recorder.mimeType || chunks[0]?.type || mimeType;
    const blob = new Blob(chunks, { type });
    if (!blob.size) throw new Error("Video clip is empty");
    return { blob, mimeType: type };
  } finally {
    cancelPlayback?.();
    video.pause();
    if (recorder && recorder.state !== "inactive") {
      recorder.stop();
      await stopped;
    }
    for (const track of stream?.getTracks() || []) track.stop();
    video.removeAttribute("src");
    video.load();
    video.remove();
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 0;
  }
}
