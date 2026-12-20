// The birds found in a photo as they are shown: which ones, the name on each square, and which one a tap means.

// At most this many birds are named in one photo: each takes one look of the species model.
export const MOST_BIRDS = 6;
// From this confidence a square says the name plainly; below it, the name is asked.
const PLAIN_NAME_CONFIDENCE = 0.4;

// The birds to show, the biggest first: the one a person means most often, and the first one shown.
export function birdsToShow(boxes) {
  return [...boxes].sort((first, second) => second.w * second.h - first.w * first.h).slice(0, MOST_BIRDS);
}

// What a bird's square says: { speciesIndex, isSure } of its likeliest species, or null when it has none.
export function squareName(predictions) {
  if (!predictions || !predictions.length) return null;
  const [speciesIndex, confidence] = predictions[0];
  return { speciesIndex, isSure: confidence >= PLAIN_NAME_CONFIDENCE };
}

// Prefer a hit inside a bird to a near miss on a neighbour. Inside nested boxes the smaller one wins.
// For a finger just outside, compare distances to the nearest edge in photo pixels.
export function birdAt(birds, x, y, margin = 0) {
  let found = -1,
    bestDistance = Infinity,
    smallestArea = Infinity;
  birds.forEach((bird, index) => {
    if (!(bird.w > 0 && bird.h > 0)) return;
    const distanceX = Math.max(bird.x - x, x - bird.x - bird.w, 0),
      distanceY = Math.max(bird.y - y, y - bird.y - bird.h, 0);
    if (distanceX > margin || distanceY > margin) return;
    const distance = distanceX * distanceX + distanceY * distanceY,
      area = bird.w * bird.h;
    if (distance < bestDistance || (distance === bestDistance && area < smallestArea)) {
      found = index;
      bestDistance = distance;
      smallestArea = area;
    }
  });
  return found;
}
