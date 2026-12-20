// One cancellable scan session with a private capture, decoding on consecutive animation frames.
import { clockMs, startupTiming } from "../core/log.js";
import { showStatus } from "../ui/status.js";
import { openQrCamera, stopQrCamera } from "./qr-scan-camera.js";
import { createQrReader } from "./qr-scan-reader.js";
import { openQrScanner } from "./qr-scan-view.js";
import { createQrFeedback } from "./qr-scan-feedback.js";
import { preserveWatchCamera } from "./qr-scan-watch-camera.js";

const GIVE_UP_AFTER_MS = 120000;
let active = false;

export async function scanCameraCode(accept, report = showStatus) {
  if (active) {
    report("scan.restoringCamera");
    return null;
  }
  active = true;
  let stream = null;
  let reader = null;
  let codeReadAt;
  const feedback = createQrFeedback();
  const restoreWatchCamera = preserveWatchCamera();
  const controller = new AbortController();
  const { signal } = controller;
  const cancel = () => {
    controller.abort();
    stopQrCamera(stream);
  };
  const cancelled = new Promise((resolve) => signal.addEventListener("abort", () => resolve(null), { once: true }));
  const view = openQrScanner(cancel);
  const hidden = () => {
    if (document.hidden) cancel();
  };
  document.addEventListener("visibilitychange", hidden);
  window.addEventListener("pagehide", cancel);
  const timeout = setTimeout(() => {
    report("scan.noCodeFound");
    cancel();
  }, GIVE_UP_AFTER_MS);
  let frame = 0;
  const nextFrame = () =>
    new Promise((resolve) => {
      const aborted = () => {
        cancelAnimationFrame(frame);
        resolve();
      };
      signal.addEventListener("abort", aborted, { once: true });
      frame = requestAnimationFrame(() => {
        signal.removeEventListener("abort", aborted);
        resolve();
      });
    });
  try {
    stream = await Promise.race([openQrCamera(view.video, signal, restoreWatchCamera), cancelled]);
    if (!stream || signal.aborted) return null;
    stream.getVideoTracks().forEach((track) => track.addEventListener("ended", cancel, { once: true }));
    const preparedReader = createQrReader().then((created) => {
      if (signal.aborted) created.close();
      return created;
    });
    reader = await Promise.race([preparedReader, cancelled]);
    if (!reader || signal.aborted) return null;
    while (!signal.aborted) {
      await nextFrame();
      if (signal.aborted) break;
      const text = await Promise.race([reader.read(view.video, view.target), cancelled]);
      if (signal.aborted || text === null) continue;
      const readAt = clockMs();
      const result = accept(text);
      if (result) {
        await Promise.race([feedback.found(), cancelled]);
        if (!signal.aborted) codeReadAt = readAt;
        return signal.aborted ? null : result;
      }
      view.invalid();
    }
    return null;
  } finally {
    controller.abort();
    clearTimeout(timeout);
    cancelAnimationFrame(frame);
    document.removeEventListener("visibilitychange", hidden);
    window.removeEventListener("pagehide", cancel);
    stream?.getVideoTracks().forEach((track) => track.removeEventListener("ended", cancel));
    stopQrCamera(stream);
    reader?.close();
    feedback.close();
    // A camera request can stay pending on iOS. Restore taps and focus as soon as the scanner releases its stream.
    view.close();
    try {
      await restoreWatchCamera();
      // A hidden document defers restoration until it becomes visible again.
      if (codeReadAt !== undefined && !document.hidden)
        startupTiming(`scan: code read, camera restored in ${clockMs() - codeReadAt} ms`);
    } finally {
      active = false;
    }
  }
}
