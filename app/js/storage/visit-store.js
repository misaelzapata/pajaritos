// Visit persistence and stored visit access.
import { IS_IOS, USER_AGENT } from "../core/device.js";
import { log } from "../core/log.js";
import { VIDEO_CHECK_PREFIX, database, databaseOpened } from "./database.js";
import {
  OLDER_VIDEO_CHECK_PREFIX,
  OLDER_VISIT_CHANGE_PREFIX,
  STORAGE_SCHEMA_VERSION,
  currentVisit,
  readValuesOutdated,
} from "./data-migration.js";
import { resetVideoState } from "../visits/stored-video.js";
import { makeSpaceForRecording } from "../visits/free-space.js";
import { renderVisits } from "../screens/visits-list.js";
import { updateIfIdle } from "../shell/update.js";
import { reportRecordingRetry } from "../watch/camera-changes.js";
// Stored visit records live in the clips object store.
export const visits = [];
export const storedBlobs = new WeakSet();
export let resolveVisitsLoad = null;
export let visitsLoadPromise;
export function initVisitsLoadPromise() {
  visitsLoadPromise = new Promise((resolve) => {
    resolveVisitsLoad = resolve;
  });
}
// "reading" until the start-up read of the stored visits has put them in the list, "read" after, "failed" when that
// read did not complete. Visitas shows a loading line or a retry instead of an empty list meanwhile.
export let storedVisitsRead = "reading";
export function setStoredVisitsRead(state) {
  storedVisitsRead = state;
}
export let writeFailedUntil = 0;
// Visits deleted in this session: a save still running for one of them (to a folder, the idle re-check, its new name for
// Multivista) must not put its record back, so writeVisit skips them.
const deletedIds = new Set();
export function wasVisitDeleted(id) {
  return deletedIds.has(String(id));
}
// Visits whose write failed (the device full): they exist only in memory until a write works. Their card says so, an
// automatic update waits for them, and the write is tried again when room is made (makeSpaceForRecording, a deleted visit).
export const memoryOnlyIds = new Set();
let lastMemoryRetryAt = 0;
export function retryMemoryOnly() {
  if (!memoryOnlyIds.size || Date.now() - lastMemoryRetryAt < 60000) return;
  lastMemoryRetryAt = Date.now();
  for (const visit of visits)
    if (memoryOnlyIds.has(String(visit.id)))
      storeVisit(visit).then((writeResult) => {
        if (writeResult !== false && !wasVisitDeleted(visit.id)) {
          renderVisits();
          updateIfIdle();
        }
      });
}
// Rewriting a stored Blob can invalidate its backing file in WebKit and make later writes fail with UnknownError.
// Write each video once to clips; store later metadata in kv under visit-change:<id>. loadStoredVisits overlays it.
// Copy stored photos into memory before rewriting metadata to preserve their backing files.
// If a photo cannot be read, omit it and retain its thumbnail.
// visits whose record (with its video) is in `clips`
const storedIds = new Set();
const initialWrites = new WeakMap();
export function pendingVisitWrite(visit) {
  return initialWrites.get(visit);
}
const CHANGE_PREFIX = "visit-change:";
const photosOf = (visit) =>
  [visit, ...(visit.photos || []), ...(visit.extras || [])].filter((photo) => photo && photo.photo instanceof Blob);
async function copyPhotosToMemory(visit) {
  for (const photo of photosOf(visit)) {
    // A recheck can replace the cover while the database reads the previous one.
    while (storedBlobs.has(photo.photo)) {
      const original = photo.photo;
      try {
        const bytes = await original.arrayBuffer();
        if (photo.photo === original) photo.photo = new Blob([bytes], { type: original.type || "image/jpeg" });
      } catch (error) {
        if (photo.photo === original) photo.photo = undefined;
      }
    }
  }
}
async function writeVisit(visit, write) {
  if (!database) await databaseOpened();
  return new Promise((resolve) => {
    try {
      if (wasVisitDeleted(visit.id)) return resolve();
      if (!database) return resolve(false);
      const transaction = database.transaction(["clips", "kv"], "readwrite");
      write(transaction);
      transaction.oncomplete = () => {
        // A visit edit can persist the clip before the scheduled retry runs.
        const recovered = memoryOnlyIds.delete(String(visit.id));
        resolve();
        if (recovered) reportRecordingRetry(visit.id);
      };
      transaction.onabort = () => {
        resolve(false);
        log("could not store in the app: " + (transaction.error && transaction.error.name));
        if (transaction.error && transaction.error.name === "QuotaExceededError") {
          writeFailedUntil = Date.now() + 5 * 60e3;
          makeSpaceForRecording();
        }
      };
    } catch (error) {
      resolve(false);
    }
  });
}
// Chromium returns a file-backed video after the write commits. Keep the original on a failed read.
// WebKit needs the original bytes because reading persisted recordings can return duplicate fragments.
async function usePersistedVideo(visit, originalVideo) {
  if (IS_IOS || !/\b(?:Chrome|Chromium|HeadlessChrome)\//.test(USER_AGENT) || !(originalVideo instanceof Blob)) return;
  const persistedVideo = await new Promise((resolve) => {
    try {
      const request = database.transaction("clips").objectStore("clips").get(visit.id);
      request.onsuccess = () => resolve(request.result?.blob);
      request.onerror = () => resolve(null);
    } catch (error) {
      resolve(null);
    }
  });
  if (
    !wasVisitDeleted(visit.id) &&
    visit.blob === originalVideo &&
    persistedVideo instanceof Blob &&
    persistedVideo.size === originalVideo.size &&
    persistedVideo.type === originalVideo.type
  ) {
    // A video written this session is already known to be readable.
    visit.blob = persistedVideo;
  }
}
async function writeInitialVisit(visit, id) {
  const originalVideo = visit.blob;
  const writeResult = await writeVisit(visit, (transaction) => transaction.objectStore("clips").put(visit));
  if (writeResult !== false && database && !wasVisitDeleted(id)) {
    storedIds.add(id);
    await usePersistedVideo(visit, originalVideo);
  }
  return writeResult;
}
// false: not saved
export async function storeVisit(visit) {
  visit.storageSchemaVersion = STORAGE_SCHEMA_VERSION;
  const id = String(visit.id);
  const pending = pendingVisitWrite(visit);
  if (pending) {
    await pending;
    return storeVisit(visit);
  }
  // The first write stores the whole visit with its video. Later writes store only the changed fields.
  if (!storedIds.has(id)) {
    const writing = writeInitialVisit(visit, id).finally(() => initialWrites.delete(visit));
    initialWrites.set(visit, writing);
    return writing;
  }
  await copyPhotosToMemory(visit);
  const { blob, ...fields } = visit;
  return writeVisit(visit, (transaction) => transaction.objectStore("kv").put(fields, CHANGE_PREFIX + id));
}
// A changed video (repairOldRotations) replaces the whole record and removes its visit-change: overlay.
// Copy stored photos into memory first because rewriting the record invalidates their backing files.
export async function rewriteVisitWithVideo(visit) {
  await copyPhotosToMemory(visit);
  const writeResult = await writeVisit(visit, (transaction) => {
    transaction.objectStore("clips").put(visit);
    transaction.objectStore("kv").delete(CHANGE_PREFIX + visit.id);
  });
  if (writeResult !== false && database) storedIds.add(String(visit.id));
  return writeResult;
}
export function deleteStoredVisit(id) {
  deletedIds.add(String(id));
  memoryOnlyIds.delete(String(id));
  resetVideoState(String(id));
  try {
    if (database) {
      const transaction = database.transaction(["clips", "kv"], "readwrite");
      transaction.objectStore("clips").delete(id);
      // An interrupted migration may still have a second copy of the cover under its older key.
      const metadata = transaction.objectStore("kv");
      for (const prefix of [CHANGE_PREFIX, OLDER_VISIT_CHANGE_PREFIX, VIDEO_CHECK_PREFIX, OLDER_VIDEO_CHECK_PREFIX])
        metadata.delete(prefix + id);
    }
    writeFailedUntil = 0;
  } catch (error) {}
  if (memoryOnlyIds.size) {
    lastMemoryRetryAt = 0;
    setTimeout(retryMemoryOnly, 1000);
  }
}
// Overlay each record with its visit-change: metadata (an earlier version's change lies under the newer one) and track
// every Blob read from the database.
function overlayChanges(storedVisits, changeValues) {
  const changesById = new Map();
  for (const change of changeValues.map(currentVisit))
    if (change && change.id != null)
      changesById.set(String(change.id), Object.assign(changesById.get(String(change.id)) || {}, change));
  for (const visit of storedVisits) {
    storedIds.add(String(visit.id));
    if (visit.blob instanceof Blob) storedBlobs.add(visit.blob);
    for (const photo of photosOf(visit)) storedBlobs.add(photo.photo);
    const change = changesById.get(String(visit.id));
    if (!change) continue;
    changesById.delete(String(visit.id));
    delete change.blob;
    Object.assign(visit, change);
    for (const photo of photosOf(visit)) storedBlobs.add(photo.photo);
  }
  // Changes left over belong to deleted visits.
  if (changesById.size)
    try {
      const cleanupTransaction = database.transaction("kv", "readwrite");
      for (const id of changesById.keys()) cleanupTransaction.objectStore("kv").delete(CHANGE_PREFIX + id);
    } catch (error) {}
  return storedVisits;
}
// Reads every stored visit in one snapshot. What the data migration left for a later start is read in the current
// schema. Resolves { visits, needsMigration, failed }: needsMigration when a value written by an earlier version is
// still old (the start-up skipped that scan), failed when the read did not complete and can be tried again.
export function loadStoredVisits() {
  return new Promise((resolve) => {
    if (!database) return resolve({ visits: [], needsMigration: false, failed: false });
    try {
      const transaction = database.transaction(["clips", "kv"]),
        values = transaction.objectStore("kv"),
        prefixRange = (prefix) => IDBKeyRange.bound(prefix, prefix + "\uffff");
      const read = { records: [], changes: [], olderChanges: [], keys: [], videoChecks: [] };
      const readInto = (name, request) => {
        request.onsuccess = () => {
          read[name] = request.result || [];
        };
      };
      readInto("records", transaction.objectStore("clips").getAll());
      readInto("changes", values.getAll(prefixRange(CHANGE_PREFIX)));
      readInto("olderChanges", values.getAll(prefixRange(OLDER_VISIT_CHANGE_PREFIX)));
      readInto("keys", values.getAllKeys());
      readInto("videoChecks", values.getAll(prefixRange(VIDEO_CHECK_PREFIX)));
      transaction.oncomplete = () => {
        const needsMigration = readValuesOutdated(read);
        const storedVisits = overlayChanges(read.records.map(currentVisit), [...read.olderChanges, ...read.changes]);
        resolve({ visits: storedVisits, needsMigration, failed: false });
      };
      transaction.onabort = () => resolve({ visits: [], needsMigration: false, failed: true });
    } catch (error) {
      resolve({ visits: [], needsMigration: false, failed: true });
    }
  });
}
export function addVisit(item) {
  return visits.unshift(item);
}
export function appendLoadedVisit(item) {
  return visits.push(item);
}
// The camera may have completed or deleted a visit during the initial read. Keep the live
// object and its Blob when a snapshot carries the same ID (including legacy numeric IDs).
export function mergeLoadedVisits(stored) {
  const existing = new Set(visits.map((visit) => String(visit.id)));
  stored.sort((a, b) => b.recordedAt - a.recordedAt);
  for (const visit of stored) {
    const id = String(visit.id);
    if (existing.has(id) || wasVisitDeleted(id)) continue;
    existing.add(id);
    appendLoadedVisit(visit);
  }
}
export function changeVisit(target, field, value) {
  return (target[field] = value);
}
export function changeVisitFields(item, item2) {
  return Object.assign(item, item2);
}
export function clearVisitList() {
  return (visits.length = 0);
}
export function markMemoryOnly(item) {
  return memoryOnlyIds.add(item);
}
export function removeVisitFromList(item) {
  return visits.splice(item, 1);
}
