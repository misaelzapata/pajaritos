// One finder look at a region of the photo's work copy, looked at again once when the finder changes under it.
import { log } from "../core/log.js";
import { ensureModelsForPhoto, lookWithTimeout } from "../finder/finder.js";
import { photoFinder } from "../finder/photo-finder.js";
import { releaseCanvas } from "./photo-reader.js";

// The built-in finder gets a region shrunk to this side at most; a downloaded finder squeezes any region into its input.
const BUILT_IN_LOOK_PX = 640;

// The birds look.finder sees in region of photo (a canvas), in the photo's pixels, or null when isCurrent() turns
// false (a newer photo). A look that fails (the chosen finder took over, or a finder was prepared again meanwhile) is
// tried once more with the finder there is then; a second failure counts as no bird, and the photo's other regions
// are not looked at (look.failed).
export async function birdsInRegion(photo, region, look, isCurrent) {
  if (look.failed) return [];
  for (let attempt = 1; ; attempt++) {
    const regionCanvas = document.createElement("canvas");
    try {
      const scale = look.finder.inputSize ? 1 : Math.min(1, BUILT_IN_LOOK_PX / Math.max(region.w, region.h));
      regionCanvas.width = Math.max(1, Math.round(region.w * scale));
      regionCanvas.height = Math.max(1, Math.round(region.h * scale));
      regionCanvas
        .getContext("2d")
        .drawImage(photo, region.x, region.y, region.w, region.h, 0, 0, regionCanvas.width, regionCanvas.height);
      const detections = await lookWithTimeout(regionCanvas, 20, 0.3, look.finder);
      if (!isCurrent()) return null;
      // Rounding to a whole number of pixels can change each axis by a different amount.
      const scaleX = region.w / regionCanvas.width,
        scaleY = region.h / regionCanvas.height;
      return detections
        .filter((detection) => detection.class === "bird")
        .map((detection) => ({
          score: detection.score,
          x: region.x + detection.bbox[0] * scaleX,
          y: region.y + detection.bbox[1] * scaleY,
          w: detection.bbox[2] * scaleX,
          h: detection.bbox[3] * scaleY,
        }));
    } catch (finderError) {
      if (!isCurrent()) return null;
      log(
        `photo: the finder could not look, attempt ${attempt} (${(finderError && finderError.message) || finderError})`,
      );
      if (attempt >= 2 || !(await ensureModelsForPhoto())) {
        look.failed = true;
        return [];
      }
      look.finder = await photoFinder(look.finder);
      if (!isCurrent()) return null;
    } finally {
      releaseCanvas(regionCanvas);
    }
  }
}
