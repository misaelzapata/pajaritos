// IndexedDB connections and transactions.
import { showStatus } from "../ui/status.js";
export const VIDEO_CHECK_PREFIX = "video-check:";
// Blobs read from the database (the videos and photos of earlier sessions)
export const UPLOADED_IDS_KEY = "multivista-uploaded";
// the Set of ids (strings); its reading, started once the visits are read at start
export let database = null;
let opened = null,
  settleOpened;
// Settles once the start-up's open has succeeded or failed. The screen is usable before that, so a visit that ends
// first waits for it instead of being kept only in memory.
export function databaseOpened() {
  opened ??= new Promise((resolve) => {
    settleOpened = resolve;
  });
  return opened;
}
export function openDatabase() {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open("pajaritos", 2);
      // v2 adds a key/value store (e.g. the chosen save folder)
      request.onupgradeneeded = () => {
        const openedDatabase = request.result;
        if (!openedDatabase.objectStoreNames.contains("clips"))
          openedDatabase.createObjectStore("clips", { keyPath: "id" });
        if (!openedDatabase.objectStoreNames.contains("kv")) openedDatabase.createObjectStore("kv");
      };
      request.onsuccess = () => {
        database = request.result;
        database.onversionchange = () => database.close();
        resolve();
      };
      request.onerror = () => resolve();
    } catch (error) {
      resolve();
    }
  }).then(() => {
    databaseOpened();
    settleOpened();
    if (!database) setTimeout(() => showStatus("status.thisBrowserWonTLetUsSaveVideosPrivate"), 1500);
  });
}
export function kvGet(key) {
  return new Promise((resolve) => {
    try {
      const request = database.transaction("kv").objectStore("kv").get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(undefined);
    } catch (error) {
      resolve(undefined);
    }
  });
}
export function kvSet(key, value) {
  try {
    database && database.transaction("kv", "readwrite").objectStore("kv").put(value, key);
  } catch (error) {}
}
export function initStoragePersistence() {
  try {
    navigator.storage && navigator.storage.persist && navigator.storage.persist();
  } catch (error) {}
}
