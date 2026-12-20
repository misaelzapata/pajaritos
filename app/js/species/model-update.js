// A replacement warms up independently and may take over only between visits.
import { regionForCountry } from "./regions.js";
import { readDescription, readWeights, verifyDescription } from "./regional-package.js";
const CHECK_INTERVAL = 30 * 60 * 1000;
let uses = 0;

export function speciesModelInUse() {
  return uses > 0;
}

// A video scan or a photo recheck may span several individual worker requests.
export function holdSpeciesModel() {
  uses++;
  return () => {
    uses--;
  };
}

export function createModelUpdates({ current, busy, prepare, replace }) {
  let checking = null;
  let ready = null;
  let retry = null;

  function apply() {
    clearTimeout(retry);
    if (!ready) return;
    const { previous, candidate } = ready;
    if (previous === current() && (uses || busy())) {
      retry = setTimeout(apply, 1000);
      return;
    }
    ready = null;
    if (previous !== current() || !replace(previous, candidate)) candidate.release();
  }

  async function refresh(previous) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 120000);
    try {
      const region = previous.region || regionForCountry("AR");
      const description = await readDescription(region, controller.signal);
      const { metadata } = description;
      if (previous !== current() || (metadata.file === previous.file && metadata.name === previous.modelName)) return;
      const entry = await verifyDescription(region, description, controller.signal);
      if (previous !== current()) return;
      const weights = await readWeights(entry, undefined, controller.signal);
      if (previous !== current()) return;
      const candidate = await prepare(metadata, weights, region, entry);
      ready = { previous, candidate };
      apply();
    } finally {
      clearTimeout(timeout);
    }
  }

  function check() {
    if (checking) return checking;
    if (ready) return apply();
    const previous = current();
    if (previous?.kind !== "onnx") return;
    // A missing or invalid download leaves the installed worker in charge until the next check.
    checking = refresh(previous)
      .catch(() => {})
      .finally(() => {
        checking = null;
      });
    return checking;
  }

  function start() {
    setInterval(check, CHECK_INTERVAL);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") check();
    });
  }

  return { check, start };
}
