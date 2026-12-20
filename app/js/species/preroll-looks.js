// Species looks of the last few seconds, kept for the visit that starts where they were taken.
import { overlap } from "../core/geometry.js";
// A visit's video starts with up to about 4 s from before the recording (the pre-roll recorder), and a recording that
// a person interrupted is thrown away while its bird stays: looks that recent, at the same place, show the same bird.
export const PREROLL_LOOKS_MS = 5000;
let recentLooks = [];
export function rememberLook(birdBox, speciesPredictions) {
  const nowAt = Date.now();
  recentLooks = recentLooks.filter((look) => nowAt - look.at <= PREROLL_LOOKS_MS);
  recentLooks.push({
    at: nowAt,
    box: { x: birdBox.x, y: birdBox.y, w: birdBox.w, h: birdBox.h },
    predictions: speciesPredictions,
  });
}
// A visit that ended keeps its own looks: the next one starts with none of them.
export function forgetLooks() {
  recentLooks = [];
}
// The looks a starting visit takes over: recent enough, and whose box overlaps the box the visit starts on.
export function takePrerollLooks(birdBox, nowAt = Date.now()) {
  const takenLooks = birdBox
    ? recentLooks.filter((look) => nowAt - look.at <= PREROLL_LOOKS_MS && overlap(look.box, birdBox) > 0)
    : [];
  recentLooks = [];
  return takenLooks;
}
