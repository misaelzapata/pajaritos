// Localized species names and search text.
import { hasOwnBirdNames, ownBirdName } from "./bird-names.js";
import { language, t } from "./i18n.js";
import { selectedRegion } from "../species/selected-list.js";
import { regionalCatalog } from "../species/regional-package.js";
import { isNamedSpecies, joinDisplayNames } from "./format.js";
import { refreshStats } from "../screens/stats-panel.js";
import { renderVisits } from "../screens/visits-list.js";
export const englishSpeciesNames = new Map();
const namesByRegion = new Map();
// A stored name, in Spanish or English, to the scientific names of the labels that carry it, in list order.
const scientificNames = new Map();
// Shares the pending loadSpeciesNames request across callers.
const speciesNamesLoads = new Map();
export function loadSpeciesNames() {
  const region = selectedRegion();
  if (!region) return Promise.resolve();
  if (!speciesNamesLoads.has(region)) {
    const request = Promise.all([
      regionalCatalog(region).catch(() => null),
      // Older versions already cached these translations, including names in carried visit history.
      globalThis.caches
        ?.match("models/aves.json")
        .then((response) => response?.json())
        .catch(() => null),
    ]).then((modelCatalogs) => {
      if (!modelCatalogs[0] || region !== selectedRegion()) speciesNamesLoads.delete(region);
      if (region !== selectedRegion()) return;
      if (modelCatalogs[0]) {
        const names = new Map();
        for (const [scientific, en, es] of modelCatalogs[0].labels) {
          if (es && en) names.set(es, { en, scientific });
        }
        namesByRegion.set(region, names);
      }
      for (const catalog of modelCatalogs)
        for (const label of (Array.isArray(catalog) ? catalog : catalog && catalog.labels) || [])
          if (label && label[1]) {
            const [scientific, en, es] = label;
            if (es && !englishSpeciesNames.has(es)) englishSpeciesNames.set(es, en);
            if (!scientificNames.has(es || en)) scientificNames.set(es || en, []);
            if (scientific) scientificNames.get(es || en).push(scientific);
          }
      if (language !== "es") {
        renderVisits();
        refreshStats();
      }
    });
    speciesNamesLoads.set(region, request);
  }
  return speciesNamesLoads.get(region);
}
export { isNamedSpecies };
export function displayName(speciesNameText, scientific) {
  if (speciesNameText && !isNamedSpecies(speciesNameText)) return t("visits.unidentified");
  if (!speciesNameText || language === "es") return speciesNameText;
  const local = namesByRegion.get(selectedRegion())?.get(speciesNameText);
  if (hasOwnBirdNames(language)) {
    if (scientific) return ownBirdName(language, scientific) || speciesNameText;
    const own = [local?.scientific, ...(scientificNames.get(speciesNameText) || [])]
      .map((labelName) => ownBirdName(language, labelName))
      .find(Boolean);
    if (own) return own;
  }
  return local?.en || englishSpeciesNames.get(speciesNameText) || speciesNameText;
}

// Keep the stored Spanish and English labels intact. The scientific name travels with the visit.
export function speciesName(species) {
  if (hasOwnBirdNames(language)) {
    const scientific = species.sci || species.scientific;
    if (scientific) return ownBirdName(language, scientific) || species.en || species.es;
    return displayName(species.es || species.en);
  }
  return (language === "en" && species.en) || species.es || species.en;
}
export function displayNameList(speciesNames, saved = []) {
  // A local common name can belong to different species in the current and the recorded country.
  return joinDisplayNames(
    speciesNames.map((name) => {
      const stored = saved.find((entry) => (entry?.es || entry?.en) === name);
      if (hasOwnBirdNames(language) && stored) return speciesName(stored);
      return language === "en" && stored?.en ? stored.en : displayName(name);
    }),
  );
}
// Stores an English display name for a known species name.
export function rememberEnglishSpeciesName(item, item2) {
  return englishSpeciesNames.set(item, item2);
}
