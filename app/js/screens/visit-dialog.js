// The individual visit dialog and playback.
import { $, RUNTIME_DOM_NAMES } from "../core/dom.js";
import { IS_MULTIVISTA } from "../core/env.js";
import { IS_IOS } from "../core/device.js";
import { sleep } from "../core/timing.js";
import { log } from "../core/log.js";
import { t } from "../i18n/i18n.js";
import { showText } from "../i18n/text-bindings.js";
import { formatTime, wireClockTime } from "../i18n/format.js";
import { closeDialog, openDialog } from "../ui/dialogs.js";
import { storedBlobs, visits } from "../storage/visit-store.js";
import { visitLabel, visitSpeciesNames } from "../visits/visit-info.js";
import { nameLengthClass } from "../ui/name-line.js";
import { visitRunHeading } from "../visits/visit-run.js";
import {
  fetchVideoFromMultivista,
  prepareVideo,
  readyVideo,
  resetVideoCheck,
  setVideoState,
  videoStates,
} from "../visits/stored-video.js";

import { copyToMemory, shareVisit } from "../export/share-batch.js";
import { resetVideoControls } from "./video-controls.js";
import { resetVisitTrack } from "./visit-track.js";
export let openVideoUrl = null,
  openVisit = null,
  openVideoBlob = null;
// Limits in-memory video copies used by copyToMemory on iOS.
const MEMORY_COPY_MAX_BYTES = 60e6;
export function openVisitDialog(visit, history = []) {
  openVisit = visit;
  retriedVisit = null;
  const videoState = videoStates.get(String(visit.id));
  // Reopening retries retrieval from Multivista.
  if (videoState && videoState.kind === "unreadable") resetVideoCheck(videoState);
  // Reopening retries video preparation; player failures are not retained for the session.
  if (videoState && videoState.cannotPlay) {
    const { cannotPlay, error: playbackError, ...readableState } = videoState;
    setVideoState(String(visit.id), readableState);
  }
  if (openVideoUrl) URL.revokeObjectURL(openVideoUrl);
  openVideoUrl = null;
  openVideoBlob = null;
  $("visit-video").muted = false;
  $("visit-video").removeAttribute("src");
  $("visit-video").load();
  updateVisitSound();
  const label = visitLabel(visit);
  const title = $("visit-title");
  title.textContent = label + (visit.maxBirds > 1 ? t("visits.birds", { n: visit.maxBirds }) : "");
  title.className = nameLengthClass(title.textContent);
  const named = visit.personSpecies || (visit.species?.sure && visit.species);
  $("visit-latin").textContent = named?.sci || "";
  $("visit-time-caption").textContent = formatTime(visit.recordedAt);
  const heading = visitRunHeading(history, visit, visitSpeciesNames);
  if (heading) {
    const line = document.createElement("span");
    line.className = "visit-run-heading";
    line.textContent = heading;
    $("visit-time-caption").append(line);
  }
  openDialog("visit-dialog", "video-play");
  resetVideoControls(visit.fps);
  resetVisitTrack(visit, label);
  showVisitVideo(visit);
}
// Playback waits for readable video: the stored file, its repaired view, or a recovered Multivista copy.
// The notice identifies the selected source.
function showVisitVideo(visit) {
  if (openVisit !== visit) return;
  const videoBlob = readyVideo(visit),
    videoState = videoStates.get(String(visit.id));
  if (videoBlob !== openVideoBlob) {
    if (openVideoUrl) URL.revokeObjectURL(openVideoUrl);
    openVideoBlob = videoBlob;
    openVideoUrl = videoBlob ? URL.createObjectURL(videoBlob) : null;
    if (videoBlob) $("visit-video").src = openVideoUrl;
    else {
      $("visit-video").removeAttribute("src");
      $("visit-video").load();
    }
  }
  $("visit-save").disabled = !videoBlob;
  // Sharing on iOS prepares a checked in-memory copy while playback runs.
  // Videos above 60 MB use their stored bytes because copying needs twice the file size in memory.
  if (videoBlob && IS_IOS && visit.blob && storedBlobs.has(visit.blob) && visit.blob.size <= MEMORY_COPY_MAX_BYTES)
    copyToMemory(visit);
  updateVisitSound();
  renderVideoNotice(visit);
  if (
    !videoBlob &&
    (!videoState ||
      videoState.kind === "checking" ||
      (videoState.kind === "unreadable" && IS_MULTIVISTA && !videoState.checkedServer))
  )
    prepareVideo(visit).then(() => showVisitVideo(visit));
}
export function renderVideoNotice(visit) {
  const videoState = videoStates.get(String(visit.id)) || {},
    stateCode = videoState.cannotPlay ? "cannotPlay" : videoState.kind,
    noticeElement = $("media-notice");
  const noticeText = {
    cannotPlay: "visits.thisVideoCouldnTPlayOnThisPhoneBut",
    multivista: "visits.thisVideoCameFromMultivistaTheOneOnThis",
    searching: "visits.thisVideoCanTBeReadOnThisPhone",
    missing: "visits.thisVideoIsLostItCanTBeRead",
    unreadable: IS_MULTIVISTA ? "visits.thisVideoCanTBeReadOnThisPhone2" : "visits.thisVideoCanTBeReadOnThisPhone3",
  }[stateCode];
  noticeElement.hidden = !noticeText;
  if (noticeText) showText(noticeElement, noticeText);
}
function updateVisitSound() {
  const video = $("visit-video"),
    button = $("visit-sound"),
    hasSound =
      !!openVideoBlob &&
      (openVisit?.audioTracks != null
        ? openVisit.audioTracks > 0
        : !!(video.audioTracks?.length || video.mozHasAudio || video.webkitAudioDecodedByteCount));
  button.hidden = !hasSound;
  $("visit-silent").hidden = !openVideoBlob || hasSound;
  button.setAttribute("aria-label", t(video.muted ? "photo.soundEnable" : "photo.soundMute"));
  button.setAttribute("aria-pressed", String(!video.muted));
  button.querySelector(".sound-off").toggleAttribute("hidden", !video.muted);
  button.querySelector(".sound-on").toggleAttribute("hidden", video.muted);
}
// Tracks which visit has used its playback retry during this opening.
let retriedVisit = null;
export function initVisitPlayerErrors() {
  $("visit-sound").onclick = () => {
    $("visit-video").muted = !$("visit-video").muted;
    updateVisitSound();
  };
  for (const eventName of ["loadedmetadata", "volumechange", "playing"])
    $("visit-video").addEventListener(eventName, updateVisitSound);
  async function handleVisitPlaybackError() {
    const visit = openVisit,
      videoBlob = openVideoBlob,
      playbackError = $("visit-video").error;
    if (!visit || !videoBlob || $("visit-video").src !== openVideoUrl) return;
    const visitId = String(visit.id),
      videoState = videoStates.get(visitId) || {};
    log(
      `video of the visit of ${wireClockTime(visit.recordedAt)}: the player failed (${
        playbackError ? playbackError.code + " " + (playbackError.message || "") : "?"
      }) · ${videoBlob.size} B · ${
        videoBlob.type || "no type"
      } · ${videoState.kind || (storedBlobs.has(visit.blob) ? "unchecked" : "this session")}${
        retriedVisit === visit ? " · 2nd try" : ""
      }`,
    );
    if (retriedVisit !== visit && videoBlob.size <= (IS_IOS ? MEMORY_COPY_MAX_BYTES : 200e6)) {
      retriedVisit = visit;
      let videoCopy = null;
      // A short delay lets the decoder recover before retrying playback.
      try {
        videoCopy = new Blob([await videoBlob.arrayBuffer()], { type: videoBlob.type || "video/mp4" });
        await sleep(400);
      } catch (copyError) {}
      if (videoCopy && openVisit === visit && openVideoBlob === videoBlob) {
        URL.revokeObjectURL(openVideoUrl);
        openVideoUrl = URL.createObjectURL(videoCopy);
        $("visit-video").src = openVideoUrl;
        return;
      }
    }
    if (openVisit !== visit || openVideoBlob !== videoBlob) return;
    if ((videoState.kind === "ready" || videoState.kind === "repaired") && !videoState.cannotPlay) {
      const failedPlaybackState = {
        ...videoState,
        cannotPlay: true,
        error: "the player failed (" + (playbackError ? playbackError.code : "?") + ")",
      };
      setVideoState(visitId, failedPlaybackState);
      renderVideoNotice(visit);
      fetchVideoFromMultivista(visit).then((fetchedVideoState) => {
        if (!visits.includes(visit) || videoStates.get(visitId) !== failedPlaybackState) return;
        if (fetchedVideoState && fetchedVideoState.kind === "multivista") {
          setVideoState(visitId, { ...fetchedVideoState, error: failedPlaybackState.error, checkedServer: true });
          if (openVisit === visit) showVisitVideo(visit);
        } else if (openVisit === visit) renderVideoNotice(visit);
      });
    }
  }
  $("visit-video").addEventListener("error", handleVisitPlaybackError);
}
export function initVisitDownload() {
  $("visit-save").onclick = () => {
    const visit = openVisit;
    if (!visit) return;
    if (!readyVideo(visit)) return showVisitVideo(visit);
    shareVisit(visit, RUNTIME_DOM_NAMES.mediaNotice);
  };
}
export function initVisitClose() {
  $("visit-close").onclick = () => {
    $("visit-video").pause();
    closeDialog("visit-dialog");
  };
}
