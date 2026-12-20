// Visit deletion controls and confirmation.
import { $ } from "../core/dom.js";
import { language, t } from "../i18n/i18n.js";
import { showText } from "../i18n/text-bindings.js";
import { clearVisitList, deleteStoredVisit, removeVisitFromList, visits } from "../storage/visit-store.js";
import { isDownloaded, isSafelySaved } from "../export/saved-state.js";
import { renderVisits } from "./visits-list.js";
function armConfirm(button, text, restoreButton, values) {
  button.dataset.armed = 1;
  showText(button, text, values);
  clearTimeout(button._t);
  button._t = setTimeout(() => {
    delete button.dataset.armed;
    restoreButton();
  }, 5000);
}
export function initDeleteVisits() {
  $("delete-all").onclick = () => {
    const deleteButton = $("delete-all");
    if (deleteButton.dataset.armed) {
      clearTimeout(deleteButton._t);
      visits.forEach((visit) => deleteStoredVisit(visit.id));
      clearVisitList();
      renderVisits();
      showText(deleteButton, "settings.deleteAllVideos");
      delete deleteButton.dataset.armed;
    } else armConfirm(deleteButton, "settings.yesDeleteAll", () => showText(deleteButton, "settings.deleteAllVideos"));
  };
  function handleFreeSpaceClick() {
    const deleteButton = $("delete-saved"),
      safelySavedVisits = visits.filter(isSafelySaved),
      downloadedVisits = visits.filter(isDownloaded),
      deletableVisits = [...safelySavedVisits, ...downloadedVisits];
    if (!deletableVisits.length) {
      $("space-used").textContent = t("settings.noSavedVisitsToDeleteOnesYouOnlyShared");
      setTimeout(renderDeleteSaved, 3500);
      return;
    }
    // Downloaded visits need a separate warning because a download may not have been retained.
    if (!deleteButton.dataset.armed && downloadedVisits.length) {
      armConfirm(deleteButton, "settings.yesDelete", renderDeleteSaved, { n: deletableVisits.length });
      $("space-used").textContent =
        t("danger.deleteVisitsNotice", { n: deletableVisits.length }) +
        " " +
        t("danger.downloadedNotice", { n: downloadedVisits.length, total: deletableVisits.length });
      return;
    }
    if (!deleteButton.dataset.armed) {
      armConfirm(deleteButton, "settings.yesDelete", renderDeleteSaved, { n: deletableVisits.length });
      $("space-used").textContent = t("danger.deleteSavedNotice", { n: deletableVisits.length });
      return;
    }
    clearTimeout(deleteButton._t);
    delete deleteButton.dataset.armed;
    deletableVisits.forEach((visit) => {
      const visitIndex = visits.indexOf(visit);
      if (visitIndex >= 0) removeVisitFromList(visitIndex);
      deleteStoredVisit(visit.id);
    });
    renderVisits();
  }
  $("delete-saved").onclick = handleFreeSpaceClick;
}
export async function renderDeleteSaved() {
  const deleteButton = $("delete-saved");
  if (deleteButton.dataset.armed) return;
  const savedVisitCount = visits.filter((visit) => isSafelySaved(visit) || isDownloaded(visit)).length;
  showText(deleteButton, savedVisitCount ? "settings.deleteSaved" : "settings.deleteTheSavedOnes", {
    n: savedVisitCount,
  });
  try {
    const { usage, quota } = await navigator.storage.estimate();
    const n = language === "ja" ? Math.round((usage / quota) * 100) : Math.round(usage / 1e6);
    $("space-used").textContent = Number.isFinite(n) ? t("settings.theAppUsesMb", { n }) : "";
  } catch (storageError) {}
}
