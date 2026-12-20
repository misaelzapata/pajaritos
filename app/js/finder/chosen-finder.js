// The chosen bird finder downloaded in the background and activated between visits.
import { $ } from "../core/dom.js";
import { log } from "../core/log.js";
import { finderName } from "../i18n/finder-text.js";
import { recording, watching } from "../state/activity.js";
import { isFinderDownloaded } from "../storage/finder-cache.js";
import { showStatus } from "../ui/status.js";
import { catalogLoadPromise, downloadFinder, downloadProgress, finderCatalog } from "./catalog.js";
import { finder, finderLoadRunning, prepareConfirmationFile, selectFinder } from "./finder.js";
const RETRY_AFTER_MS = 600e3,
  IDLE_CHECK_MS = 2000;
let failedAt = 0;

// A chosen finder may be missing on a new install or after the browser clears storage.
export function fetchChosenFinder(finderEntry) {
  if (downloadProgress[finderEntry.id] != null || Date.now() - failedAt < RETRY_AFTER_MS) return;
  log(`finder ${finderEntry.name}: chosen but not on this device, downloading it; the basic finder watches meanwhile`);
  if (!watching)
    showStatus("status.downloadingTheChosenFinderTheFastOneWatches", {
      b: finderName(finderEntry.id),
      c: finderName("basic"),
    });
  downloadFinder(finderEntry, false).then((isDownloaded) => {
    if (isDownloaded) takeOverWhenIdle(finderEntry);
    else failedAt = Date.now();
  });
}

// Wait for the active recording and any pending basic finder load before replacing it.
function takeOverWhenIdle(finderEntry) {
  if ($("setting-finder-id").value !== finderEntry.id) return;
  if (recording || finderLoadRunning) {
    setTimeout(() => takeOverWhenIdle(finderEntry), IDLE_CHECK_MS);
    return;
  }
  if (!finder || (finder.id || "basic") === finderEntry.id) return;
  log(`finder ${finderEntry.name}: on this device now, it takes over from the basic finder`);
  selectFinder(finderEntry.id);
}

// Fetch at startup so the chosen finder can be ready before watching starts.
export function initChosenFinderDownload() {
  catalogLoadPromise.then(fetchChosenFinderIfMissing).catch(() => {});
}

// Watching can start again with a basic finder retained after an earlier download failure.
export async function fetchChosenFinderIfMissing() {
  const chosenId = $("setting-finder-id").value,
    finderEntry = finderCatalog.find((catalogEntry) => catalogEntry.id === chosenId);
  if (chosenId === "basic") return prepareConfirmationFile();
  if (finderEntry && !(await isFinderDownloaded(finderEntry))) fetchChosenFinder(finderEntry);
}
