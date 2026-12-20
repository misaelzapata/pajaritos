// The finder that looks at still photos in photo identification.
// The built-in finder misses most birds in a phone photo unless the bird fills a good part of it; a downloaded finder
// finds most of them. So a photo is looked at by the watching finder when that is a downloaded one, else by a
// downloaded finder already on the device: the second finder of the two-step confirmation when it is loaded, or one
// prepared here in a worker of its own (the tuned one first), let go after a while without photos. With no downloaded
// finder on the device, the built-in finder looks.
import { log } from "../core/log.js";
import { finderFile } from "../storage/finder-cache.js";
import { catalogLoadPromise, finderCatalog } from "./catalog.js";
import { currentConfirmationFinder, finder, noteConfirmationLook } from "./finder.js";
import { createOnnxFinder } from "./onnx-finder.js";

// The downloaded finders a photo may use, fastest first.
const PHOTO_FINDER_IDS = ["tuned", "lightweight", "medium", "precise"];
// The photo finder's worker is let go this long after its last photo.
const RELEASE_AFTER_MS = 120e3;

let ownFinder = null,
  ownFinderPromise = null,
  releaseTimer = 0;

function releaseOwnFinder() {
  clearTimeout(releaseTimer);
  const releasedFinder = ownFinder;
  ownFinder = null;
  try {
    if (releasedFinder) releasedFinder.release();
  } catch (error) {}
}

async function prepareOwnFinder() {
  await catalogLoadPromise;
  for (const id of PHOTO_FINDER_IDS) {
    const finderEntry = finderCatalog.find((catalogEntry) => catalogEntry.id === id),
      finderResponse = finderEntry && (await finderFile(finderEntry));
    if (!finderResponse) continue;
    try {
      return await createOnnxFinder(finderEntry, await finderResponse.arrayBuffer(), false);
    } catch (error) {
      log(`photo: finder ${finderEntry.name} did not load (${(error && error.message) || error})`);
    }
  }
  return null;
}

// Resolves to the finder for the next look at a photo. failedFinder: a finder whose look just failed; when it is the
// one prepared here it is let go, and another is prepared.
export async function photoFinder(failedFinder = null) {
  if (failedFinder && failedFinder === ownFinder) releaseOwnFinder();
  if (finder && finder.inputSize) return finder;
  const confirmationFinder = currentConfirmationFinder();
  if (confirmationFinder) {
    noteConfirmationLook();
    return confirmationFinder;
  }
  if (!ownFinder)
    ownFinder = await (ownFinderPromise ||= prepareOwnFinder().finally(() => {
      ownFinderPromise = null;
    }));
  clearTimeout(releaseTimer);
  if (!ownFinder) return finder;
  releaseTimer = setTimeout(releaseOwnFinder, RELEASE_AFTER_MS);
  return ownFinder;
}
