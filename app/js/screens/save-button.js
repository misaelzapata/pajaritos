// Save controls and visit selection feedback.
import { $, RUNTIME_DOM_NAMES, iconHtml } from "../core/dom.js";
import { IS_IOS } from "../core/device.js";
import { log } from "../core/log.js";
import { t, msg, technicalDetail } from "../i18n/i18n.js";
import { showText } from "../i18n/text-bindings.js";
import { visits } from "../storage/visit-store.js";
import { isVisitListed, videoFileName } from "../visits/visit-info.js";
import { isAlreadyStripped, readyVideo, resetVideoState, videoForExport, videoStates } from "../visits/stored-video.js";
import {
  SAVE_MODE,
  beginSave,
  endSave,
  isUnrecoverable,
  markSaved,
  needsSaving,
  pendingVisits,
  saveRunning,
  unrecoverableVisits,
} from "../export/saved-state.js";

import { download, shareFiles, shareStartedAt, sheetFileCount } from "../export/share.js";
import {
  announceSaved,
  downloadOversized,
  nextShareBatch,
  noteBatchPreparationRequestedAt,
  oneFilePerSheet,
  oversizedForAndroid,
  prepareBatch,
  prepareRequestedAt,
  prepareRetryTimer,
  releaseMemoryCopies,
  replaceBatchPreparationTimer,
  setOneFilePerSheet,
  shareableBlob,
} from "../export/share-batch.js";

import { flushPendingIfAllowed, isFolderReady, pickFolder, saveFolder, writeToFolder } from "../export/save-folder.js";
import { fetchUnreadableFromMultivista } from "../visits/unreadable-videos.js";
import { refreshVisitSelection, renderVisits } from "./visits-list.js";
import { updateIfIdle } from "../shell/update.js";
let GALLERY_NAME;
export function initGalleryName() {
  GALLERY_NAME = msg(IS_IOS ? "visits.photos" : "visits.theGallery");
}
export function initAutoSaveSetting() {
  $("setting-auto-save").addEventListener("input", () => {
    if ($("setting-auto-save").checked) flushPendingIfAllowed();
    renderSaveButton();
  });
}
export let choosingVisits = false,
  savedWhileChoosing = false;
// IDs of the selected visits.
export const chosenVisitIds = new Set();
export function canChooseVisit(visit) {
  return isVisitListed(visit) && !isUnrecoverable(visit);
}
export function setChoosingVisits(enabled) {
  // Closing selection removes its cancel control, so focus returns to the selection button.
  const restoreFocus = !enabled && $("save-panel").contains(document.activeElement);
  choosingVisits = enabled;
  savedWhileChoosing = false;
  chosenVisitIds.clear();
  $("panel-visits").classList.toggle("is-selecting", enabled);
  $("choose-visits").setAttribute("aria-pressed", enabled);
  $("selection-row").hidden = !enabled;
  showText(RUNTIME_DOM_NAMES.saveStatus, "");
  renderVisits();
  if (restoreFocus) $("choose-visits").focus({ preventScroll: true });
  // Ending selection lets a waiting update install when idle.
  if (!enabled) updateIfIdle();
}
export function initVisitSelectionButton() {
  $("choose-visits").onclick = () => setChoosingVisits(!choosingVisits);
  $("finish-selection").onclick = () => setChoosingVisits(false);
}
// Selection updates cards, day controls and the save button without rebuilding the list, clearing obsolete batch notices.
export function chooseVisits(chosenVisits, chosen) {
  for (const visit of chosenVisits) {
    if (chosen && canChooseVisit(visit)) chosenVisitIds.add(String(visit.id));
    else chosenVisitIds.delete(String(visit.id));
  }
  showText(RUNTIME_DOM_NAMES.saveStatus, "");
  renderChosenVisits();
  refreshVisitSelection();
  renderSaveButton();
}
export function renderChosenVisits() {
  if (!choosingVisits) return;
  document.querySelectorAll("#visit-list .visit-card").forEach((card) => {
    const chosen = chosenVisitIds.has(String(card._c.id)) && canChooseVisit(card._c);
    card.classList.toggle("is-chosen", chosen);
    card.querySelector(".thumbnail-button").setAttribute("aria-pressed", chosen);
  });
  document.querySelectorAll("#visit-list .choose-day").forEach((button) => {
    const full = button._cs.every((visit) => chosenVisitIds.has(String(visit.id)));
    button.setAttribute("aria-pressed", String(full));
    button.textContent = t(
      full
        ? "visits.unselectDay"
        : button._cs.length === 1
          ? "visits.selectTheOneNotSaved"
          : "visits.selectTheNotSaved",
      { n: button._cs.length },
    );
  });
}
export function isVisitUnsaved(visit) {
  return isVisitListed(visit) && needsSaving(visit) && !isUnrecoverable(visit);
}
export function visitsToSave() {
  return choosingVisits
    ? visits.filter((visit) => chosenVisitIds.has(String(visit.id)) && canChooseVisit(visit))
    : pendingVisits();
}
// The tab badge counts all unsaved visits; the action counts only selected visits while choosing.
export function renderSaveButton() {
  const allPendingCount = pendingVisits().length,
    pendingCount = visitsToSave().length,
    saveButton = $("save-pending"),
    shareBatch = SAVE_MODE === "photos" ? nextShareBatch() : [];
  $("pending-count").hidden = !allPendingCount;
  $("pending-count").textContent = allPendingCount > 9 ? "9+" : allPendingCount;
  saveButton.hidden = !pendingCount || $("save-panel").hidden;
  if ($("save-panel").hidden) return;
  if (choosingVisits)
    showText(RUNTIME_DOM_NAMES.selectionClose, savedWhileChoosing && !pendingCount ? "visits.done" : "photo.cancel");
  if (!pendingCount) {
    showText(RUNTIME_DOM_NAMES.savePendingNotice, "");
    saveButton.removeAttribute("aria-label");
    if (choosingVisits) showText(RUNTIME_DOM_NAMES.selectionCount, "visits.tapTheVisitsYouWantToSave");
    return;
  }
  // save.saveCountToGallery shows the current batch; the notice shows what remains afterward.
  // Both lines fit a 320 px screen. Sharing waits until the next batch is checked and any required memory copies are ready.
  const batchCount = shareBatch.length,
    readyCount = shareBatch.filter(shareableBlob).length,
    oversizedVisits = SAVE_MODE === "photos" && !batchCount ? oversizedForAndroid() : [],
    oversizedCount = oversizedVisits.length;
  // Prepares batches only while the visits panel is visible, avoiding memory copies during background recording.
  if (
    SAVE_MODE === "photos" &&
    (batchCount ? readyCount < batchCount : !oversizedCount || visitsToSave().some((visit) => !readyVideo(visit))) &&
    $("panel-visits").classList.contains("is-active")
  ) {
    if (Date.now() - prepareRequestedAt > 1000) {
      noteBatchPreparationRequestedAt();
      setTimeout(prepareBatch, 0);
    } else if (!prepareRetryTimer)
      replaceBatchPreparationTimer(
        setTimeout(() => {
          replaceBatchPreparationTimer(0);
          renderSaveButton();
        }, 1100),
      );
  }
  const isBatchReady = SAVE_MODE === "photos" && batchCount && readyCount >= batchCount,
    remainingCount = pendingCount - batchCount;
  const saveNotice =
    SAVE_MODE !== "photos"
      ? ""
      : oversizedCount
        ? oversizedCount === 1
          ? "visits.tooBigToShareItGoesToDownloads"
          : "visits.tooBigToShareTheyGoToDownloads"
        : !remainingCount || choosingVisits
          ? ""
          : !isBatchReady
            ? pendingCount === 1
              ? ""
              : "visits.leftToSave"
            : remainingCount === 1
              ? "visits.then1MoreIsLeftToSave"
              : "visits.thenMoreAreLeftToSave";
  showText(RUNTIME_DOM_NAMES.savePendingNotice, saveNotice, { n: pendingCount, q: remainingCount });
  // The selection notice counts selected visits and the batch that fits the current tap.
  if (choosingVisits)
    showText(
      RUNTIME_DOM_NAMES.selectionCount,
      !isBatchReady || !remainingCount
        ? pendingCount === 1
          ? "visits.count1Selected"
          : "visits.selected"
        : remainingCount === 1
          ? "visits.selectedGoNowAnd1IsLeft"
          : "visits.selectedGoNowAndAreLeft",
      { n: pendingCount, k: batchCount, q: remainingCount },
    );
  saveButton.innerHTML = oversizedCount
    ? `${iconHtml("save")}${t("save.downloadCount", { n: oversizedCount })}`
    : SAVE_MODE === "photos"
      ? isBatchReady
        ? `${iconHtml("save")}${t("save.saveCountToGallery", { n: batchCount, gallery: GALLERY_NAME })}`
        : `${iconHtml("save")}${t("visits.gettingVideosReadyToSave")}`
      : SAVE_MODE === "folder"
        ? `${iconHtml("folder")}${t("save.saveCount", { n: pendingCount })}`
        : `${iconHtml("save")}${t("save.downloadCount", { n: pendingCount })}`;
  if (saveNotice)
    saveButton.setAttribute("aria-label", saveButton.textContent.trim() + ". " + $("save-pending-notice").textContent);
  else saveButton.removeAttribute("aria-label");
  saveButton.title = oversizedCount
    ? t("visits.downloadTheVideos")
    : SAVE_MODE === "photos"
      ? t("save.toGallery", { gallery: GALLERY_NAME })
      : SAVE_MODE === "folder"
        ? saveFolder
          ? t("visits.saveTo", { d: saveFolder.name })
          : t("visits.chooseAFolderToSaveTheVideos")
        : t("visits.downloadTheVideos");
}
// Folder-capable desktops write clips and photos into daily folders; other desktops download clips.
// Mobile gallery sharing requires a tap, even when a folder picker is available, so visits queue in batches.
export function renderAutoSave() {
  const isAutoSaveEnabled = $("setting-auto-save").checked;
  $("setting-auto-save").hidden = $("auto-save-title").hidden = SAVE_MODE === "photos";
  $("pick-folder").hidden = !(SAVE_MODE === "folder" && isAutoSaveEnabled);
  $("pick-folder").innerHTML = iconHtml("folder") + t(saveFolder ? "settings.changeFolder" : "settings.chooseFolder");
  $("auto-save-notice").textContent =
    SAVE_MODE === "photos"
      ? t("settings.onAPhoneTheAppCanTSaveTo", { g: GALLERY_NAME })
      : !isAutoSaveEnabled
        ? t("settings.offVideosStayInsideTheAppUntilYouTap")
        : SAVE_MODE === "folder"
          ? saveFolder
            ? t("settings.eachVisitIsSavedAutomaticallyInVideoAndPhoto", { d: saveFolder.name })
            : t("settings.chooseAFolderOnceAndEveryVisitWillBe")
          : t("settings.eachVisitIsDownloadedAutomaticallyToYourDownloadsFolder");
}
export function initSaveButton() {
  async function savePendingVisits() {
    if (saveRunning === true || (typeof saveRunning === "number" && Date.now() - saveRunning < 2000)) return;
    // A multi-file share sheet that remains unanswered after 2 s may be blank.
    // The next tap switches this device to one file per sheet and retries sharing.
    if (SAVE_MODE === "photos" && shareStartedAt && sheetFileCount > 1 && !oneFilePerSheet) {
      setOneFilePerSheet();
      try {
        localStorage.setItem("pajaritos-one-file-per-share", "1");
      } catch (error) {}
      log(`share: the share sheet for ${sheetFileCount} videos did not answer: one video per sheet from now on`);
      renderSaveButton();
    }
    const saveToken = beginSave(SAVE_MODE === "photos" ? Date.now() : true);
    try {
      // Saves the oldest selected visits first.
      const queuedVisits = visitsToSave().reverse();
      // The share sheet must open synchronously from the tap to retain user activation.
      if (SAVE_MODE === "photos") {
        const shareBatch = nextShareBatch().filter(shareableBlob),
          oversizedVisits = nextShareBatch().length ? [] : oversizedForAndroid();
        // Downloads do not require share-sheet user activation.
        if (!shareBatch.length && oversizedVisits.length) {
          await downloadOversized(oversizedVisits);
          return;
        }
        if (!shareBatch.length) {
          prepareBatch();
          showText(RUNTIME_DOM_NAMES.saveStatus, "visits.gettingTheVideosReadyToSaveTapAgainIn");
          return;
        }
        showText(RUNTIME_DOM_NAMES.saveStatus, "");
        // Shows recovery instructions if the share sheet stays open or blank.
        let isSheetBlank = false;
        const sheetTimer = setTimeout(() => {
          if (saveRunning === saveToken) {
            isSheetBlank = true;
            showText(RUNTIME_DOM_NAMES.saveStatus, "visits.ifTheShareMenuStayedBlankCloseItAnd");
          }
        }, 5000);
        const saveState = await shareFiles(
          shareBatch.map((visit) => [shareableBlob(visit), videoFileName(visit), isAlreadyStripped(visit)]),
        );
        clearTimeout(sheetTimer);
        // Successful sharing releases the batch copies from memory.
        if (saveState) {
          if (choosingVisits) savedWhileChoosing = true;
          shareBatch.forEach((visit) => {
            markSaved(visit, saveState);
            if ((videoStates.get(String(visit.id)) || {}).kind === "multivista") resetVideoState(String(visit.id));
          });
          releaseMemoryCopies(shareBatch);
        } else if (isSheetBlank && saveRunning === saveToken) showText(RUNTIME_DOM_NAMES.saveStatus, "");
        // Prepares the next batch after the current share completes.
        setTimeout(prepareBatch, 500);
        // In Multivista mode, tries recovering unreadable visits before counting those still missing.
        fetchUnreadableFromMultivista().then(() => {
          if (saveState) announceSaved(shareBatch.length);
        });
      } else if (SAVE_MODE === "folder") {
        if (!saveFolder) await pickFolder();
        let savedCount = 0;
        if (await isFolderReady(true))
          for (const visit of queuedVisits) {
            if (!(await writeToFolder(visit))) continue;
            markSaved(visit, "folder");
            savedCount++;
          }
        if (savedCount && choosingVisits) savedWhileChoosing = true;
        if (savedCount || unrecoverableVisits().length) announceSaved(savedCount);
      } else {
        let savedCount = 0;
        for (const visit of queuedVisits) {
          const videoBlob = await videoForExport(visit);
          if (!videoBlob) continue;
          download(videoBlob, videoFileName(visit));
          markSaved(visit, "download");
          savedCount++;
        }
        if (savedCount && choosingVisits) savedWhileChoosing = true;
        if (savedCount || unrecoverableVisits().length) announceSaved(savedCount);
      }
    } catch (error) {
      if (error.name !== "AbortError")
        showText(RUNTIME_DOM_NAMES.saveStatus, "visits.couldnTSave", { e: technicalDetail(error.message || error) });
    } finally {
      if (saveRunning === saveToken) endSave();
      renderVisits();
      updateIfIdle();
    }
  }
  $("save-pending").onclick = savePendingVisits;
}
export function noteSavedWhileChoosing() {
  return (savedWhileChoosing = true);
}
export function removeChosenVisit(item) {
  return chosenVisitIds.delete(item);
}
