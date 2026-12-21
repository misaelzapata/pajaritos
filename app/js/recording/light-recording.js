// Lighter recording on iPhone and iPad.
// On iOS the finder, the species model and the video encoder share one GPU, and running all three through a visit
// heats the device until its camera stalls. While a visit records, the finder only has to tell whether the bird is
// still there, so iOS looks once every two seconds and leaves naming to the visit's saved photos, which the photo
// re-check names after the visit. Android keeps its pace and its live species looks.
import { IS_IOS } from "../core/device.js";

export const LIGHT_LOOK_INTERVAL_MS = 2000;

export function isLightRecording(recording, isIos = IS_IOS) {
  return !!recording && !!isIos;
}

// A slower pace chosen elsewhere (the freeze throttle, a slow finder) is kept.
export function lightLookInterval(intervalMs, lightRecording) {
  return lightRecording ? Math.max(intervalMs, LIGHT_LOOK_INTERVAL_MS) : intervalMs;
}

// A visit ends at the first look that starts after its post-roll and finds no bird. At a two-second pace that look
// could start up to two seconds after the post-roll, so once a look has missed the bird the next one is due as the
// post-roll runs out. A look that still saw the bird, or a sign of it, keeps the full interval.
export function isEndLookDue(lightRecording, nowAt, lastLookAt, lastSignAt, postrollMs) {
  const endsAt = lastSignAt + postrollMs;
  return lightRecording && lastSignAt < lastLookAt && lastLookAt <= endsAt && nowAt > endsAt;
}

export function looksForSpeciesWhileRecording(isIos = IS_IOS) {
  return !isIos;
}
