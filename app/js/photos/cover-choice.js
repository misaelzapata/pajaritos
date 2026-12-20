// Visit cover ranking, shared by recorded photos and video frames.

export function placeOf(box) {
  return box ? { x: box.x, y: box.y, w: box.w, h: box.h } : null;
}

// A flat, measurable crop scores zero. Missing measurements go after it.
export function compareCoverQuality(first, second, minimumScore = 0) {
  const firstScore = first.birdScore ?? 0,
    secondScore = second.birdScore ?? 0,
    firstEligible = first.eligible ?? firstScore >= minimumScore,
    secondEligible = second.eligible ?? secondScore >= minimumScore;
  if (firstEligible !== secondEligible) return Number(secondEligible) - Number(firstEligible);
  if (!firstEligible) return secondScore - firstScore;
  return (second.sharpness ?? -1) - (first.sharpness ?? -1) || secondScore - firstScore;
}

export function orderCoverCandidates(candidates, minimumScore = 0) {
  return candidates
    .slice()
    .sort(
      (first, second) =>
        Number(!!first.suspect) - Number(!!second.suspect) || compareCoverQuality(first, second, minimumScore),
    );
}
