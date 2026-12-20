// When sharper photos (the 4K picture) give way to Full HD by themselves.
// A phone whose encoder can't keep up with 4K freezes every video; the look throttle can't help, since the picture
// itself is the load. Three frozen visits in a row with the 4K picture turn the setting off; a clean one starts the
// count again, and visits at Full HD don't count.
export const FROZEN_SHARP_VISITS_TO_LEAVE = 3;
export function countFrozenSharpVisits(previousCount, { sharpPicture, frozen }) {
  if (!sharpPicture || !frozen) return 0;
  return previousCount + 1;
}
