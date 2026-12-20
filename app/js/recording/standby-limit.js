// How many standby recorders may run side by side while watching.
// Two overlapping encoders keep the seconds before a bird on most phones, and iPhones need them: Safari takes about a
// second to start one. Each encoder holds camera frames, so a large picture (sharper photos, 4K) or a slow finder gets
// one, with a longer lifetime, on iPhones too: two 4K encoders there freeze the camera and every video. In the last
// seconds of a visit only one prepares the next visit's start.
export function standbyRecorderLimit({ nearVisitEnd, largePicture, slowFinder, isIos }) {
  if (nearVisitEnd || largePicture) return 1;
  if (isIos) return 2;
  return slowFinder ? 1 : 2;
}
