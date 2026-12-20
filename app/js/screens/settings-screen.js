// Settings controls and their event handlers.
import { $, RUNTIME_DOM_NAMES } from "../core/dom.js";
import { t } from "../i18n/i18n.js";
import { renderCountryPickers } from "./country-picker.js";
import { initRangeControls, renderRanges } from "./range-controls.js";
import { groupSettings } from "./settings-groups.js";
import { showText } from "../i18n/text-bindings.js";
import { recording, watching } from "../state/activity.js";
import { TOGGLE_SETTINGS, VALUE_SETTINGS, storeSettings } from "../state/settings.js";
import { currentFrameRate, isCameraRunning } from "../camera/camera.js";
import { renderZoneControls } from "../camera/zone.js";
import { resetSpeciesModel } from "../species/species-model.js";
import { replaceVoteCount, replaceVotes } from "../species/visit-verdict.js";
import { loadWatchSpecies } from "../watch/watch-species.js";
import { ignoredSpots, notBirdSpots, resetIgnoredSpots, resetNotBirdSpots } from "../privacy/marked-spots.js";

import { finishVisit } from "../recording/recorder.js";
import { renderAutoSave } from "./save-button.js";
import { initFinderListActions, renderFinderList, renderDownloadProgress } from "./finder-list.js";
import { initDeviceTest, deviceTestRunning as testRunning } from "./device-check.js";
import { initSettingsPanels } from "./stats-panel.js";
import { openJoinScanner } from "../multivista/scan-entry.js";

export function deviceTestRunning() {
  return testRunning;
}
export { renderFinderList, renderDownloadProgress };
export function renderSettings() {
  renderRanges();
  $("max-visit-notice").textContent = t(
    +$("setting-max-visit-seconds").value
      ? "settings.ifTheBirdStaysLongerItGoesOnIn"
      : "settings.keepsRecordingWhileTheBirdsStayAVeryLong",
  );
  renderZoneControls();
  renderAutoSave();
}
export function initSettingsListeners() {
  VALUE_SETTINGS.concat(TOGGLE_SETTINGS).forEach((controlId) =>
    $(controlId).addEventListener("input", () => {
      if (controlId === "setting-record-sound") return;
      renderSettings();
    }),
  );
  // Changing the species model releases it and reloads immediately while watching.
  function handleSpeciesModelInput() {
    renderCountryPickers();
    // Finishes the current visit with its original model.
    if (recording) finishVisit();
    replaceVotes();
    replaceVoteCount();
    resetSpeciesModel();
    showText(RUNTIME_DOM_NAMES.finderStatus, "watch.ready2");
    if (watching) loadWatchSpecies();
  }
  $("setting-species-model-id").addEventListener("input", handleSpeciesModelInput);
  $("setting-argentina-only").addEventListener("input", () => {
    if ($("setting-species-model-id").value === "auto") handleSpeciesModelInput();
  });
  $("setting-name-species").addEventListener("input", () => {
    if ($("setting-name-species").checked && watching) loadWatchSpecies();
  });
}
export function renderIgnoredSpots() {
  const markedSpotCount =
    (ignoredSpots.portrait || []).length +
    (ignoredSpots.landscape || []).length +
    (notBirdSpots.portrait || []).length +
    (notBirdSpots.landscape || []).length;
  $("ignored-spots-row").hidden = !markedSpotCount;
  $("ignored-spots-notice").textContent = t("settings.markedParts", { n: markedSpotCount });
}
export function renderSlowMotionNotice() {
  const frameRateFps = isCameraRunning() ? currentFrameRate() : 0;
  $("slow-motion-notice").textContent =
    t("settings.withSlowYouCanSeeThemTakeOffAnd") +
    " " +
    t("settings.onSomePhonesItMakesTheVideoStutter") +
    (frameRateFps ? " " + t("settings.rightNowTheCameraGivesFramesPerSecond", { n: frameRateFps }) : "");
}
export function initMetadataSetting() {
  // Keeping metadata requires an explicit choice.
  $("setting-keep-metadata").addEventListener("change", () => {
    if ($("setting-keep-metadata").checked && !confirm(t("settings.videosWillKeepTheDateThePhoneModelAnd"))) {
      $("setting-keep-metadata").checked = false;
      storeSettings();
    }
  });
}
export function initSettingsScreen() {
  groupSettings();
  initSettingsListeners();
  initRangeControls();
  initMetadataSetting();
  initFinderListActions();
  initDeviceTest();
  initSettingsPanels();
  $("scan-computer-code").onclick = (event) => openJoinScanner(event.currentTarget);
  $("ignored-spots-forget").onclick = () => {
    resetIgnoredSpots();
    resetNotBirdSpots();
    storeSettings();
    renderIgnoredSpots();
  };
  renderSettings();
  renderIgnoredSpots();
  renderSlowMotionNotice();
}
