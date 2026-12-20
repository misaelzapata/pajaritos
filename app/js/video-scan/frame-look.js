// Finder boxes and guarded sightings from one sampled video frame.
import { finder, lookWithTimeout } from "../finder/finder.js";
import { GUARDED_CLASSES, isGuardedSighting } from "../privacy/guarded-sighting.js";
import { scanStep } from "./scan-step.js";

export function createFrameLook(sureBirdScore, petGuardOn, onFinderError) {
  let reducedCanvas;
  // The finder filters all classes together. The bird slider only applies to bird evidence.
  const minimumBirdScore = Math.max(0.15, sureBirdScore - 0.15);
  const minimumScore = Math.min(minimumBirdScore, ...Object.values(GUARDED_CLASSES).map(([, score]) => score));
  return async ({ canvas, timeSeconds }, signal) => {
    const scale = finder?.inputSize ? 1 : Math.min(1, 640 / Math.max(canvas.width, canvas.height));
    // The sampler keeps the source unchanged until this look completes. ONNX resizes it internally.
    let input = canvas;
    if (scale < 1) {
      input = reducedCanvas ??= document.createElement("canvas");
      const width = Math.max(1, Math.round(canvas.width * scale));
      const height = Math.max(1, Math.round(canvas.height * scale));
      if (input.width !== width) input.width = width;
      if (input.height !== height) input.height = height;
      input.getContext("2d").drawImage(canvas, 0, 0, width, height);
    }
    let detections;
    try {
      detections = await scanStep(() => lookWithTimeout(input, 20, minimumScore), signal);
    } catch (error) {
      signal?.throwIfAborted();
      onFinderError(error);
      detections = [];
    }
    const boxes = detections.map((detection) => ({
      className: detection.class,
      score: detection.score,
      x: detection.bbox[0] / scale,
      y: detection.bbox[1] / scale,
      w: detection.bbox[2] / scale,
      h: detection.bbox[3] / scale,
    }));
    const birds = boxes.filter((box) => box.className === "bird" && box.score >= minimumBirdScore),
      guarded = boxes.filter((box) => isGuardedSighting(box, birds, Math.min(canvas.width, canvas.height), petGuardOn)),
      best = birds.reduce((best, box) => (!best || box.score > best.score ? box : best), null);
    return {
      timeSeconds,
      birdScore: best?.score || 0,
      person: guarded.some((box) => box.className === "person"),
      pet: guarded.some((box) => box.className !== "person"),
      birdBox: best
        ? { x: best.x / canvas.width, y: best.y / canvas.height, w: best.w / canvas.width, h: best.h / canvas.height }
        : null,
      birdCount: birds.filter((box) => box.score >= sureBirdScore).length,
    };
  };
}
