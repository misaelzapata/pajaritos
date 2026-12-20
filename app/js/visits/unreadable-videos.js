// Unreadable video recovery and removal.
import { $ } from "../core/dom.js";
import { IS_MULTIVISTA } from "../core/env.js";
import { yieldToPage } from "../core/timing.js";
import { clockMs, log, startupTiming } from "../core/log.js";
import { wireClockTime } from "../i18n/format.js";
import { storedBlobs, visits } from "../storage/visit-store.js";
import { isRecorderRunning } from "../state/activity.js";
import { watchStartCount } from "../watch/watch-session.js";
import { dateStamp } from "./visit-info.js";
import { checkVideo, prepareVideo, readyVideo, videoStates } from "./stored-video.js";
import { needsSaving, pendingVisits } from "../export/saved-state.js";
import { SHARE_BATCH_BYTES } from "../export/share-batch.js";
import { renderVisits } from "../screens/visits-list.js";
import { renderSaveButton } from "../screens/save-button.js";
// At startup, check stored videos serially while the camera is free so export controls know which are readable.
// Diagnostic mode reports the results.
export async function checkStoredVideos() {
  const startedAt = clockMs(),
    priorStarts = watchStartCount,
    stateCounts = { ready: 0, repaired: 0, unreadable: 0 },
    unreadableVisits = [],
    savedVideoStateCounts = { repaired: 0, unreadable: 0 };
  // Check pending videos first, oldest first, so the next export batch becomes ready sooner.
  const orderedVisits = visits
    .filter((visit) => visit.blob && storedBlobs.has(visit.blob))
    .sort(
      (firstVisit, secondVisit) =>
        needsSaving(secondVisit) - needsSaving(firstVisit) || firstVisit.recordedAt - secondVisit.recordedAt,
    );
  let refreshCards = false,
    nextProgressAt = 0;
  for (const visit of orderedVisits) {
    if (isRecorderRunning()) await yieldToPage();
    const previous = videoStates.get(String(visit.id))?.kind;
    const state = await checkVideo(visit);
    if ((state.kind === "unreadable" || state.kind === "missing") && state.kind !== previous) refreshCards = true;
    // A readable video changes the next share batch, but its pending count stays the same. Opening Visits refreshes it.
    const readable = state.kind === "ready" || state.kind === "repaired";
    // Counting the full pending list for every readable clip makes a long history quadratic.
    // Always report the first result, changed eligibility and the final batch.
    if (
      needsSaving(visit) &&
      (!readable || ($("panel-visits").classList.contains("is-active") && performance.now() >= nextProgressAt))
    ) {
      renderSaveButton();
      nextProgressAt = performance.now() + 100;
    }
    if (!(state.kind in stateCounts)) continue;
    stateCounts[state.kind]++;
    if (state.kind === "unreadable") unreadableVisits.push(visit);
    // already saved, shared or downloaded: it went out like that
    if (state.kind !== "ready" && visit.saved) savedVideoStateCounts[state.kind]++;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  // Readable clips only change the share batch. Keep the playback target under the finger during startup.
  if (refreshCards) renderVisits();
  else renderSaveButton();
  // test mode at home: the unreadable ones from Multivista, or known lost
  if (IS_MULTIVISTA && unreadablePending().length) fetchUnreadableFromMultivista();
  const checkedCount = stateCounts.ready + stateCounts.repaired + stateCounts.unreadable;
  if (!checkedCount) return;
  const oldestDescriptions = unreadableVisits
    .sort((firstVisit, secondVisit) => firstVisit.recordedAt - secondVisit.recordedAt)
    .slice(0, 3)
    .map(
      (visit) =>
        `${dateStamp(visit.recordedAt).slice(5)} ${wireClockTime(visit.recordedAt)} (${
          (videoStates.get(String(visit.id)) || {}).error
        })`,
    );
  if (IS_MULTIVISTA)
    startupTiming(
      `began ${startedAt} ms after start, watching began during it ${watchStartCount !== priorStarts ? "yes" : "no"}`,
    );
  log(
    `stored videos: ${checkedCount}, unreadable ${stateCounts.unreadable}` +
      (oldestDescriptions.length ? ` (oldest: ${oldestDescriptions.join(", ")})` : "") +
      ` · with two headers ${stateCounts.repaired} (read without the first)` +
      ` · already saved or shared: with two headers ${
        savedVideoStateCounts.repaired
      }, unreadable ${savedVideoStateCounts.unreadable} · ${clockMs() - startedAt} ms`,
  );
}
const unreadablePending = () =>
  pendingVisits().filter(
    (visit) =>
      !readyVideo(visit) && ["unreadable", "searching"].includes((videoStates.get(String(visit.id)) || {}).kind),
  );
// Test mode at home: the pending videos that can't be read here are fetched from Multivista, one at a time, up to one
// share sheet's worth (they stay in memory until shared, not in the app)
let multivistaFetchRunning = false;
export async function fetchUnreadableFromMultivista() {
  if (!IS_MULTIVISTA || multivistaFetchRunning) return;
  multivistaFetchRunning = true;
  try {
    let fetchedBytes = 0;
    for (const visit of unreadablePending().reverse()) {
      const videoState = videoStates.get(String(visit.id)) || {};
      if (videoState.checkedServer || fetchedBytes >= SHARE_BATCH_BYTES) continue;
      const preparedVideo = await prepareVideo(visit);
      if (preparedVideo.blob) fetchedBytes += preparedVideo.blob.size;
    }
  } finally {
    multivistaFetchRunning = false;
    renderVisits();
  }
}
// After a batch went out (a share sheet, a folder, downloads): how many went, how many are left, and the ones that can't
// go (unreadable here, and not in Multivista either). Nothing is said about a cancelled sheet. While choosing, what is
// left is only what was chosen: the visits not chosen are not counted, nor asked for.
