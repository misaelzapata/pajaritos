// A full-resolution cover photo from a kept video appearance.
import { photoCropAround, drawPhotoCrop } from "../photos/photo-crop.js";
import { thumbnailOf } from "../photos/visit-photos.js";
import { compareCoverQuality } from "../photos/cover-choice.js";
import { scanStep } from "./scan-step.js";

export function boxInPixels(box, width, height) {
  return { x: box.x * width, y: box.y * height, w: box.w * width, h: box.h * height };
}

export async function appearancePhoto(video, looks, sureBirdScore, signal) {
  const best = looks.reduce((best, look) => (compareCoverQuality(look, best, sureBirdScore) < 0 ? look : best)),
    birdBox = boxInPixels(best.birdBox, video.widthPx, video.heightPx),
    frame = await video.frameAt(best.timeSeconds, { signal }),
    crop = photoCropAround(birdBox, video.widthPx, video.heightPx),
    scale = Math.min(1, 1600 / crop.w),
    canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(crop.w * scale));
  canvas.height = Math.max(1, Math.round(crop.h * scale));
  drawPhotoCrop(canvas.getContext("2d"), frame, crop, video.widthPx, video.heightPx);
  const thumb = thumbnailOf(canvas);
  const photo = await scanStep(
    () =>
      new Promise((resolve, reject) => {
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error("Video appearance photo encoding failed"))),
          "image/jpeg",
          0.9,
        );
      }),
    signal,
  );
  return {
    photo,
    thumb,
    birdBox,
    photoTimeSeconds: best.timeSeconds,
    sharpness: best.sharpness,
  };
}
