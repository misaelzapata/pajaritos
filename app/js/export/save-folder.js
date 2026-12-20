// Folder selection and visit file output.
import { $ } from "../core/dom.js";
import { t, technicalDetail } from "../i18n/i18n.js";
import { showStatus } from "../ui/status.js";
import { kvSet } from "../storage/database.js";
import { dateStamp, videoFileName, visitPhotos } from "../visits/visit-info.js";
import { videoForExport } from "../visits/stored-video.js";
import { SAVE_MODE, beginSave, endSave, markSaved, pendingVisits, saveRunning } from "./saved-state.js";
import { download } from "./share.js";
import { renderVisits } from "../screens/visits-list.js";
import { renderAutoSave } from "../screens/save-button.js";
import { updateIfIdle } from "../shell/update.js";
export let saveFolder = null;
export async function isFolderReady(canRequestPermission) {
  if (!saveFolder) return false;
  try {
    let permissionState = await saveFolder.queryPermission({ mode: "readwrite" });
    if (permissionState !== "granted" && canRequestPermission)
      permissionState = await saveFolder.requestPermission({ mode: "readwrite" });
    return permissionState === "granted";
  } catch (error) {
    return false;
  }
}
// A folder copy permits later deletion from the app. Existing names may belong to other visits.
let pendingReservation = null;
function reserveFile(folder, name) {
  const reserve = async () => {
    const dot = name.lastIndexOf(".");
    for (let number = 1; ; number++) {
      const candidate = number === 1 ? name : name.slice(0, dot) + " (" + number + ")" + name.slice(dot);
      try {
        await folder.getFileHandle(candidate);
      } catch (error) {
        if (error.name === "TypeMismatchError") continue;
        if (error.name !== "NotFoundError") throw error;
        return folder.getFileHandle(candidate, { create: true });
      }
    }
  };
  // Serialize name selection across tabs where possible. The file itself reserves the name during the write.
  if (navigator.locks) return navigator.locks.request("pajaritos-visit-file", reserve);
  const reservation = pendingReservation ? pendingReservation.then(reserve) : reserve();
  pendingReservation = reservation.then(
    () => {},
    () => {},
  );
  return reservation;
}
async function writeFile(folder, name, blob) {
  const writable = await (await reserveFile(folder, name)).createWritable();
  try {
    await writable.write(blob);
    await writable.close();
  } catch (error) {
    try {
      await writable.abort();
    } catch {}
    throw error;
  }
}
export async function writeToFolder(visit) {
  const folder = saveFolder;
  const videoBlob = await videoForExport(visit);
  if (!videoBlob) return false;
  const dayFolder = await folder.getDirectoryHandle(dateStamp(visit.recordedAt), { create: true });
  await writeFile(dayFolder, videoFileName(visit), videoBlob);
  for (const photo of visitPhotos(visit)) if (photo.photo) await writeFile(dayFolder, photo.fileName, photo.photo);
  return true;
}
export async function pickFolder() {
  saveFolder = await window.showDirectoryPicker({ id: "pajaritos", mode: "readwrite", startIn: "videos" });
  kvSet("save-folder", saveFolder);
  renderAutoSave();
}
export async function autoSaveVisit(visit) {
  if (!$("setting-auto-save").checked || saveRunning) return;
  if (SAVE_MODE === "folder" && (await isFolderReady(false))) {
    try {
      if (!(await writeToFolder(visit))) throw new Error(t("visits.theVideoCanTBeRead"));
      markSaved(visit, "folder");
    } catch (error) {
      showStatus("visits.couldnTSaveToTheFolder", { e: technicalDetail(error.message || error) });
    }
  } else if (SAVE_MODE === "downloads") {
    const videoBlob = await videoForExport(visit);
    if (!videoBlob) return;
    download(videoBlob, videoFileName(visit));
    markSaved(visit, "download");
  } else
    // nothing was saved: storeRecordingOnce just drew the list
    return;
  renderVisits();
}
// Saves what's queued without asking for anything (used at startup and when auto-save is switched on).
export async function flushPendingIfAllowed() {
  if (
    !$("setting-auto-save").checked ||
    saveRunning ||
    SAVE_MODE !== "folder" ||
    !pendingVisits().length ||
    !(await isFolderReady(false))
  )
    return;
  beginSave(true);
  try {
    for (const visit of pendingVisits()) {
      if (!(await writeToFolder(visit))) continue;
      markSaved(visit, "folder");
    }
  } catch (error) {
    showStatus("visits.couldnTSaveToTheFolder", { e: technicalDetail(error.message || error) });
  } finally {
    endSave();
    renderVisits();
    updateIfIdle();
  }
}
export function initSaveFolderButton() {
  $("pick-folder").onclick = async () => {
    try {
      await pickFolder();
      if (await isFolderReady(true)) await flushPendingIfAllowed();
    } catch (error) {
      if (error.name !== "AbortError")
        showStatus("visits.couldnTUseTheFolder", { e: technicalDetail(error.message || error) });
    }
  };
}
export function adoptSaveFolder(value) {
  return (saveFolder = value);
}
