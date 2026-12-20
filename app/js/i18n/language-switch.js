// Refreshes screen text after the selected language changes.
import { $ } from "../core/dom.js";
import { displayLocale, language, setLanguage, t } from "./i18n.js";
import { applyStaticText, redrawBoundTexts } from "./text-bindings.js";
import { loadSpeciesNames } from "./species-names.js";
import { CAN_FULL_SCREEN, renderFullScreenLabel } from "../ui/full-screen.js";
import { storeSettings } from "../state/settings.js";
import { renderCameraOptions } from "../camera/camera.js";
import { renderLiveNotice } from "../multivista/live-view.js";
import { renderMoreScreen } from "../screens/more.js";
import { renderMultivistaRibbon } from "../screens/multivista-ribbon.js";
import { renderLanguageFlag } from "../screens/language-menu.js";
import { renderCountryPickers } from "../screens/country-picker.js";
import { refreshStats } from "../screens/stats-panel.js";
import { renderVisits } from "../screens/visits-list.js";
import { settingsPanel } from "../screens/settings-panel.js";
import { renderZoneControls } from "../camera/zone.js";
import { identifyPanel } from "../screens/identify-panel.js";
import { refreshTour } from "../screens/tour-entry.js";
import { notePageAction } from "../multivista/page-life.js";

export function changeLanguage(languageCode, isUserSelected) {
  setLanguage(languageCode);
  if (isUserSelected) {
    notePageAction("language");
    $("setting-language").value = language;
    storeSettings();
  }
  document.documentElement.lang = displayLocale();
  applyStaticText();
  renderCountryPickers();
  renderMoreScreen();
  renderMultivistaRibbon();
  renderLanguageFlag();
  document.querySelectorAll("[data-language]").forEach((button) => {
    button.setAttribute("aria-pressed", button.dataset.language === language);
  });
  renderZoneControls();
  if (!isUserSelected) return;
  redrawBoundTexts();
  settingsPanel.current?.renderSettings();
  settingsPanel.current?.renderIgnoredSpots();
  settingsPanel.current?.renderSlowMotionNotice();
  settingsPanel.current?.renderFinderList();
  renderCameraOptions();
  renderLiveNotice();
  renderVisits();
  refreshStats();
  identifyPanel.current?.refreshIdentifyLanguage();
  refreshTour();
  if ($("install-text")._html) $("install-text").innerHTML = t($("install-text")._html);
  if (CAN_FULL_SCREEN) renderFullScreenLabel();
  const multivistaNotice = document.getElementById("multivista-reconnect");
  if (multivistaNotice) {
    multivistaNotice.textContent = t("multivista.reconnectMultivista");
    multivistaNotice.title = t("multivista.canTReachTheHomeComputerTapToReload");
  }
  if (language !== "es") loadSpeciesNames();
}
