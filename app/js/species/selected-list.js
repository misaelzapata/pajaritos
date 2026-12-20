// One preference controls the catalogue, the offline copy and the classifier even before a camera starts.
import { $ } from "../core/dom.js";
import { currentCountry } from "../country/selection.js";
import { speciesModelChoice } from "./model-loader.js";
import { regionForCountry } from "./regions.js";

export function selectedList() {
  return speciesModelChoice($("setting-species-model-id").value, $("setting-argentina-only").checked, currentCountry);
}

export function selectedRegion() {
  return selectedList() === "world" ? undefined : regionForCountry(currentCountry);
}
