// Saved visit state and export bookkeeping.
import { IS_MULTIVISTA } from "../core/env.js";
import { IS_MOBILE } from "../core/device.js";
import { changeVisit, storeVisit, visits } from "../storage/visit-store.js";
import { isVisitListed } from "../visits/visit-info.js";
import { videoStates } from "../visits/stored-video.js";
import { isVisitUnsaved, removeChosenVisit } from "../screens/save-button.js";
export let SAVE_MODE;
export function initSaveMode() {
  SAVE_MODE = IS_MOBILE ? "photos" : "showDirectoryPicker" in window ? "folder" : "downloads";
}
// True during folder writes or downloads, or the batch share request time. A share request stops blocking
// after its timeout; see shareFiles.
export let saveRunning = false;
export function isSharingToGallery() {
  return typeof saveRunning === "number" && Date.now() - saveRunning < 30000;
}
// older clips (field missing) aren't auto-saved
export function needsSaving(visit) {
  return visit.saved === false || visit.saved === "shared";
}
// A visit whose video can't go out: lost (unreadable here, and Multivista doesn't have it), or unreadable here with no
// Multivista to ask (outside test mode) or none answering. It is not pending: no button, no badge for it (its card says
// why); a visit opened again asks Multivista again.
export function isUnrecoverable(visit) {
  const videoState = videoStates.get(String(visit.id)) || {};
  return (
    videoState.kind === "missing" ||
    (videoState.kind === "unreadable" && (!IS_MULTIVISTA || !!videoState.checkedServer))
  );
}
// Export selected visits while choosing, otherwise all unsaved visits. Preserve newest-first visits order;
// batches reverse it to send the oldest first.
export function pendingVisits() {
  return visits.filter(isVisitUnsaved);
}
export function unrecoverableVisits() {
  return visits.filter((visit) => isVisitListed(visit) && needsSaving(visit) && isUnrecoverable(visit));
}
// Folder writes and explicit photo-library sharing confirm an external copy. Downloads can be blocked or cancelled
// without notification, so saved remains download; saved-visit deletion asks about those separately.
export function isSafelySaved(visit) {
  return !!visit.saved && visit.saved !== "shared" && visit.saved !== "download";
}
export function isDownloaded(visit) {
  return visit.saved === "download";
}
// Remove exported visits from the selection.
export function markSaved(visit, saveState) {
  changeVisit(visit, "saved", saveState);
  removeChosenVisit(String(visit.id));
  storeVisit(visit);
}
export function beginSave(value) {
  return (saveRunning = value);
}
export function endSave() {
  return (saveRunning = false);
}
