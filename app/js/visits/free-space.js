// Storage usage and free-space recovery.
import { msg } from "../i18n/i18n.js";
import { battery } from "../core/device.js";
import { log } from "../core/log.js";
import { showStatus } from "../ui/status.js";
import {
  deleteStoredVisit,
  removeVisitFromList,
  retryMemoryOnly,
  visits,
  writeFailedUntil,
} from "../storage/visit-store.js";

import { recording, watching } from "../state/activity.js";
import { SAVE_MODE } from "../export/saved-state.js";
import { finishVisit, outOfSpace, setOutOfSpace } from "../recording/recorder.js";
import { renderVisits } from "../screens/visits-list.js";
let batteryNoticeAt = 0;
// The reserve holds a whole part of a visit (PART_BYTES) and the 30 s between two checks at the highest bitrate
// (recording/bitrate.js), so a visit that starts above it can be stored whole.
const MIN_FREE_BYTES = 400e6,
  OK_FREE_BYTES = 800e6;
let spaceCheckRunning = false,
  lowSpaceNoticeAt = 0;
function visitBytes(visit) {
  const files = new Set([visit.blob, visit.photo]);
  for (const photo of visit.photos || []) files.add(photo.photo);
  for (const extra of visit.extras || []) files.add(extra.photo);
  let bytes = 0;
  for (const file of files) bytes += file?.size || 0;
  return bytes;
}
// observing on a battery that runs out: say so in time (once every 10 minutes)
function checkBattery() {
  if (!battery || !watching || battery.charging || battery.level > 0.2 || Date.now() - batteryNoticeAt < 600e3) return;
  batteryNoticeAt = Date.now();
  showStatus(msg("status.batteryIsLowPlugInTheDeviceSoIt", { n: Math.round(battery.level * 100) }));
  log(`low battery: ${Math.round(battery.level * 100)} %, not charging`);
}
// Low storage deletes only the oldest visits already written to the selected folder; otherwise it warns.
// Recording pauses only after a write fails and space remains insufficient.
export async function makeSpaceForRecording() {
  checkBattery();
  if (spaceCheckRunning) return !outOfSpace;
  spaceCheckRunning = true;
  try {
    let freeBytes = Infinity;
    try {
      const storageEstimate = await navigator.storage.estimate();
      if (storageEstimate.quota) freeBytes = storageEstimate.quota - storageEstimate.usage;
    } catch (caughtError) {}
    // a save failed recently: the estimate is not to be trusted
    const hasRecentStoreFailure = Date.now() < writeFailedUntil;
    if (hasRecentStoreFailure) freeBytes = Math.min(freeBytes, 0);
    let deletedVisitCount = 0;
    if (freeBytes < MIN_FREE_BYTES) {
      // only visits really written to the chosen folder: a share sheet (WhatsApp...) or a download is no proof of a copy
      for (const visit of visits
        .filter((candidateVisit) => candidateVisit.saved === "folder")
        .sort((firstVisit, secondVisit) => firstVisit.recordedAt - secondVisit.recordedAt)) {
        if (freeBytes >= OK_FREE_BYTES) break;
        freeBytes += visitBytes(visit);
        removeVisitFromList(visits.indexOf(visit));
        deleteStoredVisit(visit.id);
        deletedVisitCount++;
      }
      if (deletedVisitCount) renderVisits();
    }
    // phones' estimates can be wrong, so a low estimate only warns; recording stops only when a save really failed
    const isStorageFull = hasRecentStoreFailure && freeBytes < MIN_FREE_BYTES;
    const spaceNoticeText =
      SAVE_MODE === "folder" ? "status.saveYourVideosInVisits" : "status.saveYourVideosInVisitsAndDeleteThemFrom";
    if (isStorageFull) showStatus("status.noMoreSpaceToKeepRecording", { x: msg(spaceNoticeText) });
    else if (deletedVisitCount)
      showStatus(
        deletedVisitCount > 1
          ? msg("status.madeRoomIDeletedTheOldestVideosThatWere", { n: deletedVisitCount })
          : "status.madeRoomIDeletedTheOldestVideoWhichWas",
      );
    else if (freeBytes < MIN_FREE_BYTES && Date.now() - lowSpaceNoticeAt > 600e3) {
      lowSpaceNoticeAt = Date.now();
      showStatus("status.thisDeviceIsRunningOutOfSpace", { x: msg(spaceNoticeText) });
    }
    log(
      `space: ${isFinite(freeBytes) ? Math.round(freeBytes / 1e6) + " MB free" : "unknown"}${
        hasRecentStoreFailure ? " (a store failed)" : ""
      }${isStorageFull ? " → NOT RECORDING" : ""}`,
    );
    if (isStorageFull && recording) finishVisit();
    if (!isStorageFull) retryMemoryOnly();
    setOutOfSpace(isStorageFull);
    return !isStorageFull;
  } finally {
    spaceCheckRunning = false;
  }
}
