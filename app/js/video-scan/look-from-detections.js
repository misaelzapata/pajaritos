// Video look evidence from finder detections and shared privacy thresholds.
import { GUARDED_CLASSES } from "../privacy/guarded-classes.js";

export function lookFromDetections(timeSeconds, detections, { skipPets = true } = {}) {
  const birds = detections
    .filter((detection) => detection.class === "bird")
    .sort((left, right) => right.score - left.score);
  let person = false,
    pet = false;
  for (const detection of detections) {
    const guarded = GUARDED_CLASSES[detection.class];
    if (!guarded || detection.score < guarded[1]) continue;
    if (detection.class === "person") person = true;
    else if (skipPets) pet = true;
  }
  return { timeSeconds, birdScore: birds[0]?.score || 0, person, pet, birds };
}
