// Background species naming for a watch that has received its first finder result.
import { $, RUNTIME_DOM_NAMES } from "../core/dom.js";
import { listCountry } from "../species/regions.js";
import { countryMessage } from "../country/names.js";
import { currentCountry } from "../country/selection.js";
import { showText } from "../i18n/text-bindings.js";
import { watching } from "../state/activity.js";
import { loadSpeciesModel } from "../species/species-model.js";
import { showStatus } from "../ui/status.js";

let hasLooked = false;
let watchId = 0;

export let onFirstWatchLook = null;

export function resetWatchSpecies() {
  hasLooked = false;
  onFirstWatchLook = null;
  watchId++;
}

export function armWatchSpecies() {
  const id = watchId;
  onFirstWatchLook = () => {
    onFirstWatchLook = null;
    hasLooked = true;
    setTimeout(() => {
      if (id === watchId) loadWatchSpecies();
    }, 0);
  };
}

export async function loadWatchSpecies() {
  if (!hasLooked || !watching || !$("setting-name-species").checked) return;
  const id = watchId;
  const selected = currentCountry;
  const stillNaming = () =>
    id === watchId && currentCountry === selected && watching && $("setting-name-species").checked;
  const source = listCountry(selected);
  const country = countryMessage(source);
  try {
    const model = await loadSpeciesModel();
    if (model && stillNaming())
      showText(
        RUNTIME_DOM_NAMES.finderStatus,
        model.kind === "tflite"
          ? "watch.readyKnowsBirdsOfTheWorld"
          : source === selected
            ? "watch.localBirdsReady"
            : "watch.neighbourBirdsReady",
        { country },
      );
  } catch (error) {
    if (stillNaming()) showStatus("status.couldnTGetSpeciesNamingReadyItStillRecords");
  }
}
