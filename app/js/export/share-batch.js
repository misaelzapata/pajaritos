// Batch visit sharing and progress.
import { RUNTIME_DOM_NAMES } from "../core/dom.js";
import { IS_IOS } from "../core/device.js";
import { yieldToPage } from "../core/timing.js";
import { log } from "../core/log.js";
import { showText } from "../i18n/text-bindings.js";
import { storedBlobs, visits } from "../storage/visit-store.js";
import { isRecorderRunning } from "../state/activity.js";
import { repairPlan } from "../video/mp4.js";
import { videoFileName } from "../visits/visit-info.js";
import {
  isAlreadyStripped,
  prepareVideo,
  readyVideo,
  setVideoState,
  videoForExport,
  videoStates,
} from "../visits/stored-video.js";

import { SAVE_MODE, isSafelySaved, markSaved, unrecoverableVisits } from "./saved-state.js";
import { download, isTooBigToShare, shareFiles } from "./share.js";
import { renderVisits } from "../screens/visits-list.js";
import { choosingVisits, noteSavedWhileChoosing, renderSaveButton, visitsToSave } from "../screens/save-button.js";
const memoryCopies = new Map();
// Only the next batch's copies are kept
function pruneMemoryCopies(additionalVisit) {
  const retainedVisitIds = new Set(
    [...nextShareBatch(), additionalVisit].filter(Boolean).map((visit) => String(visit.id)),
  );
  for (const visitId of [...memoryCopies.keys()]) if (!retainedVisitIds.has(visitId)) memoryCopies.delete(visitId);
}
// visit id -> its copy being made (two callers share one reading)
const copiesInProgress = new Map();
export function copyToMemory(visit) {
  const visitId = String(visit.id);
  if (memoryCopies.has(visitId)) return Promise.resolve(memoryCopies.get(visitId));
  if (!copiesInProgress.has(visitId))
    copiesInProgress.set(
      visitId,
      copyToMemoryOnce(visit).finally(() => copiesInProgress.delete(visitId)),
    );
  return copiesInProgress.get(visitId);
}
async function copyToMemoryOnce(visit) {
  const visitId = String(visit.id);
  const videoBlob = readyVideo(visit);
  if (!videoBlob) return null;
  pruneMemoryCopies(visit);
  // stored right, or recorded in this session: shared as it is
  if (shareableBlob(visit)) return shareableBlob(visit);
  // The copy is made from the bytes actually read, checked again (repairPlan): what WebKit reads from a stored Blob can be
  // longer than its size says (a second copy behind it), so only these checked bytes go out.
  try {
    const videoState = videoStates.get(visitId) || {},
      videoBytes = new Uint8Array(await (videoState.kind === "ready" ? videoBlob.slice(0) : videoBlob).arrayBuffer()),
      mp4Plan = /^video\/mp4/.test(videoBlob.type || "video/mp4") ? repairPlan(videoBytes) : null;
    const videoCopy = new Blob(
      mp4Plan ? mp4Plan.map(([startOffset, endOffset]) => videoBytes.subarray(startOffset, endOffset)) : [videoBytes],
      { type: videoBlob.type || "video/mp4" },
    );
    if (visits.includes(visit)) memoryCopies.set(visitId, videoCopy);
    return videoCopy;
  } catch (copyError) {
    // it can't be read after all: it leaves the batch (and in test mode at home it comes from Multivista)
    log("share: could not prepare the video (" + ((copyError && copyError.message) || copyError) + ")");
    if (visits.includes(visit)) {
      setVideoState(visitId, {
        kind: "unreadable",
        error: ((copyError && copyError.name) || "") + ": " + ((copyError && copyError.message) || copyError),
      });
      renderVisits();
    }
    return null;
  }
}
// Current-session and Multivista videos share directly from memory. Other ready videos share as stored;
// repaired videos share only from a detached memory copy. On iOS, copy every stored video into memory because
// Safari reads all files before opening the sheet and can stall on stored Blobs.
export function shareableBlob(visit) {
  const videoState = videoStates.get(String(visit.id)) || {};
  return (
    memoryCopies.get(String(visit.id)) ||
    ((visit.blob && !storedBlobs.has(visit.blob)) ||
    videoState.kind === "multivista" ||
    (videoState.kind === "ready" && !IS_IOS)
      ? readyVideo(visit)
      : null)
  );
}
export function releaseMemoryCopies(recordedVisits) {
  return recordedVisits.forEach((visit) => memoryCopies.delete(String(visit.id)));
}
export async function shareVisit(visit, noticeTarget) {
  const videoBlob = memoryCopies.get(String(visit.id)) || readyVideo(visit);
  // not known to be readable: never shared, never marked saved
  if (!videoBlob) return;
  const saveState = await shareFiles([[videoBlob, videoFileName(visit), isAlreadyStripped(visit)]], noticeTarget);
  releaseMemoryCopies([visit]);
  if (saveState) {
    if (!isSafelySaved(visit)) markSaved(visit, saveState === "photos" ? "shared" : saveState);
    renderVisits();
  }
}
// Prepare videos still being read or fetched before sharing, with progress shown in the notice.
export let batchPreparationRunning = false,
  prepareRequestedAt = 0,
  prepareRetryTimer = 0;
// Share batches are prepared in memory before a tap, when the visits panel opens and after each batch.
// Startup checks the oldest unchecked videos before the background checkStoredVideos scan.
export async function prepareBatch() {
  if (batchPreparationRunning || SAVE_MODE !== "photos") return;
  batchPreparationRunning = true;
  try {
    for (const visit of visitsToSave()
      .reverse()
      .slice(0, 2 * batchLimits()[0])) {
      if (readyVideo(visit) || nextShareBatch().length >= batchLimits()[0]) continue;
      if (isRecorderRunning()) await yieldToPage();
      await prepareVideo(visit);
    }
    for (const visit of nextShareBatch()) {
      if (isRecorderRunning()) await yieldToPage();
      await copyToMemory(visit);
    }
  } finally {
    batchPreparationRunning = false;
    renderSaveButton();
  }
}
// Share-batch file counts and sizes bound memory use and share-sheet payloads.
export const SHARE_BATCH_FILES = 10,
  SHARE_BATCH_BYTES = 40e6;
// Use smaller iOS batches because Safari reads all files before opening the sheet.
// After an unresponsive sheet, limit subsequent batches to one video.
const SHARE_BATCH_FILES_IOS = 5,
  SHARE_BATCH_BYTES_IOS = 25e6;
export let oneFilePerSheet = false;
export function initSharePreferences() {
  try {
    oneFilePerSheet = localStorage.getItem("pajaritos-one-file-per-share") === "1";
  } catch (error) {}
}
const batchLimits = () =>
  oneFilePerSheet
    ? [1, Infinity]
    : IS_IOS
      ? [SHARE_BATCH_FILES_IOS, SHARE_BATCH_BYTES_IOS]
      : [SHARE_BATCH_FILES, SHARE_BATCH_BYTES];
// only videos known to be readable (see checkVideo) go: a video that can't be read is never shared nor marked saved
// oldest first
export function nextShareBatch() {
  const [maxFiles, maxBytes] = batchLimits(),
    readableVisits = visitsToSave()
      .reverse()
      .filter((visit) => readyVideo(visit) && !isTooBigToShare(readyVideo(visit)));
  let fileCount = 0,
    totalBytes = 0;
  while (
    fileCount < readableVisits.length &&
    fileCount < maxFiles &&
    (!fileCount || totalBytes + readyVideo(readableVisits[fileCount]).size <= maxBytes)
  )
    totalBytes += readyVideo(readableVisits[fileCount++]).size;
  return readableVisits.slice(0, fileCount);
}
// Android: the videos to save too big for its share sheet (oldest first). Once no batch is left, the button downloads them.
export function oversizedForAndroid() {
  return SAVE_MODE === "photos"
    ? visitsToSave()
        .reverse()
        .filter((visit) => isTooBigToShare(readyVideo(visit)))
    : [];
}
export async function downloadOversized(recordedVisits) {
  let downloadCount = 0;
  for (const visit of recordedVisits) {
    const videoBlob = await videoForExport(visit);
    if (!videoBlob) continue;
    download(videoBlob, videoFileName(visit));
    markSaved(visit, "download");
    downloadCount++;
  }
  if (downloadCount && choosingVisits) noteSavedWhileChoosing();
  if (downloadCount)
    showText(
      RUNTIME_DOM_NAMES.saveStatus,
      downloadCount === 1
        ? "visits.doneTheVideoWasDownloadedToYourDownloadsFolder"
        : "visits.doneVideosWereDownloadedToYourDownloadsFolder",
      { n: downloadCount },
    );
}
export function announceSaved(savedCount) {
  const pendingCount = visitsToSave().length,
    unrecoverableCount = choosingVisits ? 0 : unrecoverableVisits().length;
  showText(
    RUNTIME_DOM_NAMES.saveStatus,
    [
      !savedCount ? "" : savedCount === 1 ? "visits.done1VideoSaved" : "visits.doneVideosSaved",
      pendingCount === 0
        ? ""
        : choosingVisits
          ? pendingCount === 1
            ? "visits.count1MoreOfTheSelectedToSaveTapThe"
            : "visits.moreOfTheSelectedToSaveTapTheButton"
          : pendingCount === 1
            ? "visits.count1MoreToSaveTapTheButtonAgain"
            : "visits.moreToSaveTapTheButtonAgain",
      unrecoverableCount === 0
        ? ""
        : unrecoverableCount === 1
          ? "visits.oneVideoCouldnTBeReadOnThisPhone"
          : "visits.videosCouldnTBeReadOnThisPhoneThey",
    ].filter(Boolean),
    { n: savedCount, q: pendingCount, m: unrecoverableCount },
  );
}
export function noteBatchPreparationRequestedAt() {
  return (prepareRequestedAt = Date.now());
}
export function replaceBatchPreparationTimer(value) {
  return (prepareRetryTimer = value);
}
export function setOneFilePerSheet() {
  return (oneFilePerSheet = true);
}
