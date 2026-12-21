// Summary video choices and rendering controls.
import { language, localizedError, t, technicalDetail } from "../i18n/i18n.js";
import { $, RUNTIME_DOM_NAMES, loadImage, nextFrame, waitForEvent } from "../core/dom.js";
import { recordingMimeType } from "../core/device.js";

import { showText } from "../i18n/text-bindings.js";
import { formatDay } from "../i18n/format.js";
import { dayCaption } from "./date-periods.js";
import { displayName, displayNameList } from "../i18n/species-names.js";
import { hasOwnBirdNames } from "../i18n/bird-names.js";
import { closeDialog, openDialog } from "../ui/dialogs.js";
import { visits } from "../storage/visit-store.js";
import { watching } from "../state/activity.js";
import { stripMetadata } from "../video/strip-metadata.js";
import { dateStamp, isVisitListed, savedSpecies, slugify, visitSpeciesNames } from "../visits/visit-info.js";
import { readableVideo } from "../visits/stored-video.js";
import { shareFiles } from "../export/share.js";
import { drawCaption, drawContained, drawTitleCard } from "../export/reel-render.js";
import { filteredReelIds, selectedSpeciesNames } from "./visits-list.js";
import { updateIfIdle } from "../shell/update.js";
export let reelBlob = null,
  reelUrl = null,
  reelRunning = false,
  reelCancelled = false;
const dayKey = (timestamp) => dateStamp(timestamp);
// The species in the video: none chosen = all of them; one or several chips = the visits with any of those.
let reelSpecies = new Set();
let reelScope = new Set();
// Keep the saved species from the selected day even if this phone now uses another list.
const reelBirds = new Map();
function reelName(name) {
  return displayName(name, hasOwnBirdNames(language) ? reelBirds.get(name)?.sci : undefined);
}
function availableForReel(visit) {
  return isVisitListed(visit) && reelScope.has(String(visit.id));
}
const inReelSelection = (visit) =>
  !reelSpecies.size || visitSpeciesNames(visit).some((speciesNameText) => reelSpecies.has(speciesNameText));
function reelVisits() {
  const selectedDay = $("reel-day").value;
  return visits
    .filter(
      (visit) =>
        availableForReel(visit) &&
        (selectedDay === "all" || dayKey(visit.recordedAt) === selectedDay) &&
        inReelSelection(visit),
    )
    .sort((earlierVisit, laterVisit) => earlierVisit.recordedAt - laterVisit.recordedAt);
}
const reelSeconds = (visit) => {
  const maxSeconds = +$("reel-seconds").value;
  return maxSeconds ? Math.min(visit.durationSeconds || maxSeconds, maxSeconds) : visit.durationSeconds || 10;
};
function renderReelOptions(isInitialRender) {
  if (isInitialRender) reelScope = filteredReelIds();
  const listedVisits = visits.filter(availableForReel),
    days = [...new Set(listedVisits.map((visit) => dayKey(visit.recordedAt)))].sort().reverse(),
    daySelect = $("reel-day"),
    previousDay = daySelect.value;
  daySelect.innerHTML = "";
  for (const day of days) {
    const option = new Option(dayCaption(day), day);
    option.setAttribute("aria-label", formatDay(new Date(day + "T12:00:00")));
    daySelect.add(option);
  }
  if (days.length > 1) daySelect.add(new Option(t("photo.allDays"), "all"));
  if ([...daySelect.options].some((option) => option.value === previousDay)) daySelect.value = previousDay;
  renderReelSpecies(isInitialRender);
}
function renderReelSpecies(isInitialRender) {
  reelBirds.clear();
  const selectedDay = $("reel-day").value,
    speciesContainer = $("reel-species"),
    speciesCounts = {};
  visits
    .filter((visit) => availableForReel(visit) && (selectedDay === "all" || dayKey(visit.recordedAt) === selectedDay))
    .forEach((visit) =>
      visitSpeciesNames(visit).forEach((speciesNameText) => {
        const saved = savedSpecies(visit, speciesNameText);
        if (saved?.sci && !reelBirds.has(speciesNameText)) reelBirds.set(speciesNameText, saved);
        speciesCounts[speciesNameText] = (speciesCounts[speciesNameText] || 0) + 1;
      }),
    );
  // opened from a species' list: that one
  if (isInitialRender) reelSpecies = new Set(selectedSpeciesNames());
  // a species not in that day's visits is dropped
  reelSpecies = new Set([...reelSpecies].filter((speciesNameText) => speciesCounts[speciesNameText]));
  const appendSpeciesChip = (label, isSelected, selectSpecies) => {
    const speciesButton = document.createElement("button");
    speciesButton.type = "button";
    speciesButton.textContent = label;
    speciesButton.classList.toggle("is-on", isSelected);
    speciesButton.setAttribute("aria-pressed", isSelected);
    speciesButton.onclick = () => {
      selectSpecies();
      discardReelOnChange();
      renderReelSpecies();
    };
    speciesContainer.appendChild(speciesButton);
  };
  speciesContainer.innerHTML = "";
  appendSpeciesChip(t("photo.allSpecies"), !reelSpecies.size, () => reelSpecies.clear());
  Object.keys(speciesCounts)
    .sort((leftSpecies, rightSpecies) => speciesCounts[rightSpecies] - speciesCounts[leftSpecies])
    .forEach((speciesNameText) =>
      appendSpeciesChip(
        `${reelName(speciesNameText)} (${speciesCounts[speciesNameText]})`,
        reelSpecies.has(speciesNameText),
        () => {
          if (reelSpecies.has(speciesNameText)) reelSpecies.delete(speciesNameText);
          else reelSpecies.add(speciesNameText);
        },
      ),
    );
  renderReelInfo();
}
function reelVisitCount(count) {
  return count + (language === "ja" ? "" : " ") + t(count > 1 ? "stats.visits" : "stats.visit");
}
function reelCounts(visits, species) {
  const kinds = t(species > 1 ? "stats.species2" : "stats.species");
  return reelVisitCount(visits) + " · " + species + (language === "ja" ? "" : " ") + kinds;
}
function renderReelInfo() {
  const selectedVisits = reelVisits(),
    playbackRate = +$("reel-speed").value,
    speciesCount = new Set(selectedVisits.flatMap(visitSpeciesNames)).size;
  const durationSeconds =
    selectedVisits.reduce((totalSeconds, visit) => totalSeconds + reelSeconds(visit) / playbackRate, 0) +
    (selectedVisits.length ? 3.5 : 0);
  $("reel-info").textContent = reelRunning
    ? t("photo.makingTheVideoKeepThisScreenOpen")
    : selectedVisits.length
      ? `${reelCounts(selectedVisits.length, speciesCount)} · ${t("photo.theVideoLastsSAndTakesJustAsLong", { n: Math.max(1, Math.round(durationSeconds)) })}`
      : t("photo.noVisitsWithThatFilter");
  $("reel-create").disabled = !selectedVisits.length || reelRunning;
}
// a video made for another choice (day, species, speed, length) is dropped: it would be shared under the new name
const discardReelOnChange = () => {
  if (!reelRunning && reelBlob) showReelResult(null);
};
export function initReelChoices() {
  $("reel-day").addEventListener("input", () => {
    discardReelOnChange();
    renderReelSpecies();
  });
  ["reel-speed", "reel-seconds"].forEach((controlId) =>
    $(controlId).addEventListener("input", () => {
      discardReelOnChange();
      renderReelInfo();
    }),
  );
}
function showReelResult(videoBlob) {
  if (reelUrl) {
    URL.revokeObjectURL(reelUrl);
    reelUrl = null;
  }
  reelBlob = videoBlob;
  const videoElement = $("reel-video");
  if (videoBlob) {
    reelUrl = URL.createObjectURL(videoBlob);
    videoElement.src = reelUrl;
  } else {
    videoElement.pause();
    videoElement.removeAttribute("src");
  }
  videoElement.hidden = $("reel-save").hidden = !videoBlob;
}
export function initReelOpen() {
  $("reel-open").onclick = () => {
    renderReelOptions(true);
    showReelResult(null);
    openDialog("reel-dialog", undefined, $("reel-open"));
  };
}
export function closeReelDialog() {
  if (reelRunning) reelCancelled = true;
  $("reel-video").pause();
  closeDialog("reel-dialog");
}
export function initReelClose() {
  $("reel-close").onclick = () => {
    if (reelRunning) {
      reelCancelled = true;
      return;
    }
    closeReelDialog();
  };
}
let reelFileBase = "";
const newReelFileBase = () => {
  const speciesPart = reelSpecies.size ? [...reelSpecies].join("-") : "visitas",
    dayPart = $("reel-day").value === "all" ? "todo" : $("reel-day").value;
  return `resumen_${slugify(speciesPart)}_${dayPart}`;
};
export function initReelSave() {
  $("reel-save").onclick = () => {
    if (!reelBlob) return;
    const extension = (reelBlob.type || "").includes("webm") ? "webm" : "mp4";
    shareFiles(
      [[reelBlob, `${reelFileBase || newReelFileBase()}.${extension}`, !$("setting-keep-metadata").checked]],
      RUNTIME_DOM_NAMES.reelInfo,
    );
  };
}
export function initReelCreation() {
  async function createReel() {
    const selectedVisits = reelVisits();
    if (!selectedVisits.length || reelRunning) return;
    const mimeType = recordingMimeType(),
      reelCanvas = $("reel-canvas");
    if (mimeType === null || !reelCanvas.captureStream) {
      $("reel-info").textContent = t("photo.thisBrowserCanTMakeVideos");
      return;
    }
    if (watching) {
      $("reel-info").textContent = t("photo.pauseWatchingToMakeTheHighlightsTheDeviceNeeds");
      return;
    }
    reelRunning = true;
    reelCancelled = false;
    showReelResult(null);
    renderReelInfo();
    const fileBase = newReelFileBase();
    showText(RUNTIME_DOM_NAMES.reelClose, "photo.cancel");
    $("reel-progress").hidden = false;
    reelCanvas.hidden = false;
    $("reel-progress-fill").style.width = "0";
    const sourceVideo = $("reel-source"),
      playbackRate = +$("reel-speed").value;
    sourceVideo.muted = true;
    sourceVideo.preload = "auto";
    let videoUrl = null,
      recorder = null,
      videoTrack = null;
    try {
      // A visit whose video can't be read (or doesn't open) is left out: the others still make the video
      const openSourceVisit = async (visit) => {
        if (videoUrl) URL.revokeObjectURL(videoUrl);
        videoUrl = null;
        const videoBlob = await readableVideo(visit);
        if (!videoBlob) throw localizedError("error.unreadable");
        videoUrl = URL.createObjectURL(videoBlob);
        sourceVideo.src = videoUrl;
        await waitForEvent(sourceVideo, "loadedmetadata");
      };
      const omittedVisits = [];
      let includedVisits = [];
      for (const visit of selectedVisits) {
        if (reelCancelled) break;
        try {
          await openSourceVisit(visit);
          includedVisits = [visit];
          break;
        } catch (error) {
          omittedVisits.push(visit);
        }
      }
      if (!includedVisits.length)
        throw new Error(
          t(selectedVisits.length > 1 ? "visits.noneOfThoseVideosCouldBeRead" : "visits.thatVideoCouldnTBeRead"),
        );
      includedVisits = selectedVisits.filter((visit) => !omittedVisits.includes(visit));
      const videoScale = Math.min(1, 1280 / Math.max(sourceVideo.videoWidth || 1280, sourceVideo.videoHeight || 720));
      reelCanvas.width = Math.round(((sourceVideo.videoWidth || 1280) * videoScale) / 2) * 2;
      reelCanvas.height = Math.round(((sourceVideo.videoHeight || 720) * videoScale) / 2) * 2;
      const context = reelCanvas.getContext("2d"),
        widthPx = reelCanvas.width,
        heightPx = reelCanvas.height,
        scale = Math.min(widthPx, heightPx) / 720;
      const canvasStream = reelCanvas.captureStream(30);
      // both stopped in `finally`, whatever happens
      videoTrack = canvasStream.getVideoTracks()[0];
      recorder = mimeType
        ? new MediaRecorder(canvasStream, { mimeType: mimeType, videoBitsPerSecond: 5e6 })
        : new MediaRecorder(canvasStream);
      const chunks = [],
        recordingStopPromise = new Promise((resolve) => (recorder.onstop = resolve));
      recorder.ondataavailable = (chunkEvent) => {
        if (chunkEvent.data && chunkEvent.data.size) chunks.push(chunkEvent.data);
      };
      const durationSeconds =
          includedVisits.reduce((totalSeconds, visit) => totalSeconds + reelSeconds(visit) / playbackRate, 0) + 3.5,
        startedAt = performance.now();
      const showReelProgress = () =>
        ($("reel-progress-fill").style.width =
          Math.min(100, (performance.now() - startedAt) / 10 / durationSeconds) + "%");
      const speciesCounts = {};
      includedVisits.forEach((visit) =>
        visitSpeciesNames(visit).forEach((speciesNameText) => {
          speciesCounts[speciesNameText] = (speciesCounts[speciesNameText] || 0) + 1;
        }),
      );
      const selectedSpecies = [...reelSpecies],
        selectedDay = $("reel-day").value,
        speciesCount = Object.keys(speciesCounts).length;
      const title = selectedDay === "all" ? t("photo.allVisits") : formatDay(includedVisits[0].recordedAt);
      recorder.start(1000);
      await drawTitleCard(
        context,
        widthPx,
        heightPx,
        scale,
        !selectedSpecies.length
          ? [title, reelCounts(includedVisits.length, speciesCount)]
          : [
              displayNameList(selectedSpecies, hasOwnBirdNames(language) ? [...reelBirds.values()] : undefined),
              `${title} · ${reelVisitCount(includedVisits.length)}`,
            ],
        2000,
        await loadImage(includedVisits[0].thumb),
      );
      for (let visitIndex = 0; visitIndex < includedVisits.length && !reelCancelled; visitIndex++) {
        const visit = includedVisits[visitIndex];
        if (visitIndex)
          try {
            await openSourceVisit(visit);
          } catch (error) {
            omittedVisits.push(visit);
            continue;
          }
        sourceVideo.defaultPlaybackRate = sourceVideo.playbackRate = playbackRate;
        try {
          await sourceVideo.play();
        } catch (error) {
          omittedVisits.push(visit);
          continue;
        }
        const endSeconds = reelSeconds(visit);
        let lastVideoSeconds = -1,
          lastFrameAt = performance.now();
        while (!reelCancelled && !sourceVideo.ended && sourceVideo.currentTime < endSeconds) {
          if (sourceVideo.videoWidth) {
            context.fillStyle = "#000";
            context.fillRect(0, 0, widthPx, heightPx);
            drawContained(context, sourceVideo, sourceVideo.videoWidth, sourceVideo.videoHeight, widthPx, heightPx);
            drawCaption(context, visit, visitIndex, includedVisits.length, playbackRate, widthPx, heightPx, scale);
          }
          if (sourceVideo.currentTime !== lastVideoSeconds) {
            lastVideoSeconds = sourceVideo.currentTime;
            lastFrameAt = performance.now();
          } else if (performance.now() - lastFrameAt > 3000)
            // a clip that stops decoding shouldn't hang the reel
            break;
          showReelProgress();
          await nextFrame();
        }
        sourceVideo.pause();
      }
      const speciesLines = Object.entries(speciesCounts)
        .sort((firstSpeciesCount, secondSpeciesCount) => secondSpeciesCount[1] - firstSpeciesCount[1])
        .slice(0, 5)
        .map(([speciesNameText, visitCount]) => `${reelName(speciesNameText)} × ${visitCount}`);
      await drawTitleCard(
        context,
        widthPx,
        heightPx,
        scale,
        [selectedSpecies.length !== 1 ? t("photo.speciesThatCameBy") : "Pajaritos", ...speciesLines],
        1500,
        null,
      );
      recorder.stop();
      await recordingStopPromise;
      if (reelCancelled) {
        $("reel-info").textContent = t("photo.canceled");
        return;
      }
      const result = await stripMetadata(new Blob(chunks, { type: recorder.mimeType || mimeType || "video/mp4" }));
      if (!result) throw new Error(t("visits.theVideoCanTBeRead"));
      showReelResult(result);
      reelFileBase = fileBase;
      reelRunning = false;
      renderReelInfo();
      if (omittedVisits.length)
        $("reel-info").textContent +=
          " " +
          t(
            omittedVisits.length > 1
              ? "visits.visitsWereLeftOutTheirVideosCanTBe"
              : "visits.oneVisitWasLeftOutItsVideoCanT",
            { n: omittedVisits.length },
          );
    } catch (error) {
      $("reel-info").textContent = t("photo.couldnTMakeTheHighlights", { e: technicalDetail(error) });
    } finally {
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch (error) {}
      }
      if (videoTrack) videoTrack.stop();
      if (videoUrl) URL.revokeObjectURL(videoUrl);
      sourceVideo.removeAttribute("src");
      sourceVideo.load();
      reelRunning = false;
      showText(RUNTIME_DOM_NAMES.reelClose, "watch.close");
      $("reel-progress").hidden = reelCanvas.hidden = true;
      $("reel-create").disabled = false;
      updateIfIdle();
    }
  }
  $("reel-create").onclick = createReel;
}
