// Stored video loading and readability checks.
import { IS_MULTIVISTA } from "../core/env.js";
import { log } from "../core/log.js";
import { wireClockTime } from "../i18n/format.js";
import { VIDEO_CHECK_PREFIX, kvGet, kvSet } from "../storage/database.js";
import { storedBlobs, visits, wasVisitDeleted } from "../storage/visit-store.js";
import { deviceName, multivistaFetch } from "../protocol/multivista.js";
import { fourCC, repairPlan } from "../video/mp4.js";
import { stripMetadata } from "../video/strip-metadata.js";
import { openVisit, renderVideoNotice } from "../screens/visit-dialog.js";
import { renderVisits } from "../screens/visits-list.js";
// Ready videos use visit.blob. Only a replacement video belongs in the state cache.
export const videoStates = new Map();
// visit id -> its check in progress (two callers share one reading)
const checksRunning = new Map();
// A stored video is ready (read directly), repaired (skip duplicate headers) or unreadable.
// Current-session videos are already valid. Cache stored checks in kv as {sizeBytes, plan}.
export function checkVideo(visit) {
  const id = String(visit.id),
    knownState = videoStates.get(id);
  if (knownState && knownState.kind !== "checking") {
    if (knownState.kind !== "ready") return Promise.resolve(knownState);
    if (visit.blob) return Promise.resolve({ ...knownState, blob: visit.blob });
  }
  if (!checksRunning.has(id))
    checksRunning.set(
      id,
      checkVideoOnce(visit).finally(() => checksRunning.delete(id)),
    );
  return checksRunning.get(id);
}
async function checkVideoOnce(visit) {
  const id = String(visit.id);
  const blob = visit.blob;
  let state = null;
  if (!blob) state = { kind: "unreadable", error: "no video" };
  else if (!storedBlobs.has(blob)) state = { kind: "ready", blob: blob };
  else
    try {
      const headerBytes = new Uint8Array(await blob.slice(0, 1 << 16).arrayBuffer());
      const isMp4 = headerBytes.length >= 8 && fourCC(new DataView(headerBytes.buffer), 4) === "ftyp",
        isWebm =
          headerBytes[0] === 0x1a && headerBytes[1] === 0x45 && headerBytes[2] === 0xdf && headerBytes[3] === 0xa3;
      // An MP4 is read whole once (the stored file can be longer than the Blob says: a slice to the end reads it all) and
      // its boxes checked: a header alone missed the files with a second copy further in (repairPlan).
      // What it found is kept (by the visit's id and the Blob's size): later starts don't read the whole file again.
      const storedCheck = isMp4 ? await kvGet(VIDEO_CHECK_PREFIX + id) : null,
        isKnown = storedCheck && storedCheck.sizeBytes === blob.size;
      const plan = !isMp4
        ? null
        : isKnown
          ? storedCheck.plan
          : repairPlan(new Uint8Array(await blob.slice(0).arrayBuffer()));
      if (isMp4 && !isKnown && visit.blob === blob && !wasVisitDeleted(id))
        kvSet(VIDEO_CHECK_PREFIX + id, { sizeBytes: blob.size, plan });
      state = plan
        ? {
            kind: "repaired",
            blob: new Blob(
              plan.map(([startBytes, endBytes]) => blob.slice(startBytes, endBytes)),
              { type: "video/mp4" },
            ),
            segments: plan.length,
          }
        : isMp4 || isWebm
          ? { kind: "ready", blob: blob }
          : { kind: "unreadable", error: headerBytes.length ? "not a video" : "empty" };
    } catch (error) {
      state = { kind: "unreadable", error: ((error && error.name) || "") + ": " + ((error && error.message) || error) };
    }
  if (visit.blob === blob && visits.includes(visit))
    videoStates.set(id, state.kind === "ready" ? { kind: "ready" } : state);
  return state;
}
// The video to play, share or save, now, if it is known to be readable (no waiting: share sheets need the tap)
export function readyVideo(visit) {
  if (visit.blob && !storedBlobs.has(visit.blob)) return visit.blob;
  const state = videoStates.get(String(visit.id));
  return (state?.kind === "ready" ? visit.blob : state?.blob) || null;
}
export async function readableVideo(visit) {
  const state = await checkVideo(visit);
  return state.blob || null;
}
// In test mode at home, a video that can't be read here comes from Multivista's copy (found by the visit's id), only
// to play, share or save it now: it is not stored again in the app.
export async function fetchVideoFromMultivista(visit) {
  if (!IS_MULTIVISTA) return null;
  try {
    const response = await multivistaFetch(
      "_visit_video?" + new URLSearchParams({ deviceName: deviceName, id: visit.id }),
      { cache: "no-store" },
    );
    if (response.status === 404 || response.status === 410) return { kind: "missing" };
    if (!response.ok) return null;
    const blob = await response.blob();
    return blob.size ? { kind: "multivista", blob: new Blob([blob], { type: "video/mp4" }) } : null;
  } catch (error) {
    return null;
  }
}
// visit id -> the promise preparing its video
const preparing = new Map();
// Resolve to null when neither local storage nor Multivista provides a readable video.
export function prepareVideo(visit) {
  const id = String(visit.id);
  if (!preparing.has(id))
    preparing.set(
      id,
      (async () => {
        let state = await checkVideo(visit);
        if (state.kind === "unreadable" && IS_MULTIVISTA) {
          videoStates.set(id, { ...state, kind: "searching" });
          if (openVisit === visit) renderVideoNotice(visit);
          const multivistaState = await fetchVideoFromMultivista(visit);
          state = { ...(multivistaState || state), error: state.error, checkedServer: true };
          log(
            `video of the visit of ${wireClockTime(visit.recordedAt)}: could not read (${state.error}) · ${
              visit.blob ? visit.blob.size + " B · " + (visit.blob.type || "no type") : "no video"
            } · ` +
              (state.kind === "multivista"
                ? `fetched from Multivista (${state.blob.size} B)`
                : state.kind === "missing"
                  ? "Multivista does not have it"
                  : "Multivista does not answer"),
          );
          // its card says it too
          if (visits.includes(visit)) {
            videoStates.set(id, state);
            renderVisits();
          }
        }
        return state;
      })().finally(() => preparing.delete(id)),
    );
  return preparing.get(id);
}
export function isAlreadyStripped(visit) {
  return !!visit.metadataStripped || (videoStates.get(String(visit.id)) || {}).kind === "multivista";
}
export async function videoForExport(visit) {
  const state = await prepareVideo(visit);
  return !state.blob ? null : isAlreadyStripped(visit) ? state.blob : await stripMetadata(state.blob);
}
export function resetVideoCheck(target) {
  return delete target.checkedServer;
}
export function resetVideoState(item) {
  return videoStates.delete(item);
}
export function setVideoState(item, item2) {
  return videoStates.set(item, item2);
}
