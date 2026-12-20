// Storage schema migration at application startup.
import { FINDER_CACHE, OLDER_FINDER_CACHE } from "./finder-cache.js";
export const STORAGE_SCHEMA_VERSION = 1;
const visitFields = {
  fecha: "recordedAt",
  dur: "durationSeconds",
  foto: "photo",
  fotos: "photos",
  conf: "confidence",
  especie: "species",
  otras: "otherSpecies",
  fotoNombre: "photoName",
  distancia: "distanceMeters",
  distanciaAprox: "approximateDistance",
  maxAves: "maxBirds",
  caja: "birdBox",
  giro: "rotationDegrees",
  giroBien: "rotationFixed",
  guardado: "saved",
  limpio: "metadataStripped",
  congelado: "freezeStats",
  revisada: "recheckedAt",
  contada: "countedAt",
  dudosa: "uncertainBird",
  confirmada: "confirmed",
  datosPendientes: "uploadPending",
  fotoAves: "photoBirds",
  fotoEspecies: "photoSpecies",
  avesFotos: "birdsInPhotos",
  avesVideo: "birdsInVideo",
};
const photoFields = { foto: "photo", calidad: "quality", aves: "birds", especies: "species" };
const speciesFields = { conf: "confidence", seguro: "sure", ninguna: "none", deFotos: "fromPhotos" };
const freezeFields = {
  llegadaMs: "arrivalGapMs",
  fuera150: "outsideArrival150Count",
  huecos: "gaps",
  fuente: "source",
  tareas: "longTaskCount",
  tareaMax: "longTaskMaxMs",
  camara: "cameraFrames",
  dur: "duration",
  grab: "recorderEvents",
};
const cameraFrameFields = { entregados: "delivered" };
const settingFields = {
  arg: "argentinaOnly",
  auto: "autoSave",
  buscador: "finderId",
  camara: "cameraId",
  completa: "fullScreenWhileWatching",
  conDatos: "keepMetadata",
  conf: "minScore",
  debug: "showBoxes",
  especie: "nameSpecies",
  idioma: "language",
  ini: "startDelaySeconds",
  lenta: "slowMotion",
  mascotas: "skipPets",
  max: "maxVisitSeconds",
  modeloEsp: "speciesModelId",
  nitida: "sharpPhotos",
  post: "postrollSeconds",
  revisarFin: "checkAtEnd",
  sens: "motionSensitivity",
  soloZona: "zoneOnly",
  tema: "theme",
  zonas: "zones",
  zona: "zone",
  posZona: "zoneOrientation",
  ignoradas: "ignoredSpots",
  noAves: "notBirdSpots",
};
const localStorageKeys = {
  pajaritos: "pajaritos-settings",
  "pajaritos-4k-iphone": "pajaritos-iphone-4k-enabled",
  "pajaritos-4k-iphone-no": "pajaritos-iphone-4k-disabled",
  "pajaritos-aparato": "pajaritos-device",
  "pajaritos-vigia": "pajaritos-throttle",
  "pajaritos-historial": "pajaritos-history",
  "pajaritos-vel": "pajaritos-finder-speeds",
  "pajaritos-uno-por-hoja": "pajaritos-one-file-per-share",
  "pajaritos-ordenes": "pajaritos-commands",
  "pajaritos-reanudar": "pajaritos-resume",
  "pajaritos-sin-instalar": "pajaritos-install-dismissed",
  "pajaritos-tutorial": "pajaritos-tour",
  "pajaritos-visto": "pajaritos-seen-version",
};
const kvKeys = { carpeta: "save-folder", "multivista-tuvo": "multivista-uploaded" };
export const OLDER_VISIT_CHANGE_PREFIX = "cambio:";
export const OLDER_VIDEO_CHECK_PREFIX = "revision:";
const kvPrefixes = { [OLDER_VISIT_CHANGE_PREFIX]: "visit-change:", [OLDER_VIDEO_CHECK_PREFIX]: "video-check:" };
const videoCheckFields = { tam: "sizeBytes" };
const throttleFields = { limpias: "cleanVisits" };
const cacheNames = { "pajaritos-archivos": "pajaritos-files", [OLDER_FINDER_CACHE]: FINDER_CACHE };
const finderIds = { basico: "basic", liviano: "lightweight", afinado: "tuned", medio: "medium", preciso: "precise" };
const savedValues = { compartido: "shared", descarga: "download", carpeta: "folder", fotos: "photos" };
const themeValues = { claro: "light", oscuro: "dark" };
const orientationValues = { v: "portrait", h: "landscape" };
const freezeSourceValues = { nada: "none", vivo: "preview" };
const commandNames = { olvidar: "forgetMarks", actualizar: "update" };
// Earlier visits stored Spanish recorder event names; aliases also read already-migrated records without rewriting them.
const recorderEventValues = { nuevo: "new", suelto: "released" };

export function normalizeRecorderEvent(value) {
  return enumValue(value, recorderEventValues);
}
function isObject(value) {
  return value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;
}
function mergeFields(older, newer) {
  if (!isObject(older) || !isObject(newer)) return newer;
  const result = { ...older, ...newer };
  for (const key of Object.keys(older))
    if (Object.hasOwn(newer, key)) result[key] = mergeFields(older[key], newer[key]);
  return result;
}
function renameFields(value, names) {
  if (!isObject(value)) return value;
  const result = { ...value };
  for (const [oldName, newName] of Object.entries(names)) {
    if (!Object.hasOwn(result, oldName)) continue;
    result[newName] = Object.hasOwn(result, newName) ? mergeFields(result[oldName], result[newName]) : result[oldName];
    delete result[oldName];
  }
  return result;
}
function enumValue(value, names) {
  return Object.hasOwn(names, value) ? names[value] : value;
}
function migrateSpecies(value) {
  return renameFields(value, speciesFields);
}
function migratePhoto(value) {
  const photo = renameFields(renameFields(value, photoFields), speciesFields);
  if (!isObject(photo)) return photo;
  if (Array.isArray(photo.species)) photo.species = photo.species.map(migrateSpecies);
  return photo;
}
function migrateFreeze(value) {
  const stats = renameFields(value, freezeFields);
  if (!isObject(stats)) return stats;
  if (Object.hasOwn(stats, "source")) stats.source = enumValue(stats.source, freezeSourceValues);
  if (stats.cameraFrames) stats.cameraFrames = renameFields(stats.cameraFrames, cameraFrameFields);
  if (Array.isArray(stats.recorderEvents))
    stats.recorderEvents = stats.recorderEvents.map((event) =>
      Array.isArray(event) ? event.map((value, index) => (index === 1 ? normalizeRecorderEvent(value) : value)) : event,
    );
  return stats;
}
export function migrateVisit(record) {
  const visit = renameFields(record, visitFields);
  if (!isObject(visit)) return visit;
  if (visit.species) visit.species = migrateSpecies(visit.species);
  if (visit.birdBox) {
    visit.birdBox = renameFields(visit.birdBox, { pos: "orientation" });
    if (Object.hasOwn(visit.birdBox, "orientation"))
      visit.birdBox.orientation = enumValue(visit.birdBox.orientation, orientationValues);
  }
  for (const key of ["otherSpecies", "photoSpecies"])
    if (Array.isArray(visit[key])) visit[key] = visit[key].map(migrateSpecies);
  for (const key of ["photos", "extras"]) if (Array.isArray(visit[key])) visit[key] = visit[key].map(migratePhoto);
  if (visit.freezeStats) visit.freezeStats = migrateFreeze(visit.freezeStats);
  if (Object.hasOwn(visit, "saved")) visit.saved = enumValue(visit.saved, savedValues);
  visit.storageSchemaVersion = STORAGE_SCHEMA_VERSION;
  return visit;
}
// A record or change that a start could not migrate yet (its video unreadable, the device full) stays in the earlier
// schema until a later start moves it; readers see it in the current one meanwhile.
export function currentVisit(value) {
  return isObject(value) && value.storageSchemaVersion >= STORAGE_SCHEMA_VERSION ? value : migrateVisit(value);
}
function migrateOrientations(value) {
  return renameFields(value, orientationValues);
}
export function migrateSettings(value) {
  const settings = renameFields(value, settingFields);
  if (!isObject(settings)) throw new Error("Stored settings must be an object");
  if (Object.hasOwn(settings, "theme")) settings.theme = enumValue(settings.theme, themeValues);
  if (Object.hasOwn(settings, "finderId")) settings.finderId = enumValue(settings.finderId, finderIds);
  if (Object.hasOwn(settings, "zoneOrientation"))
    settings.zoneOrientation = enumValue(settings.zoneOrientation, orientationValues);
  if (settings.zone && !settings.zones) settings.zones = { portrait: settings.zone, landscape: settings.zone };
  delete settings.zone;
  for (const key of ["zones", "ignoredSpots", "notBirdSpots"])
    if (settings[key]) settings[key] = migrateOrientations(settings[key]);
  return settings;
}
function migrateCommands(value) {
  const result = renameFields(value, commandNames);
  if (!isObject(result)) return result;
  for (const key of Object.keys(result)) {
    if (!key.startsWith("buscador-") && !key.startsWith("finder-")) continue;
    const finderId = key.replace(/^(buscador-|finder-)/, "");
    const name = "finder-" + enumValue(finderId, finderIds);
    if (name !== key) {
      result[name] = Math.max(+result[name] || 0, +result[key] || 0);
      delete result[key];
    }
  }
  return result;
}
function migrateLocalValue(key, value) {
  if (key === "pajaritos-settings") return migrateSettings(value);
  if (key === "pajaritos-commands") return migrateCommands(value);
  if (key === "pajaritos-finder-speeds" || key === "pajaritos-throttle") {
    const result = renameFields(value, finderIds);
    if (key === "pajaritos-throttle" && isObject(result))
      for (const finderId of Object.keys(result)) result[finderId] = renameFields(result[finderId], throttleFields);
    return result;
  }
  return value;
}
function moveLocalKey(storage, oldKey, newKey) {
  const older = storage.getItem(oldKey),
    newer = storage.getItem(newKey);
  if (older === null && newer === null) return;
  const isJson = ["pajaritos-settings", "pajaritos-commands", "pajaritos-finder-speeds", "pajaritos-throttle"].includes(
    newKey,
  );
  const convert = (text) => (isJson ? migrateLocalValue(newKey, JSON.parse(text)) : text);
  const value = older !== null ? convert(older) : undefined;
  const combined = newer !== null ? mergeFields(value, convert(newer)) : value;
  storage.setItem(newKey, isJson ? JSON.stringify(combined) : combined);
  // The source is removed only after the destination write succeeds.
  if (older !== null) storage.removeItem(oldKey);
}
// Returns how many keys are left for a later start. A value that does not parse or cannot be written (a full device)
// keeps its source, and the other keys still move: the resume flag of an update must not wait on a broken setting.
export function migrateLocalStorage(storage) {
  const marker = "pajaritos-storage-schema-version";
  try {
    if (
      !storage ||
      (+storage.getItem(marker) >= STORAGE_SCHEMA_VERSION &&
        !Object.keys(localStorageKeys).some((key) => storage.getItem(key) !== null))
    )
      return 0;
  } catch (error) {
    // Private browsing can deny storage entirely.
    return 0;
  }
  let left = 0;
  for (const [oldKey, newKey] of Object.entries(localStorageKeys))
    try {
      moveLocalKey(storage, oldKey, newKey);
    } catch (error) {
      left++;
    }
  if (!left)
    try {
      storage.setItem(marker, String(STORAGE_SCHEMA_VERSION));
    } catch (error) {}
  return left;
}
function transactionResult(database, stores, mode, run) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(stores, mode);
    let result;
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(transaction.error || new Error("Storage migration transaction aborted"));
    transaction.onerror = () => {};
    try {
      run(transaction, (value) => {
        result = value;
      });
    } catch (error) {
      transaction.abort();
      reject(error);
    }
  });
}
// Count an issued IDB request even if its transaction later aborts. A synchronous throw issued no request.
function countRead(request, counts) {
  if (counts) counts.reads++;
  return request;
}
function readValue(database, storeName, key, counts) {
  return transactionResult(database, [storeName], "readonly", (transaction, result) => {
    const request = countRead(transaction.objectStore(storeName).get(key), counts);
    request.onsuccess = () => result(request.result);
  });
}
function readKeys(database, storeName, counts) {
  return transactionResult(database, [storeName], "readonly", (transaction, result) => {
    const request = countRead(transaction.objectStore(storeName).getAllKeys(), counts);
    request.onsuccess = () => result(request.result);
  });
}
const isConverted = (value) => isObject(value) && value.storageSchemaVersion >= STORAGE_SCHEMA_VERSION;
const isCurrentVideoCheck = (value) => isObject(value) && !Object.hasOwn(value, "tam");
// A renamed key or a key under an earlier prefix always needs the per-value path.
function hasOlderKey(keys) {
  const prefixes = Object.keys(kvPrefixes);
  return keys.some(
    (key) =>
      typeof key === "string" && (Object.hasOwn(kvKeys, key) || prefixes.some((prefix) => key.startsWith(prefix))),
  );
}
// The visit reader already holds every record, change and key at start, so it answers what the start-up scan would:
// whether a tab running an earlier version wrote values after the marker was set.
export function readValuesOutdated({ records = [], changes = [], keys = [], videoChecks = [] }) {
  return (
    !records.every(isConverted) ||
    !changes.every(isConverted) ||
    hasOlderKey(keys) ||
    !videoChecks.every(isCurrentVideoCheck)
  );
}
// A tab running an earlier version can write old records after the marker was set. Check a single snapshot in
// bounded batches, keeping only Blob references. A pending conversion or a failed read uses the per-record path.
function storedValuesCurrent(database, counts) {
  return transactionResult(database, ["clips", "kv"], "readonly", (transaction, result) => {
    const clips = transaction.objectStore("clips");
    const values = transaction.objectStore("kv");
    let current = true;
    result(true);
    function pending() {
      current = false;
      result(false);
    }
    function check(store, keys, valid, start = 0) {
      if (!current || start >= keys.length) return;
      const end = Math.min(start + 128, keys.length);
      let request;
      try {
        request = countRead(store.getAll(IDBKeyRange.bound(keys[start], keys[end - 1])), counts);
      } catch {
        return pending();
      }
      request.onsuccess = () => {
        if (request.result.length !== end - start || !request.result.every(valid)) pending();
        else check(store, keys, valid, end);
      };
    }
    const clipKeys = countRead(clips.getAllKeys(), counts);
    clipKeys.onsuccess = () => {
      if (counts) counts.visits = clipKeys.result.length;
      check(clips, clipKeys.result, isConverted);
    };
    const valueKeys = countRead(values.getAllKeys(), counts);
    valueKeys.onsuccess = () => {
      const keys = valueKeys.result.filter((key) => typeof key === "string");
      if (hasOlderKey(keys)) return pending();
      // A prefix occupies a contiguous range of IndexedDB keys. Leave unrelated values, such as the folder, alone.
      check(
        values,
        keys.filter((key) => key.startsWith("visit-change:")),
        isConverted,
      );
      check(
        values,
        keys.filter((key) => key.startsWith("video-check:")),
        isCurrentVideoCheck,
      );
    };
  }).catch(() => false);
}
async function copyBlobs(value, seen = new WeakMap()) {
  // WebKit invalidates the old file when a stored Blob is put again; detach its bytes before the write transaction.
  if (value instanceof Blob) return new Blob([await value.arrayBuffer()], { type: value.type });
  if (!Array.isArray(value) && !isObject(value)) return value;
  if (seen.has(value)) return seen.get(value);
  const result = Array.isArray(value) ? [] : {};
  seen.set(value, result);
  for (const [key, item] of Object.entries(value)) result[key] = await copyBlobs(item, seen);
  return result;
}
async function migrateRecord(database, key, counts, onPending) {
  const oldPatchKey = OLDER_VISIT_CHANGE_PREFIX + key,
    patchKey = "visit-change:" + key;
  const { record, oldPatch, patch } = await transactionResult(
    database,
    ["clips", "kv"],
    "readonly",
    (transaction, result) => {
      const state = {};
      result(state);
      for (const [name, store, entryKey] of [
        ["record", "clips", key],
        ["oldPatch", "kv", oldPatchKey],
        ["patch", "kv", patchKey],
      ]) {
        const request = countRead(transaction.objectStore(store).get(entryKey), counts);
        request.onsuccess = () => {
          state[name] = request.result;
        };
      }
    },
  );
  if (!record) return;
  const needsRecord = !(record.storageSchemaVersion >= STORAGE_SCHEMA_VERSION);
  const needsPatch = oldPatch !== undefined || (patch && !(patch.storageSchemaVersion >= STORAGE_SCHEMA_VERSION));
  if (!needsRecord && !needsPatch) return;
  onPending();
  const migratedRecord = needsRecord ? await copyBlobs(migrateVisit(record)) : null;
  const migratedPatch = needsPatch
    ? await copyBlobs(
        patch === undefined ? migrateVisit(oldPatch) : mergeFields(migrateVisit(oldPatch), migrateVisit(patch)),
      )
    : undefined;
  return transactionResult(database, ["clips", "kv"], "readwrite", (transaction) => {
    const records = transaction.objectStore("clips"),
      values = transaction.objectStore("kv");
    const current = countRead(records.get(key), counts);
    current.onsuccess = () => {
      // A second starting tab may have finished this record while its Blob bytes were being copied.
      if (needsRecord && current.result && !(current.result.storageSchemaVersion >= STORAGE_SCHEMA_VERSION))
        records.put(migratedRecord);
      if (needsPatch && migratedPatch !== undefined) {
        const currentPatch = countRead(values.get(patchKey), counts),
          currentOldPatch = countRead(values.get(oldPatchKey), counts);
        let completedReads = 0;
        const applyPatch = () => {
          if (++completedReads < 2) return;
          if (
            currentOldPatch.result !== undefined ||
            !(currentPatch.result && currentPatch.result.storageSchemaVersion >= STORAGE_SCHEMA_VERSION)
          )
            values.put(migratedPatch, patchKey);
          if (currentOldPatch.result !== undefined) values.delete(oldPatchKey);
        };
        currentPatch.onsuccess = applyPatch;
        currentOldPatch.onsuccess = applyPatch;
      }
    };
  });
}
async function migrateKeyValue(database, key, counts) {
  if (typeof key !== "string" || key === "storage-schema-version") return;
  let target = kvKeys[key] || key;
  for (const [oldPrefix, newPrefix] of Object.entries(kvPrefixes))
    if (key.startsWith(oldPrefix)) target = newPrefix + key.slice(oldPrefix.length);
  let value = await readValue(database, "kv", key, counts);
  if (target.startsWith("visit-change:")) {
    if (target === key && value && value.storageSchemaVersion >= STORAGE_SCHEMA_VERSION) return;
    value = migrateVisit(value);
  } else if (target.startsWith("video-check:")) {
    if (target === key && !Object.hasOwn(value || {}, "tam")) return;
    value = renameFields(value, videoCheckFields);
  } else if (target === key) return;
  if (target !== key) {
    const newer = await readValue(database, "kv", target, counts);
    if (newer !== undefined)
      value = mergeFields(value, target.startsWith("visit-change:") ? migrateVisit(newer) : newer);
  }
  value = await copyBlobs(value);
  return transactionResult(database, ["kv"], "readwrite", (transaction) => {
    const values = transaction.objectStore("kv");
    values.put(value, target);
    if (target !== key) values.delete(key);
  });
}
// The renamed caches keep their requests. Each entry moves into the new cache, where a copy already there wins, and the
// original cache is deleted once emptied, so an update leaves no second copy of the models and downloaded finders.
// Moving one entry at a time needs room for one more file rather than for a copy of the whole cache.
async function moveRenamedCaches(cacheStorage) {
  if (!cacheStorage) return;
  const names = await cacheStorage.keys();
  for (const [oldName, newName] of Object.entries(cacheNames)) {
    if (!names.includes(oldName)) continue;
    const source = await cacheStorage.open(oldName),
      destination = await cacheStorage.open(newName);
    for (const request of await source.keys()) {
      if (!(await destination.match(request))) await destination.put(request, await source.match(request));
      await source.delete(request);
    }
    await cacheStorage.delete(oldName);
  }
}
// Returns what is left for a later start: { left: how many stored values could not move, error: the first one's name }.
// A value that fails (an unreadable video, a full device) keeps its source while the others still move, so one bad
// visit cannot stop the update; startup goes on, the readers see what is left through currentVisit, and the app's own
// repairs (unreadable videos, freeing space, deleting a visit) can reach it. The schema marker waits until none is left.
// With readerChecksValues, a completed marker skips the scan of every stored value: the visit reader checks the same
// values while it reads them (readValuesOutdated) and asks for a full pass only if one is still old. The result then
// carries valuesUnchecked.
export async function migrateStorage(database, options = {}) {
  const counts = options.counts;
  if (counts) counts.reads = counts.visits = 0;
  const localKeysLeft = migrateLocalStorage(options.storage);
  const result = { left: localKeysLeft, error: localKeysLeft ? "local storage" : "" };
  // Every start moves what an original cache holds, since a page of an earlier version may have written to it after the
  // schema migration. An entry that cannot move stays in its original cache, which the finder lookup and the service
  // worker's install still read, and the next start tries again.
  await moveRenamedCaches(options.caches).catch(() => {});
  const completed =
    database && +(await readValue(database, "kv", "storage-schema-version", counts)) >= STORAGE_SCHEMA_VERSION;
  if (completed && options.readerChecksValues) return { ...result, valuesUnchecked: true };
  if (!database || (completed && (await storedValuesCurrent(database, counts)))) return result;
  // Returns the failure's name, or "" when the value moved.
  const attempt = async (migrate, key, onPending) => {
    try {
      await migrate(database, key, counts, onPending);
      return "";
    } catch (error) {
      const name = (error && error.name) || String(error);
      result.left++;
      result.error ||= name;
      return name;
    }
  };
  const recordKeys = await readKeys(database, "clips", counts);
  // The per-record snapshot replaces the batch snapshot on fallback.
  if (counts) counts.visits = recordKeys.length;
  let progressStarted = false;
  // Counts visits processed, including ones already current or left for a later start.
  // Observers cannot change which records move or which failures are retried.
  const reportProgress = (done) => {
    try {
      options.onProgress?.({ done, total: recordKeys.length });
    } catch (error) {}
  };
  for (let index = 0; index < recordKeys.length; index++) {
    const error = await attempt(migrateRecord, recordKeys[index], () => {
      if (progressStarted) return;
      progressStarted = true;
      reportProgress(index);
    });
    if (progressStarted) reportProgress(index + 1);
    // A full device would refuse every later visit too, each after a copy of its whole video: they wait for a start
    // after the app has made room.
    if (error === "QuotaExceededError") {
      result.left += recordKeys.length - index - 1;
      break;
    }
  }
  for (const key of await readKeys(database, "kv", counts)) await attempt(migrateKeyValue, key);
  if (completed || result.left) return result;
  await transactionResult(database, ["kv"], "readwrite", (transaction) => {
    transaction.objectStore("kv").put(STORAGE_SCHEMA_VERSION, "storage-schema-version");
  });
  return result;
}
