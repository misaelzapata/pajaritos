// Picture preparation for Multivista.
import { spanishText } from "../i18n/i18n.js";
import { IS_MULTIVISTA } from "../core/env.js";
import { PAGE_VERSION } from "../core/version.js";
import { noteStep } from "../core/steps.js";
import { deviceName, multivistaFetch, pairingToken } from "../protocol/multivista.js";
import { cameraVideo } from "../camera/camera.js";
import { cameraOrientation, frameHeight, frameWidth } from "../camera/frame.js";
import { zoneInPixels } from "../camera/zone.js";
import { frameOf } from "../camera/look-frames.js";
import { lookMs } from "../finder/finder.js";
import { blockersUntil, guardEndsAt, guardOffUntil } from "../privacy/people-guard.js";
import { fixedObjects } from "../privacy/fixed-objects.js";
import { trackDelivery } from "./report.js";
import { drawShotMarks } from "./shot-marks.js";
import { speciesModelParameter } from "../species/species-model.js";
import { workerVersionParameter } from "../shell/update.js";
export let lastShotAt = 0;
// The detector already applies the pet preference before setting the guard. The
// list of boxes can be shorter-lived than its deadline. Keep the extra second.
function pictureBlocked() {
  const now = Date.now();
  return blockersUntil > 0 && now < blockersUntil + 1000 && !(now < guardOffUntil);
}
function releasePicture(canvas) {
  canvas.width = canvas.height = 0;
}
// A new sighting invalidates both pictures even if the guard clears while the phone
// is asleep. A new pairing must never receive a previous computer's pending pictures.
function encodePicture(canvas, quality, send) {
  const guard = guardEndsAt,
    override = guardOffUntil,
    token = pairingToken();
  const temporary = Date.now() < override;
  const allowed = () =>
    IS_MULTIVISTA &&
    (!temporary || Date.now() < override) &&
    guardEndsAt === guard &&
    guardOffUntil === override &&
    !pictureBlocked() &&
    pairingToken() === token;
  setTimeout(
    () => {
      if (!allowed()) return releasePicture(canvas);
      try {
        canvas.toBlob(
          (blob) => {
            try {
              if (blob?.size && allowed()) send(blob);
            } catch (error) {
              // Diagnostic pictures are optional.
            } finally {
              releasePicture(canvas);
            }
          },
          "image/jpeg",
          quality,
        );
      } catch (error) {
        releasePicture(canvas);
      }
    },
    lookMs > 90 ? 1500 : 0,
  );
}
// What the camera saw at the look of box birdBox, with its marks (shot-marks.js), at most every 3 s.
export function sendShot(shotTag, marks, birdBox) {
  if (!IS_MULTIVISTA || Date.now() - lastShotAt < 3000 || !cameraVideo.videoWidth || pictureBlocked()) return;
  lastShotAt = Date.now();
  const startedAt = performance.now();
  const widthPx = Math.min(960, frameWidth()),
    heightPx = Math.round((widthPx * frameHeight()) / frameWidth()),
    scale = widthPx / frameWidth(),
    canvas = document.createElement("canvas");
  canvas.width = widthPx;
  canvas.height = heightPx;
  const context = canvas.getContext("2d");
  if (!context) return releasePicture(canvas);
  context.drawImage(frameOf(birdBox), 0, 0, widthPx, heightPx);
  context.lineWidth = 3;
  context.font = "bold 16px sans-serif";
  const zoneBox = zoneInPixels();
  if (zoneBox) {
    context.setLineDash([10, 7]);
    context.strokeStyle = context.fillStyle = "#ffbe2e";
    context.strokeRect(zoneBox.x * scale, zoneBox.y * scale, zoneBox.w * scale, zoneBox.h * scale);
    context.setLineDash([]);
    context.fillText(
      spanishText("multivista.feedingSpot"),
      zoneBox.x * scale + 4,
      zoneBox.y * scale + zoneBox.h * scale - 6,
    );
  }
  drawShotMarks(context, marks, scale, widthPx, heightPx);
  for (const fixedObject of fixedObjects) {
    context.setLineDash([4, 6]);
    context.strokeStyle = context.fillStyle = "#a7b5a9";
    context.strokeRect(fixedObject.x * scale, fixedObject.y * scale, fixedObject.w * scale, fixedObject.h * scale);
    context.setLineDash([]);
    context.fillText(spanishText("multivista.ignoredSpot"), fixedObject.x * scale + 4, fixedObject.y * scale + 18);
  }
  noteStep("diagnostic picture", startedAt);
  encodePicture(canvas, 0.85, (blob) => {
    trackDelivery(
      multivistaFetch(
        "_shot?version=" +
          PAGE_VERSION +
          workerVersionParameter() +
          speciesModelParameter() +
          "&deviceName=" +
          encodeURIComponent(deviceName) +
          "&label=" +
          encodeURIComponent(shotTag),
        { method: "POST", body: blob },
      ),
    );
  });
}
// Send clean diagnostic frames for finder training every 30 seconds, or every three seconds with a bird box.
// Use frameOf to align the picture with its detection; if that frame was reused, late=1 marks possible misalignment.
export let lastFrameSentAt = 0;
export function sendFrame(birdBox, frameTag) {
  if (
    !IS_MULTIVISTA ||
    !cameraVideo.videoWidth ||
    Date.now() - lastFrameSentAt < (birdBox ? 3000 : 30000) ||
    pictureBlocked()
  )
    return;
  lastFrameSentAt = Date.now();
  const startedAt = performance.now();
  const widthPx = Math.min(1280, frameWidth()),
    heightPx = Math.round((widthPx * frameHeight()) / frameWidth()),
    canvas = document.createElement("canvas");
  canvas.width = widthPx;
  canvas.height = heightPx;
  const isMatchingFrame = !!(birdBox && birdBox.frame && birdBox.frame.c.n === birdBox.frame.n);
  const context = canvas.getContext("2d");
  if (!context) return releasePicture(canvas);
  context.drawImage(frameOf(birdBox), 0, 0, widthPx, heightPx);
  noteStep("diagnostic frame", startedAt);
  const parameters = new URLSearchParams({
    deviceName: deviceName,
    kind: frameTag || "",
    orientation: cameraOrientation(),
  });
  if (birdBox) {
    parameters.set(
      "box",
      JSON.stringify({
        x: birdBox.x / frameWidth(),
        y: birdBox.y / frameHeight(),
        w: birdBox.w / frameWidth(),
        h: birdBox.h / frameHeight(),
      }),
    );
    parameters.set("score", birdBox.score.toFixed(3));
    parameters.set("late", isMatchingFrame ? 0 : 1);
  }
  encodePicture(canvas, 0.88, (blob) => {
    multivistaFetch("_frame?" + parameters, { method: "POST", body: blob }).catch(() => {});
  });
}
