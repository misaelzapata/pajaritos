// Finder choices, downloads and model details.
import { $, RUNTIME_DOM_NAMES } from "../core/dom.js";
import { t } from "../i18n/i18n.js";
import { finderName } from "../i18n/finder-text.js";
import { isPublicSite } from "../core/env.js";
import { drawFinderChoices } from "./finder-options.js";
import { showStatus } from "../ui/status.js";
import { isFinderDownloaded } from "../storage/finder-cache.js";
import {
  deleteFinder,
  downloadFromList,
  downloadProgress,
  finderCatalog,
  finderErrors,
  finderSpeeds,
} from "../finder/catalog.js";

import { selectFinder } from "../finder/finder.js";
import { deviceTestRunning } from "./device-check.js";
let finderListRenderId = 0;
export async function renderFinderList() {
  const container = $("finder-list");
  if (!container) return;
  const renderId = ++finderListRenderId,
    selectedFinderId = $("setting-finder-id").value;
  const downloaded = { basic: true };
  for (const finderEntry of finderCatalog) downloaded[finderEntry.id] = await isFinderDownloaded(finderEntry);
  // a newer call is painting
  if (renderId !== finderListRenderId) return;
  drawFinderChoices(container, {
    entries: finderCatalog,
    selected: selectedFinderId,
    compact: isPublicSite(),
    downloaded,
    progress: downloadProgress,
    times: finderSpeeds,
    errors: finderErrors,
  });
}
export function renderDownloadProgress(finderEntry) {
  const button = document.querySelector(
    `${RUNTIME_DOM_NAMES.finderProgressPrefix}${finderEntry.id}${RUNTIME_DOM_NAMES.finderProgressSuffix}`,
  );
  if (button) button.textContent = t("settings.downloading", { n: Math.round(downloadProgress[finderEntry.id] * 100) });
  else renderFinderList();
}
export function initFinderListActions() {
  $("finder-list").addEventListener("change", (inputEvent) => {
    if (inputEvent.target.name !== "finder-option") return;
    if (deviceTestRunning) {
      showStatus("status.waitForTestThisDeviceToFinishBeforeChanging");
      renderFinderList();
      return;
    }
    selectFinder(inputEvent.target.value);
  });
  function handleFinderCatalogClick(inputEvent) {
    const button = inputEvent.target.closest("button[data-action]");
    if (!button) return;
    if (deviceTestRunning) {
      showStatus("status.waitForTestThisDeviceToFinishBeforeChanging");
      return;
    }
    const finderEntry = finderCatalog.find(
      (candidateEntry) => candidateEntry.id === button.closest(".finder-option").dataset.id,
    );
    if (!finderEntry) return;
    if (button.dataset.action === "download") downloadFromList(finderEntry);
    else if (
      button.dataset.action === "delete" &&
      confirm(t("settings.deleteTheBirdFinderYouCanDownloadItAgain", { b: finderName(finderEntry.id) }))
    )
      deleteFinder(finderEntry);
  }
  $("finder-list").addEventListener("click", handleFinderCatalogClick);
}
