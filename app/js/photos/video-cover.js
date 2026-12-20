// The sharpest eligible bird among a visit's sampled video frames.
// The idle re-check (photo-recheck.js) gives every video frame it looks at, and the birds it saw there, to consider().
// A box at the place of the doubtful cover is that same still thing again, never the new cover.
import { overlap } from "../core/geometry.js";
import { compareCoverQuality } from "./cover-choice.js";

// A box overlapping the doubtful cover's place more than this is at that place.
const SAME_PLACE_OVERLAP = 0.3;

// suspectPlace: the doubtful cover's place, as fractions of the frame, or null; sureScore: the finder score a bird
// needs. sharpnessOf and photoAround take the same frame-space box. Only a new leader needs a full photo crop.
export function videoCoverSearch(suspectPlace, sureScore) {
  let best = null;
  return {
    consider(boxes, frame) {
      const suspectBox = suspectPlace && {
        x: suspectPlace.x * frame.width,
        y: suspectPlace.y * frame.height,
        w: suspectPlace.w * frame.width,
        h: suspectPlace.h * frame.height,
      };
      for (const box of boxes) {
        if (box.score < sureScore || (suspectBox && overlap(box, suspectBox) > SAME_PLACE_OVERLAP)) continue;
        const candidate = { birdScore: box.score, sharpness: frame.sharpnessOf(box) };
        if (best && compareCoverQuality(candidate, best) >= 0) continue;
        best = {
          ...candidate,
          seconds: frame.seconds,
          birds: boxes.length,
          place: { x: box.x / frame.width, y: box.y / frame.height, w: box.w / frame.width, h: box.h / frame.height },
          ...frame.photoAround(box),
        };
      }
    },
    get best() {
      return best;
    },
  };
}
