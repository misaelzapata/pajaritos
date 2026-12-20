// Species model selection and coordination of in-flight loads.
import { regionForCountry } from "./regions.js";

export function speciesModelChoice(choice, argentinaOnly, country = "AR") {
  if (choice === "aiy") return "world";
  if (country !== "AR") return regionForCountry(country)?.id || "world";
  if (choice !== "ar" && !argentinaOnly) return "world";
  return choice === "ar" ? "argentina" : "auto";
}

export function createSpeciesLoader(prepare, install) {
  let pending = null;

  function reset() {
    pending = null;
    install(null);
  }

  function load(choice, onProgress) {
    if (pending?.choice === choice) return pending.promise;
    const request = { choice };
    pending = request;
    const isCurrent = () => pending === request;
    request.promise = Promise.resolve()
      .then(() => prepare(choice, (progress) => isCurrent() && onProgress?.(progress), isCurrent))
      .then((model) => {
        if (!isCurrent()) {
          model?.release();
          return null;
        }
        request.model = model;
        install(model);
        return model;
      })
      .catch((error) => {
        if (!isCurrent()) return null;
        pending = null;
        throw error;
      });
    return request.promise;
  }

  // Keep the cached load result in step with the worker installed on the page.
  function replace(previous, model) {
    if (!previous || pending?.model !== previous) return false;
    pending.model = model;
    pending.promise = Promise.resolve(model);
    install(model);
    return true;
  }

  return { load, reset, replace };
}
