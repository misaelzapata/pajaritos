// Visit uploads to the home Multivista server.
import { readEngineReply } from "../protocol/engine-wire.js";
import { IS_MULTIVISTA } from "../core/env.js";
import { PAGE_VERSION } from "../core/version.js";
import { log } from "../core/log.js";
import { formatDistance, legacyWireClockTime, wireClockTime } from "../i18n/format.js";
import { UPLOADED_IDS_KEY, kvGet, kvSet } from "../storage/database.js";
import {
  changeVisit,
  pendingVisitWrite,
  storeVisit,
  visits,
  visitsLoadPromise,
  wasVisitDeleted,
} from "../storage/visit-store.js";
import { deviceName, multivistaFetch, pairingToken } from "../protocol/multivista.js";
import { trialPoster } from "../recording/privacy-review.js";
import { guardOffUntil } from "../privacy/people-guard.js";
import { dataUrlToBlob, visitName, visitPersonSpecies, visitScoreDetails } from "../visits/visit-info.js";
import { readableVideo } from "../visits/stored-video.js";
import { pendingPhotos } from "../photos/visit-photos.js";
export let uploadFailed = false,
  resendTimer = 0;
const UPLOAD_RETRY_MS = 3000;
const uploadsRunning = new Map();
let reportBacklog = () => {};
export function onBacklogProgress(handler) {
  reportBacklog = handler;
}
let retryPending = false,
  retryListening = false;
const canUpload = () => globalThis.document?.visibilityState !== "hidden" && globalThis.navigator?.onLine !== false;
function listenForUploadRetry() {
  if (retryListening || !IS_MULTIVISTA) return;
  retryListening = true;
  const resume = () => {
    if (IS_MULTIVISTA && retryPending && canUpload()) scheduleUploadRetry(0);
  };
  globalThis.document?.addEventListener?.("visibilitychange", resume);
  globalThis.window?.addEventListener?.("pageshow", resume);
  globalThis.window?.addEventListener?.("online", resume);
}
function scheduleUploadRetry(delay = UPLOAD_RETRY_MS) {
  retryPending = true;
  listenForUploadRetry();
  clearTimeout(resendTimer);
  resendTimer = 0;
  if (!canUpload()) return resendTimer;
  resendTimer = setTimeout(() => {
    resendTimer = 0;
    if (IS_MULTIVISTA && canUpload()) {
      retryPending = false;
      uploadMissingVisits().catch(() => scheduleUploadRetry());
    }
  }, delay);
  resendTimer?.unref?.();
  return resendTimer;
}
function noteUploadFailure(response) {
  uploadFailed = true;
  // A failed request can have committed before its acknowledgement was lost. Inventory decides what to resend.
  if (
    !Number.isFinite(response?.status) ||
    response.status === 408 ||
    response.status === 429 ||
    response.status >= 500
  )
    scheduleUploadRetry();
}
// In diagnostic mode, upload each recorded clip for the Multivista viewer and track acknowledgments to avoid repeats.
export async function uploadVisit(visit, stream = null, endedAt = 0, clip = null) {
  if (!IS_MULTIVISTA || !visit.blob || wasVisitDeleted(visit.id)) return stream?.cancel();
  const id = String(visit.id);
  if (uploadsRunning.has(id)) {
    stream?.cancel();
    return uploadsRunning.get(id);
  }
  const trial = endedAt && clip ? trialPoster(clip) : null;
  const uploading = uploadVisitOnce(visit, stream, endedAt, trial).finally(() => {
    stream?.cancel();
    uploadsRunning.delete(id);
  });
  uploadsRunning.set(id, uploading);
  return uploading;
}
async function uploadVisitOnce(visit, stream, endedAt, trial) {
  if (!IS_MULTIVISTA || !visit.blob) return;
  const early = endedAt && canSendPoster(visit, trial);
  if (endedAt && trial && !trial.poster) log(`visit poster skipped id=${visit.id} reason=no-reviewed-still`);
  if (!early) await pendingVisitWrite(visit);
  if (wasVisitDeleted(visit.id)) return;
  const { score, alternatives } = visitScoreDetails(visit);
  const parameters = new URLSearchParams({
    version: PAGE_VERSION,
    id: visit.id,
    recordedAt: visit.recordedAt,
    fps: visit.fps || "",
    box: visit.birdBox ? JSON.stringify(visit.birdBox) : "",
    deviceName: deviceName,
    speciesName: visitName(visit),
    score,
    alternatives: alternatives.length ? JSON.stringify(alternatives) : "",
    personSpecies: visitPersonSpecies(visit),
    duration: visit.durationSeconds,
    distance: visit.distanceMeters ? (visit.approximateDistance ? "~" : "") + formatDistance(visit.distanceMeters) : "",
    clockTime: wireClockTime(visit.recordedAt),
    rotation: visit.rotationDegrees || 0,
    birdCount: visit.maxBirds || 1,
    freezeMeasure: visit.freezeStats ? JSON.stringify(visit.freezeStats) : "",
    unconfirmed: visit.unconfirmed ? 1 : "",
  });
  if (visit.previousClipId) parameters.set("previousClipId", visit.previousClipId);
  // Only a freshly accepted recording has an end time. Its stills can travel while Chrome
  // finishes the local write and provides the disk-backed video.
  const preview = early ? sendVisitPoster(visit, parameters, endedAt, trial) : null;
  if (early) await pendingVisitWrite(visit);
  // a stored video as it can be read (see checkVideo); one that can't is not sent
  const blob = await readableVideo(visit);
  const sentCover = preview && (await preview);
  if (wasVisitDeleted(visit.id)) return;
  if (
    stream &&
    blob &&
    blob === visit.blob &&
    !visit.confirmation?.pending &&
    (await stream.commit(blob, parameters))
  ) {
    markUploaded(visit.id);
  } else if (blob && !wasVisitDeleted(visit.id)) {
    stream?.cancel();
    const uploadTiming = {};
    const started = performance.now();
    let response;
    try {
      response = await multivistaFetch("_video?" + parameters, {
        method: "POST",
        uploadTiming,
        body: blob,
        headers: { "Content-Type": visit.blob.type || "video/mp4" },
      });
      if (response.ok) markUploaded(visit.id);
      else noteUploadFailure(response);
    } catch (error) {
      noteUploadFailure();
    }
    // These intervals overlap across devices. Only direct mode can observe the browser's queue and Blob reads.
    const { blobMs, stalls, stallMs } = uploadTiming;
    const bodyMs = response?.headers?.get("X-Body-Wait-Ms");
    log(
      `video upload id=${visit.id} bytes=${blob.size} status=${response?.status ?? "lost"} totalMs=${Math.round(performance.now() - started)}` +
        (stalls === undefined ? "" : ` blobMs=${Math.round(blobMs)} stalls=${stalls} stallMs=${Math.round(stallMs)}`) +
        (bodyMs == null ? "" : ` bodyWaitMs=${Number(bodyMs)}`),
    );
  }
  await uploadVisitPhotos(visit, sentCover);
}
// Track acknowledged visit ids in kv while visits remain on this device. Resend missing visits never acknowledged;
// missing acknowledged visits were deleted on the server and return only through requestedIds.
// The first connection can come days after recording. Age alone does not establish receipt.
let uploadedIds = null,
  uploadedIdsLoadPromise = null;
export function loadUploadedIds() {
  return (
    uploadedIdsLoadPromise ||
    (uploadedIdsLoadPromise = (async () => {
      await visitsLoadPromise;
      const stored = await kvGet(UPLOADED_IDS_KEY);
      const loadedIds = new Set(Array.isArray(stored?.ids) ? stored.ids.map(String) : []);
      if (uploadedIds) uploadedIds.forEach((id) => loadedIds.add(id));
      uploadedIds = loadedIds;
      if (!stored) storeUploadedIds();
    })())
  );
}
let uploadedIdsTimer = 0;
function storeUploadedIds() {
  clearTimeout(uploadedIdsTimer);
  uploadedIdsTimer = setTimeout(
    () =>
      loadUploadedIds().then(() => {
        const currentIds = new Set(visits.map((visit) => String(visit.id)));
        kvSet(UPLOADED_IDS_KEY, { ids: [...uploadedIds].filter((id) => currentIds.has(id)) });
      }),
    1000,
  );
}
function markUploaded(id) {
  (uploadedIds || (uploadedIds = new Set())).add(String(id));
  storeUploadedIds();
}
function canSendPoster(visit, trial) {
  return Boolean(
    IS_MULTIVISTA &&
    (trial ? trial.poster : visit.thumb && Date.now() >= guardOffUntil) &&
    !visit.confirmation?.pending &&
    !visit.unconfirmed &&
    new URLSearchParams(location.search).get("posterFirst") !== "0" &&
    pairingToken(),
  );
}

// Neither the poster nor the cover acknowledges the video. A missing feature or slow
// connection must leave the regular upload and its inventory retry available.
async function sendVisitPoster(visit, parameters, endedAt, trial) {
  if (!IS_MULTIVISTA) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const cover = visit.photo || visit.thumb;
    const poster = trial ? trial.poster : dataUrlToBlob(visit.thumb);
    if (poster.type !== "image/jpeg" || !poster.size || poster.size > 256 << 10) return null;
    const response = await multivistaFetch("_poster?" + parameters, {
      method: "POST",
      body: poster,
      signal: controller.signal,
      headers: { "Content-Type": "image/jpeg" },
    });
    if (response.status !== 201) {
      log(`visit poster refused id=${visit.id} status=${response.status}`);
      return null;
    }
    if (wasVisitDeleted(visit.id)) return null;
    log(`visit poster id=${visit.id} bytes=${poster.size} endToPosterMs=${Math.max(0, Date.now() - endedAt)}`);
    // Only the checked crop may go first during a trial. Keep the normal cover with the whole upload.
    if (trial) return null;
    const result = await postVisitPhoto(visit, 1, typeof cover === "string" ? poster : cover, controller.signal);
    return result.ok ? cover : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function postVisitPhoto(visit, number, body, signal) {
  if (!IS_MULTIVISTA) return;
  const parameters = new URLSearchParams({
    id: visit.id,
    deviceName,
    clockTime: wireClockTime(visit.recordedAt),
    recordedAt: visit.recordedAt,
    photoIndex: number,
  });
  return multivistaFetch("_photo?" + parameters, {
    method: "POST",
    body,
    signal,
    headers: { "Content-Type": "image/jpeg" },
  });
}

// the close-up of the bird: the viewer shows it instead of a wide frame of the yard
export async function uploadVisitPhotos(visit, sentCover = null) {
  if (!IS_MULTIVISTA) return;
  await pendingPhotos.get(visit);
  // Upload the cover first (photoIndex=1 clears earlier server photos), then additional photos from photoIndex=2.
  const photos = [{ photo: visit.photo, thumb: visit.thumb }, ...(visit.photos || [])];
  const first = sentCover && sentCover === (visit.photo || visit.thumb) ? 1 : 0;
  for (let photoIndex = first; photoIndex < photos.length; photoIndex++) {
    if (wasVisitDeleted(visit.id)) return;
    const photoBlob = photos[photoIndex].photo || (photos[photoIndex].thumb && dataUrlToBlob(photos[photoIndex].thumb));
    if (!photoBlob) continue;
    try {
      const response = await postVisitPhoto(visit, photoIndex + 1, photoBlob);
      if (!response.ok) noteUploadFailure(response);
    } catch (error) {
      noteUploadFailure();
    }
  }
}
function visitDetailsPath(visit) {
  const { score, alternatives } = visitScoreDetails(visit);
  const parameters = new URLSearchParams({
    id: visit.id,
    deviceName: deviceName,
    clockTime: wireClockTime(visit.recordedAt),
    recordedAt: visit.recordedAt,
    speciesName: visitName(visit),
    score,
    alternatives: alternatives.length ? JSON.stringify(alternatives) : "",
    personSpecies: visitPersonSpecies(visit),
    birdCount: visit.maxBirds || 1,
    unconfirmed: visit.unconfirmed ? 1 : 0,
  });
  return "_details?" + parameters;
}
// A recheck and a manual choice can overlap. Serialize one visit's updates and skip superseded edits.
const detailWrites = new WeakMap();
export async function uploadVisitData(visit) {
  if (!IS_MULTIVISTA || wasVisitDeleted(visit.id)) return;
  const previous = detailWrites.get(visit) || Promise.resolve();
  const writing = previous.then(async () => {
    if (detailWrites.get(visit) !== writing || !IS_MULTIVISTA || wasVisitDeleted(visit.id)) return;
    const path = visitDetailsPath(visit);
    const response = await multivistaFetch(path, { method: "POST" });
    if (!response.ok) return noteUploadFailure(response);
    // The next change can already be saving locally before its upload is queued.
    if (visit.uploadPending && !wasVisitDeleted(visit.id) && path === visitDetailsPath(visit)) {
      changeVisit(visit, "uploadPending", false);
      storeVisit(visit);
    }
  }).catch(() => noteUploadFailure());
  detailWrites.set(visit, writing);
  try {
    await writing;
  } finally {
    if (detailWrites.get(visit) === writing) detailWrites.delete(visit);
  }
}
// visits the server doesn't have yet (recorded by an older page, while it was down, or cut off): oldest first, one at a
// time; one run at a time (a second call while one runs makes it look again at the end)
let missingUploadRunning = false,
  missingUploadAgain = false;
export async function uploadMissingVisits() {
  if (!IS_MULTIVISTA) return;
  if (!canUpload()) {
    scheduleUploadRetry();
    return;
  }
  if (missingUploadRunning) {
    missingUploadAgain = true;
    return;
  }
  missingUploadRunning = true;
  try {
    do {
      missingUploadAgain = false;
      // A second tab must read the inventory after the first finishes its transfers.
      if (globalThis.navigator?.locks)
        await navigator.locks.request("pajaritos-visit-backlog", uploadMissingVisitsOnce);
      else await uploadMissingVisitsOnce();
    } while (missingUploadAgain);
  } finally {
    missingUploadRunning = false;
  }
}
async function uploadMissingVisitsOnce() {
  if (!IS_MULTIVISTA) return;
  let inventory;
  try {
    const response = await multivistaFetch("_inventory?deviceName=" + encodeURIComponent(deviceName), {
      cache: "no-store",
    });
    if (!response.ok) throw response;
    inventory = await readEngineReply(response);
  } catch (error) {
    noteUploadFailure(error);
    return;
  }
  await loadUploadedIds();
  const serverIds = new Set((inventory.ids || []).map(String));
  // Only visits retained on this phone need acknowledgements. Persist the whole inventory once.
  const acknowledged = uploadedIds.size;
  for (const visit of visits) {
    const id = String(visit.id);
    if (serverIds.has(id)) uploadedIds.add(id);
  }
  if (uploadedIds.size !== acknowledged) storeUploadedIds();
  // a clock time alone matches only the server's old records without an id (two visits on different days can share one)
  const legacyTimes = new Set(inventory.legacyClockTimes || inventory.clockTimes),
    cutoffAt = Date.now() - 2 * 86400e3,
    missingPhotoIds = new Set(inventory.missingPhotoIds || []);
  // a visit with no photo on the server, or fewer photos than it has here (sent before visits kept several)
  const photoCounts = inventory.photoCounts || {};
  for (const visit of visits)
    if (
      missingPhotoIds.has(String(visit.id)) ||
      missingPhotoIds.has(wireClockTime(visit.recordedAt)) ||
      missingPhotoIds.has(legacyWireClockTime(visit.recordedAt)) ||
      (visit.photos &&
        visit.photos.length &&
        String(visit.id) in photoCounts &&
        photoCounts[String(visit.id)] < 1 + visit.photos.length)
    )
      await uploadVisitPhotos(visit);
  // the last 2 days, any older visit Multivista trimmed and asks back by its id, and any older one it never had
  const requestedIds = new Set((inventory.requestedIds || []).map(String));
  const missingVisits = visits
    .filter((visit) => {
      const id = String(visit.id);
      if (!visit.blob || serverIds.has(id)) return false;
      // A trimmed visit or a poster waiting for video has an exact id, even if a legacy clock matches.
      if (requestedIds.has(id)) return true;
      return (
        (visit.recordedAt > cutoffAt || !uploadedIds.has(id)) &&
        !legacyTimes.has(wireClockTime(visit.recordedAt)) &&
        !legacyTimes.has(legacyWireClockTime(visit.recordedAt))
      );
    })
    .sort((firstVisit, secondVisit) => firstVisit.recordedAt - secondVisit.recordedAt);
  if (missingVisits.length) log(`uploading ${missingVisits.length} earlier visits to Multivista`);
  try {
    for (const [index, visit] of missingVisits.entries()) {
      if (!canUpload()) {
        scheduleUploadRetry();
        return;
      }
      reportBacklog(missingVisits.length - index);
      await uploadVisit(visit);
    }
  } finally {
    reportBacklog(0);
  }
  for (const visit of visits)
    if (visit.uploadPending && visit.recordedAt > cutoffAt && !missingVisits.includes(visit))
      await uploadVisitData(visit);
}
export function replaceResendTimer() {
  return scheduleUploadRetry();
}
export function replaceUploadFailed() {
  return (uploadFailed = false);
}
