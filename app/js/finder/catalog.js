// Finder catalog loading and available models.
import { localizedError, technicalDetail } from "../i18n/i18n.js";
import { $ } from "../core/dom.js";
import { log } from "../core/log.js";
import { createDownloadMeter, fetchWithProgress } from "../core/fetch-progress.js";
import { FINDER_CACHE, deleteEarlierFinders, deleteFinderCopies, finderCacheKey } from "../storage/finder-cache.js";
import {
  CONFIRMATION_FINDER_ID,
  finder,
  loadConfirmationFinder,
  noteConfirmationFile,
  selectFinder,
} from "./finder.js";
import { renderDownloadProgress, renderFinderList } from "../screens/settings-panel.js";
import { updateIfIdle } from "../shell/update.js";
export let finderCatalog = [],
  downloadProgress = {},
  finderErrors = {},
  finderSpeeds = {},
  speedStoredAt = 0;
export function initFinderSpeeds() {
  try {
    finderSpeeds = JSON.parse(localStorage.getItem("pajaritos-finder-speeds") || "{}");
  } catch (error) {}
}
export let catalogLoadPromise;
export function initFinderCatalog() {
  catalogLoadPromise = fetch("models/buscadores.json")
    .then((response) => (response.ok ? response.json() : { lista: [] }))
    .then((catalog) => {
      const ids = { basico: "basic", liviano: "lightweight", afinado: "tuned", medio: "medium", preciso: "precise" };
      finderCatalog = (catalog.lista || []).map(
        ({
          id,
          nombre: name,
          entrada: inputSize,
          partes: parts,
          umbralAve: birdThreshold,
          aciertos: recallPercent,
          detalle: description,
          modelo: modelName,
          licencia: license,
          ...entry
        }) => ({
          ...entry,
          id: ids[id] || id,
          fileId: id,
          name,
          inputSize,
          parts,
          birdThreshold,
          recallPercent,
          description,
          modelName,
          license,
        }),
      );
    })
    .catch(() => {})
    .then(() => renderFinderList());
}
// selectAfterDownload activates the downloaded finder for watching.
// Finder downloads retain each complete file in storage. Resolves true when this call stores the file, false when
// it fails or another download of the same finder is already running.
export async function downloadFinder(finderEntry, selectAfterDownload = true) {
  if (downloadProgress[finderEntry.id] != null) return false;
  downloadProgress[finderEntry.id] = 0;
  delete finderErrors[finderEntry.id];
  renderFinderList();
  try {
    // Request persistent storage for downloaded finder files.
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    // The catalog gives the size of all the parts together.
    const meter = createDownloadMeter((progress) => {
      if (!progress) return;
      downloadProgress[finderEntry.id] = Math.min(1, progress.receivedBytes / finderEntry.bytes);
      renderDownloadProgress(finderEntry);
    });
    const parts = [];
    for (const partUrl of finderEntry.parts) parts.push(await fetchWithProgress(partUrl, meter, { cache: "reload" }));
    const fileBlob = new Blob(parts);
    parts.length = 0;
    const digest = await crypto.subtle.digest("SHA-256", await fileBlob.arrayBuffer());
    if (
      Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("") !== finderEntry.sha256
    )
      throw localizedError("error.incompleteDownload");
    // A full phone still needs its previous offline finder if the replacement cannot be saved.
    await (
      await caches.open(FINDER_CACHE)
    ).put(
      finderCacheKey(finderEntry),
      new Response(fileBlob, { headers: { "Content-Type": "application/octet-stream" } }),
    );
    await deleteEarlierFinders(finderEntry).catch(() => {});
    delete downloadProgress[finderEntry.id];
    log(`finder ${finderEntry.name}: downloaded (${Math.round(finderEntry.bytes / 1e6)} MB)`);
    if (selectAfterDownload) selectFinder(finderEntry.id);
    else renderFinderList();
    updateIfIdle();
    return true;
  } catch (error) {
    delete downloadProgress[finderEntry.id];
    finderErrors[finderEntry.id] = ["settings.couldnTDownloadItTryAgainWithAGood", { e: technicalDetail(error) }];
    log(`finder ${finderEntry.name}: could not download (${(error && error.message) || error})`);
  }
  renderFinderList();
  updateIfIdle();
  return false;
}
// A download asked for in the list becomes the watching choice. The fine-tuned file also confirms visits:
// fetching it again while COCO-SSD watches brings that role back and leaves the watching choice alone.
export async function downloadFromList(finderEntry) {
  const restoresConfirmation = finderEntry.id === CONFIRMATION_FINDER_ID && $("setting-finder-id").value === "basic";
  if (!restoresConfirmation) return downloadFinder(finderEntry);
  const downloaded = await downloadFinder(finderEntry, false);
  if (downloaded) {
    noteConfirmationFile(finderEntry.id, true);
    loadConfirmationFinder();
  }
  return downloaded;
}
export async function deleteFinder(finderEntry) {
  noteConfirmationFile(finderEntry.id, false);
  try {
    await deleteFinderCopies(finderEntry);
  } catch (error) {}
  if ($("setting-finder-id").value === finderEntry.id) selectFinder("basic");
  else renderFinderList();
}
export function clearFinderError(key) {
  return delete finderErrors[key];
}
export function noteFinderError(key, value) {
  return (finderErrors[key] = value);
}
export function noteFinderSpeed(value) {
  return (finderSpeeds[finder.id || "basic"] = value);
}
export function noteSpeedStoredAt() {
  return (speedStoredAt = Date.now());
}
