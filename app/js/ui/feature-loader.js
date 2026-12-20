// Bound the wait for a tap, even if the browser never finishes the module request.
import { withTimeout } from "../core/timing.js";

const SCREEN_WAIT_MS = 8000;

export function loadFeature(feature) {
  if (feature.pending) return feature.pending;
  // import() cannot be cancelled. A retry shares the same import until it resolves or fails.
  feature.importing ||= Promise.resolve()
    .then(feature.importModule)
    .finally(() => {
      feature.importing = null;
    });
  feature.pending = withTimeout(feature.importing, SCREEN_WAIT_MS)
    .then((screen) => {
      feature.initialize?.(screen);
      feature.current = screen;
      return screen;
    })
    .catch((error) => {
      feature.pending = null;
      throw error;
    });
  return feature.pending;
}
