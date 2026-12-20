// A country change invalidates the outgoing list's numeric labels, including pending photo and watch results.
import { $, RUNTIME_DOM_NAMES } from "../core/dom.js";
import { language } from "../i18n/i18n.js";
import { notePageAction } from "../multivista/page-life.js";
import { loadSpeciesNames } from "../i18n/species-names.js";
import { showText, textIdOf } from "../i18n/text-bindings.js";
import { identifyPanel } from "../screens/identify-panel.js";
import { isDeviceTestRunning } from "../screens/settings-panel.js";
import { refreshStats } from "../screens/stats-panel.js";
import { speciesModelInUse } from "../species/model-update.js";
import { saveCountryForOffline } from "../species/offline-region.js";
import { resetSpeciesModel } from "../species/species-model.js";
import { replaceVoteCount, replaceVotes } from "../species/visit-verdict.js";
import { recording, storingCount, watching } from "../state/activity.js";
import { storeSettings } from "../state/settings.js";
import { loadWatchSpecies } from "../watch/watch-species.js";
import { automaticCountry, chooseCountry, countryChoice, currentCountry } from "./selection.js";

export function switchCountry(next) {
  const previous = currentCountry;
  if (
    (next || automaticCountry) !== previous &&
    (recording || storingCount || speciesModelInUse() || isDeviceTestRunning())
  )
    return false;
  chooseCountry(next);
  $("setting-country").value = countryChoice;
  storeSettings();
  if (currentCountry === previous) return true;
  notePageAction("country");
  identifyPanel.current?.clearIdentification();
  replaceVotes();
  replaceVoteCount();
  resetSpeciesModel();
  saveCountryForOffline();
  const status = textIdOf(RUNTIME_DOM_NAMES.finderStatus);
  if (["watch.localBirdsReady", "watch.neighbourBirdsReady", "watch.readyKnowsBirdsOfTheWorld"].includes(status)) {
    showText(RUNTIME_DOM_NAMES.finderStatus, "watch.ready2");
  }
  if (watching) loadWatchSpecies();
  if (language !== "es") loadSpeciesNames();
  refreshStats();
  return true;
}
