// Preserve the watching capture when a browser shares camera hardware between two streams.
import { $ } from "../core/dom.js";
import { cameraStream, cameraTrack, cameraVideo, openCamera, storedCameraId } from "../camera/camera.js";
import { noteZoneOrientation, restoreZones, setZone, zone, zoneOrientation, zones } from "../camera/zone.js";
import { recording, setWatching, watching } from "../state/activity.js";
import { finishVisit, releasePrerolls } from "../recording/recorder.js";
import { resetMotionBackground } from "../motion/motion.js";

const CAPTURE_SETTINGS = [
  "width",
  "height",
  "frameRate",
  "aspectRatio",
  "resizeMode",
  "facingMode",
  "zoom",
  "focusMode",
  "focusDistance",
  "exposureMode",
  "exposureCompensation",
  "exposureTime",
  "whiteBalanceMode",
  "colorTemperature",
  "torch",
];
let preservation = 0;

function captureState(track) {
  try {
    return { settings: track.getSettings?.() || {}, constraints: track.getConstraints?.() || {} };
  } catch (error) {
    return { settings: {}, constraints: {} };
  }
}

function differentSettings(track, saved) {
  const current = track.getSettings?.() || {};
  return CAPTURE_SETTINGS.filter((name) => {
    const before = saved.settings[name];
    const after = current[name];
    if (before === undefined) return false;
    return typeof before === "number" && typeof after === "number"
      ? Math.abs(before - after) > Math.max(0.001, Math.abs(before) * 0.001)
      : before !== after;
  });
}

async function restoreCapture(track, saved) {
  if (!differentSettings(track, saved).length && !track.muted) return;
  await track.applyConstraints(saved.constraints);
  const changed = differentSettings(track, saved);
  if (changed.length) {
    // Image controls may only work in an advanced dictionary. Verify them because optional controls can be ignored.
    const controls = changed.map((name) => ({ [name]: saved.settings[name] }));
    await track.applyConstraints({
      ...saved.constraints,
      advanced: [...(saved.constraints.advanced || []), ...controls],
    });
    const remaining = differentSettings(track, saved);
    if (remaining.length) {
      const exact = Object.fromEntries(remaining.map((name) => [name, { exact: saved.settings[name] }]));
      await track.applyConstraints({ ...saved.constraints, ...exact });
    }
    // Drop the temporary locks so the bird camera retains its earlier constraints as well as its measured settings.
    await track.applyConstraints(saved.constraints);
  }
  if (differentSettings(track, saved).length) throw new Error("Watching camera settings could not be restored");
}

export function preserveWatchCamera() {
  const generation = ++preservation;
  const original = cameraStream;
  const track = cameraTrack();
  const wasWatching = watching;
  const selectedCamera = storedCameraId;
  const saved = track ? captureState(track) : null;
  const feeder = { zone, zones, orientation: zoneOrientation };
  const transform = cameraVideo.style.transform;
  // Keep the existing timer, UI, camera selection and feeder area. No detection or recovery competes with scanning.
  setWatching(false);
  if (recording) finishVisit();
  if (wasWatching) releasePrerolls();
  let restoring = null;
  let again = false;
  let restoredStream = original;
  const whenVisible = () => {
    if (document.hidden) return;
    document.removeEventListener("visibilitychange", whenVisible);
    restore().catch((error) => console.warn("camera restore:", error));
  };
  const restore = () => {
    if (generation !== preservation) return Promise.resolve();
    again = true;
    if (restoring) return restoring;
    restoring = (async () => {
      do {
        again = false;
        try {
          // Another user operation may deliberately replace the camera while permission is pending.
          if (storedCameraId !== selectedCamera || !track) return;
          if (cameraStream !== restoredStream) {
            if (cameraTrack()?.getSettings?.().deviceId !== saved.settings.deviceId) return;
            restoredStream = cameraStream;
          }
          if (document.hidden) {
            document.addEventListener("visibilitychange", whenVisible);
            return;
          }
          let current = cameraTrack();
          if (!current) {
            // iOS can end the first physical camera when the scanner opens another one.
            await openCamera();
            restoredStream = cameraStream;
            current = cameraTrack();
          }
          if (generation !== preservation) return;
          if (current) await restoreCapture(current, saved);
          if (cameraVideo.srcObject && cameraVideo.paused) await cameraVideo.play();
          restoreZones(feeder.zones);
          setZone(feeder.zone);
          noteZoneOrientation(feeder.orientation);
          cameraVideo.style.transform = transform;
        } finally {
          if (generation === preservation && wasWatching && $("watch-toggle").classList.contains("is-on")) {
            resetMotionBackground();
            setWatching(true);
          }
        }
      } while (again && generation === preservation);
    })().finally(() => {
      restoring = null;
    });
    return restoring;
  };
  return restore;
}
