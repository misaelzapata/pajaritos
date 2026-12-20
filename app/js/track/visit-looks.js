// The looks a visit keeps for its route: the second of the video, the box, the score, sure or faint, the distance.
// The phone notes every look with a box while it records, as Multivista reads them from its log, so «Seguimiento» can
// draw the route over the visit's own video (screens/visit-track.js). Boxes are fractions of the camera picture.
import { formatDistance } from "../i18n/format.js";

const MOST_LOOKS = 1200;

const rounded = (value, places) => Math.round(value * 10 ** places) / 10 ** places;

// box: the finder's box in frame pixels (with its score); at: when the look's frame was taken (epoch ms).
export function noteVisitLook(visit, box, isSure, at, frameWidth, frameHeight) {
  const looks = visit.looks || (visit.looks = []);
  if (!box || !frameWidth || !frameHeight || looks.length >= MOST_LOOKS) return;
  looks.push({
    t: rounded(Math.max(0, (at - visit.started) / 1000), 1),
    box: {
      x: rounded(box.x / frameWidth, 4),
      y: rounded(box.y / frameHeight, 4),
      w: rounded(box.w / frameWidth, 4),
      h: rounded(box.h / frameHeight, 4),
    },
    score: rounded(box.score || 0, 3),
    kind: isSure ? "sure" : "faint",
  });
}

// The distance the phone guessed for the bird of its latest look, in metres.
export function noteLookDistance(visit, metres) {
  const looks = visit.looks,
    latest = looks && looks[looks.length - 1];
  if (latest && metres > 0 && !latest.dist) latest.dist = { m: rounded(metres, 2) };
}

// The looks of a visit as the drawing reads them: each distance with its words in the screen's language.
export function routeLooks(storedLooks, locale) {
  return (storedLooks || []).map((look) =>
    look.dist ? { ...look, dist: { m: look.dist.m, text: "~" + formatDistance(look.dist.m, locale) } } : look,
  );
}
