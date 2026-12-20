// When a visit's freeze measure (measureFreeze) counts as a frozen video.
// One gap of at least 150 ms at the bird's arrival, or two elsewhere: shorter holds are a frame or two and go unseen.
export function isFrozenVisit(freezeStats) {
  return (freezeStats.arrivalGapMs || 0) >= 150 || freezeStats.outsideArrival150Count >= 2;
}
