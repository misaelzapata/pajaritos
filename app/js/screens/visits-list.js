// Visit list rendering, selection and actions.
import { $, iconHtml } from "../core/dom.js";
import { isPublicSite } from "../core/env.js";
import { displayLocale, t } from "../i18n/i18n.js";
import { formatDistance, formatDuration, formatTime } from "../i18n/format.js";
import { createVisitWindow } from "./visit-window.js";
import { displayName, speciesName } from "../i18n/species-names.js";
import { fillNameLine } from "../ui/name-line.js";
import {
  changeVisit,
  deleteStoredVisit,
  memoryOnlyIds,
  removeVisitFromList,
  storedVisitsRead,
  visits,
} from "../storage/visit-store.js";
import {
  birdCountSuffix,
  isVisitListed,
  visitHasSpecies,
  visitLabel,
  visitPhotos,
  visitSpeciesNames,
} from "../visits/visit-info.js";

import { speciesIndex } from "../visits/species-index.js";
import { readyVideo, videoStates } from "../visits/stored-video.js";
import { isDownloaded, isSafelySaved } from "../export/saved-state.js";
import { shareVisit } from "../export/share-batch.js";
import { setVisitConfirmation } from "../photos/photo-recheck.js";
import { openVisitDialog } from "./visit-dialog.js";
import { isSpeciesChoiceOpen, speciesChoiceElement } from "./species-choice.js";
import { openPhotoDialog } from "./photo-dialog.js";
import {
  canChooseVisit,
  chooseVisits,
  choosingVisits,
  chosenVisitIds,
  isVisitUnsaved,
  renderChosenVisits,
  renderSaveButton,
  setChoosingVisits,
} from "./save-button.js";

import { renderDeleteSaved } from "./delete-visits.js";
let isUnconfirmedListOpen = false;
function unconfirmedVisitList(unconfirmedVisits) {
  const detailsElement = document.createElement("details"),
    summaryElement = document.createElement("summary"),
    visitGrid = document.createElement("div");
  detailsElement.className = "is-unconfirmed";
  detailsElement.open = isUnconfirmedListOpen;
  visitGrid.className = "visit-grid";
  summaryElement.textContent = t("visits.unconfirmedCount", { n: unconfirmedVisits.length });
  const renderUnconfirmedVisits = () => {
    if (detailsElement.open && !visitGrid.childElementCount)
      unconfirmedVisits.slice(0, 24).forEach((visit) => visitGrid.appendChild(visitCard(visit, unconfirmedVisits)));
  };
  detailsElement.ontoggle = () => {
    isUnconfirmedListOpen = detailsElement.open;
    renderUnconfirmedVisits();
  };
  detailsElement.append(summaryElement, visitGrid);
  if (unconfirmedVisits.length > 24) {
    const all = document.createElement("button");
    all.textContent = t("visits.showFilters") + " · " + unconfirmedVisits.length;
    all.onclick = () => $("visit-only-unconfirmed").click();
    detailsElement.append(all);
  }
  renderUnconfirmedVisits();
  return detailsElement;
}
let onlyPending = false,
  reelCandidates = [];
export function filteredReelIds() {
  return new Set(reelCandidates.map((visit) => String(visit.id)));
}
// History records [start time, seconds, species names, distance or null, maximum bird count] separately from media.
// Statistics therefore survive video deletion; see visits/history.js.
export let speciesFilter = "all",
  listMode = "videos",
  photoUrls = [];
// visits.notSaved counts exportable unsaved visits; visits.saved2 counts saved and downloaded visits.
// Chip counts respect the other filters. The tab badge still covers all pending visits.
let saveFilter = "all";
let albumSelection = null,
  visitWindow = null,
  refreshGuide = null;
export function onAlbumChange(refresh) {
  refreshGuide = refresh;
}
export function filterFromAlbum(names, range, bird) {
  if (!visitWindow) initVisitMode();
  visitWindow.reset();
  visitWindow.restore(range);
  onlyPending = false;
  albumSelection = names.length > 1 || bird ? { aliases: new Set(names), bird } : null;
  speciesFilter = names[0] || "all";
  saveFilter = "all";
  listMode = "videos";
  listDirty = true;
}
export function selectedSpeciesNames() {
  return albumSelection ? [...albumSelection.aliases] : speciesFilter === "all" ? [] : [speciesFilter];
}
function matchesSpecies(visit) {
  if (!albumSelection) return visitHasSpecies(visit, speciesFilter);
  for (const name of albumSelection.aliases) {
    if (visitHasSpecies(visit, name, albumSelection.bird)) return true;
  }
  return false;
}
const SAVE_FILTERS = {
  all: () => true,
  unsaved: (visit) => isVisitUnsaved(visit),
  saved: (visit) => isSafelySaved(visit) || isDownloaded(visit),
};
function renderSaveFilters(shownVisits) {
  const filters = $("saved-state-chips"),
    focusedFilter = filters.contains(document.activeElement) ? document.activeElement.dataset.species : null;
  filters.innerHTML = "";
  filters.hidden = !visits.some(isVisitListed) || listMode !== "videos";
  if (filters.hidden) return;
  Object.entries(SAVE_FILTERS).forEach(([key, matchesFilter]) => {
    const button = document.createElement("button");
    button.textContent =
      t({ all: "visits.all", unsaved: "visits.notSaved", saved: "visits.saved2" }[key]) +
      " · " +
      shownVisits.filter(matchesFilter).length;
    button.dataset.species = key;
    button.classList.toggle("is-on", key === saveFilter);
    button.setAttribute("aria-pressed", key === saveFilter);
    button.onclick = () => {
      saveFilter = key;
      visitWindow.restart();
      renderVisits();
    };
    filters.appendChild(button);
    if (key === focusedFilter) button.focus({ preventScroll: true });
  });
}
// The date and saved-state filters change counts, never the identity of a species chip.
function renderFilterChips(listedVisits, allListed) {
  const index = speciesIndex(allListed, [], renderVisits);
  const counts = new Map();
  const selected = albumSelection ? Symbol() : speciesFilter;
  let selectedItem;
  for (const visit of listedVisits) {
    const labels = new Set();
    const names = visitSpeciesNames(visit);
    for (const [i, key] of index.visitKeys(visit, names).entries()) {
      const name = names[i];
      if (albumSelection?.aliases.has(name) && visitHasSpecies(visit, name, albumSelection.bird)) {
        selectedItem ||= key;
        labels.add(selected);
      } else labels.add(key);
    }
    for (const key of labels) counts.set(key, (counts.get(key) || 0) + 1);
  }
  if (selected !== "all" && !counts.has(selected)) counts.set(selected, 0);
  const rows = [...counts].sort((left, right) => right[1] - left[1]);
  const chips = $("species-chips");
  const focus = chips.contains(document.activeElement) ? document.activeElement.dataset.species : null;
  chips.replaceChildren();
  if (rows.length < 2 && selected === "all") return;
  for (const [key, count] of [["all", listedVisits.length], ...rows]) {
    const active = key === selected;
    const id = active && albumSelection ? selectedItem || speciesFilter : key;
    const item = index.item(id);
    const name = item?.name || id;
    const bird = active && albumSelection ? albumSelection.bird : item?.bird;
    const button = document.createElement("button");
    const label = id === "all" ? t("visits.all") : bird && !item?.bird ? speciesName(bird) : index.label(id);
    button.textContent = label + " · " + count;
    button.title = button.textContent;
    button.dataset.species = id;
    button.classList.toggle("is-on", active);
    button.setAttribute("aria-pressed", active);
    button.onclick = () => {
      if (!active) {
        const aliases = item?.aliases || new Set([name]);
        albumSelection = bird || aliases.size > 1 ? { aliases, bird } : null;
        speciesFilter = name;
      }
      visitWindow.restart();
      renderVisits();
    };
    chips.appendChild(button);
    if (id === focus) button.focus({ preventScroll: true });
  }
}
function photoSrc(photo) {
  if (!photo.photo) return photo.thumb || "";
  const photoUrl = URL.createObjectURL(photo.photo);
  photoUrls.push(photoUrl);
  return photoUrl;
}
function visitCard(visit, history) {
  const cardElement = document.createElement("div");
  cardElement.className = "visit-card";
  cardElement._c = visit;
  const thumbnailImage = document.createElement("img");
  thumbnailImage.src = visit.thumb || "";
  thumbnailImage.alt = "";
  thumbnailImage.loading = "lazy";
  thumbnailImage.decoding = "async";
  const thumbnailButton = document.createElement("button");
  thumbnailButton.type = "button";
  thumbnailButton.className = "thumbnail-button";
  thumbnailButton.setAttribute(
    "aria-label",
    t(choosingVisits ? "visits.select2" : "visits.seeThePhotoOf", {
      n: visitLabel(visit),
      h: formatTime(visit.recordedAt),
    }),
  );
  thumbnailButton.onclick = () => {
    if (!choosingVisits) openPhotoDialog(visitPhotos(visit)[0]);
  };
  thumbnailButton.appendChild(thumbnailImage);
  // While selecting, a card tap toggles its visit; renderChosenVisits updates the thumbnail button.
  cardElement.addEventListener("click", () => {
    if (choosingVisits && canChooseVisit(visit)) chooseVisits([visit], !chosenVisitIds.has(String(visit.id)));
  });
  if (choosingVisits && !canChooseVisit(visit)) {
    thumbnailButton.disabled = true;
    cardElement.classList.add("is-ineligible");
  }
  const informationElement = document.createElement("div");
  informationElement.className = "visit-info";
  const speciesElement = document.createElement("div");
  speciesElement.className = "species-name";
  speciesElement.append(fillNameLine(document.createElement("span"), visitLabel(visit)));
  // Under the name: who named it, and for a name the models gave, its scientific name (never another likely species,
  // never the model's probability).
  const classificationLines =
    visit.personSpecies && !visit.personSpecies.none
      ? [t("visits.chosenByYou")]
      : !visit.personSpecies && visit.species && visit.species.sure
        ? [visit.species.sci]
        : [];
  for (const classificationLine of classificationLines.filter(Boolean)) {
    const classificationElement = document.createElement("i");
    classificationElement.textContent = classificationLine;
    speciesElement.appendChild(classificationElement);
  }
  const detailsElement = document.createElement("small");
  detailsElement.textContent =
    formatTime(visit.recordedAt) +
    " · " +
    formatDuration(visit.durationSeconds) +
    (visit.distanceMeters
      ? " · " + t("visits.away", { d: formatDistance(visit.distanceMeters, displayLocale()) })
      : "") +
    (visit.maxBirds > 1 ? t("visits.birds2", { n: visit.maxBirds }) : "") +
    t(visit.saved === "shared" ? "visits.shared" : "") +
    t(
      { missing: "visits.videoLost", unreadable: "visits.couldnTBeRead" }[
        (videoStates.get(String(visit.id)) || {}).kind
      ] || "",
    );
  informationElement.append(speciesElement, detailsElement);
  if (visit.source === "video") {
    const sourceTag = document.createElement("span");
    sourceTag.className = "source-tag";
    sourceTag.textContent = t("visits.fromVideo");
    informationElement.appendChild(sourceTag);
  }
  // The card mark distinguishes a download from a saved copy because a downloaded file may not have been retained.
  const saveBadge = isSafelySaved(visit)
    ? ["is-saved", "visits.saved"]
    : isDownloaded(visit)
      ? ["is-downloaded", "visits.downloaded"]
      : null;
  if (saveBadge) {
    const badge = document.createElement("span");
    badge.className = "saved-badge " + saveBadge[0];
    badge.textContent = t(saveBadge[1]);
    informationElement.appendChild(badge);
  }
  const selectionMark = document.createElement("span");
  selectionMark.className = "selection-check";
  selectionMark.setAttribute("aria-hidden", "true");
  cardElement.appendChild(selectionMark);
  const actionsElement = document.createElement("div");
  actionsElement.className = "actions";
  const viewButton = document.createElement("button");
  viewButton.textContent = t("visits.play");
  viewButton.onclick = () => openVisitDialog(visit, history);
  const saveButton = document.createElement("button");
  saveButton.className = "save-button";
  saveButton.innerHTML = iconHtml("save") + '<span class="button-label">' + t("visits.save") + "</span>";
  // Opening prepares an unchecked video through showVisitVideo; the next tap can save it.
  saveButton.setAttribute("aria-label", t("visits.save"));
  saveButton.onclick = () => {
    if (!readyVideo(visit)) openVisitDialog(visit, history);
    else shareVisit(visit);
  };
  const deleteButton = document.createElement("button");
  deleteButton.innerHTML = iconHtml("delete");
  deleteButton.setAttribute("aria-label", t("visits.delete"));
  // Deletion requires two taps to prevent accidental removal.
  deleteButton.onclick = () => {
    if (!deleteButton.dataset.armed) {
      deleteButton.dataset.armed = 1;
      deleteButton.textContent = t("visits.delete2");
      deleteButton.classList.add("button-danger");
      setTimeout(() => {
        delete deleteButton.dataset.armed;
        deleteButton.innerHTML = iconHtml("delete");
        deleteButton.classList.remove("button-danger");
      }, 4000);
      return;
    }
    const visitIndex = visits.indexOf(visit);
    if (visitIndex >= 0) removeVisitFromList(visitIndex);
    deleteStoredVisit(visit.id);
    renderVisits();
  };
  if (memoryOnlyIds.has(String(visit.id))) {
    const storageNoticeElement = document.createElement("small");
    storageNoticeElement.style.color = "var(--error)";
    storageNoticeElement.textContent = t("visits.couldnTSaveItInTheAppSaveIt");
    informationElement.appendChild(storageNoticeElement);
  }
  actionsElement.append(viewButton, saveButton, deleteButton);
  cardElement.append(thumbnailButton, informationElement, actionsElement);
  if (isSpeciesChoiceOpen(visit)) cardElement.appendChild(speciesChoiceElement(visit));
  // A failed photo recheck or an unconfirmed visit keeps the record folded.
  if (visit.uncertainBird || visit.unconfirmed) {
    const confirmationElement = document.createElement("div");
    confirmationElement.className = "doubt-bar";
    confirmationElement.innerHTML = "<span>" + t("visits.wasItABird") + "</span>";
    const confirmButton = document.createElement("button");
    confirmButton.textContent = t(visit.unconfirmed ? "visits.yesItWasABird" : "visits.yes");
    confirmButton.onclick = () => {
      changeVisit(visit, "confirmed", true);
      setVisitConfirmation(visit, false, { by: "person" });
    };
    confirmationElement.append(confirmButton);
    // Keeps the visit and collapses its card.
    if (!visit.unconfirmed) {
      const hideButton = document.createElement("button");
      hideButton.textContent = t("visits.noHide");
      hideButton.onclick = () => setVisitConfirmation(visit, true, { by: "person", bird: false });
      confirmationElement.append(hideButton);
    }
    cardElement.appendChild(confirmationElement);
  }
  return cardElement;
}
function photoCard(photo) {
  const cardElement = document.createElement("figure");
  cardElement.className = "photo-card";
  const thumbnailImage = document.createElement("img");
  thumbnailImage.src = photo.thumb || photoSrc(photo);
  thumbnailImage.loading = "lazy";
  // Loads the full photo only when opened.
  thumbnailImage.decoding = "async";
  thumbnailImage.alt = "";
  const thumbnailButton = document.createElement("button");
  thumbnailButton.type = "button";
  thumbnailButton.className = "thumbnail-button";
  thumbnailButton.setAttribute(
    "aria-label",
    t("visits.seeThePhotoOf", { n: displayName(photo.name, photo.scientific), h: formatTime(photo.recordedAt) }),
  );
  thumbnailButton.onclick = () => openPhotoDialog(photo);
  thumbnailButton.appendChild(thumbnailImage);
  const captionElement = document.createElement("figcaption"),
    speciesElement = document.createElement("div"),
    timeElement = document.createElement("small");
  speciesElement.className = "species-name";
  speciesElement.append(fillNameLine(document.createElement("span"), displayName(photo.name, photo.scientific)));
  timeElement.textContent = formatTime(photo.recordedAt);
  captionElement.append(speciesElement, timeElement);
  cardElement.append(thumbnailButton, captionElement);
  return cardElement;
}
// Rebuilds the visible visits panel at most once per frame, avoiding repeated work when a visit ends.
// The save controls, badge and saved-visit deletion count remain current while the panel is hidden.
export let listDirty = false,
  listFrameRequest = 0;
export function renderVisits() {
  refreshGuide?.();
  if (!$("panel-visits").classList.contains("is-active")) {
    listDirty = true;
    renderSaveButton();
    renderDeleteSaved();
    return;
  }
  if (!listFrameRequest) listFrameRequest = requestAnimationFrame(renderVisitsNow);
}
export function renderVisitsNow() {
  cancelAnimationFrame(listFrameRequest);
  listFrameRequest = 0;
  listDirty = false;
  photoUrls.forEach((photoUrl) => URL.revokeObjectURL(photoUrl));
  photoUrls = [];
  const listedVisits = visits.filter(isVisitListed),
    unconfirmedVisits = visits.filter((visit) => visit.unconfirmed);
  if (!visitWindow) initVisitMode();
  const videos = listMode === "videos";
  if (!videos || choosingVisits || !unconfirmedVisits.length) onlyPending = false;
  else if (!listedVisits.length) onlyPending = true;
  const currentVisits = onlyPending ? unconfirmedVisits : listedVisits;
  const datedVisits = visitWindow.dated(currentVisits);
  if (speciesFilter !== "all" && !listedVisits.some(matchesSpecies)) {
    speciesFilter = "all";
    albumSelection = null;
    visitWindow.restart();
  }
  const bySaveState = videos ? datedVisits.filter(SAVE_FILTERS[saveFilter]) : datedVisits;
  renderFilterChips(bySaveState, currentVisits);
  renderSaveFilters(datedVisits.filter(matchesSpecies));
  // Until the stored visits are read, an empty list would say no bird ever came.
  $("visits-reading").hidden = storedVisitsRead !== "reading";
  $("visits-read-failed").hidden = storedVisitsRead !== "failed";
  $("visits-empty").hidden = storedVisitsRead !== "read" || listedVisits.length > 0 || unconfirmedVisits.length > 0;
  $("list-mode").hidden = !listedVisits.length;
  $("show-videos").classList.toggle("is-on", listMode === "videos");
  $("show-photos").classList.toggle("is-on", listMode === "photos");
  $("show-videos").setAttribute("aria-pressed", String(videos));
  $("show-photos").setAttribute("aria-pressed", String(!videos));
  $("panel-visits").classList.toggle("is-showing-photos", !videos);
  $("save-panel").hidden = onlyPending || !videos;
  $("choose-visits").hidden = !listedVisits.length || listMode !== "videos" || onlyPending;
  const filteredVisits = onlyPending ? datedVisits : bySaveState.filter(matchesSpecies);
  reelCandidates = videos && !onlyPending && !choosingVisits ? filteredVisits : [];
  const groups = visitWindow.groups(filteredVisits, listedVisits, {
    choosing: choosingVisits,
    pending: unconfirmedVisits.length,
    onlyPending,
    filtered: speciesFilter !== "all" || (videos && saveFilter !== "all"),
    videos,
  });
  const listElement = $("visit-list");
  listElement.innerHTML = "";
  groups.forEach(({ label: dayLabel, visible, all: dayVisits }) => {
    const headingElement = document.createElement("div");
    headingElement.className = "visit-day";
    headingElement.textContent =
      dayLabel + " · " + dayVisits.length + t(dayVisits.length > 1 ? "visits.visits" : "visits.visit");
    listElement.appendChild(headingElement);
    // Selection toggles all currently shown unsaved visits for this day.
    const unsaved = choosingVisits && !visitWindow.isReviewing() ? dayVisits.filter(isVisitUnsaved) : [];
    if (unsaved.length) {
      const button = document.createElement("button");
      button.className = "choose-day";
      button._cs = unsaved;
      button.onclick = () => chooseVisits(unsaved, !unsaved.every((visit) => chosenVisitIds.has(String(visit.id))));
      listElement.appendChild(button);
    }
    const groupElement = document.createElement("div");
    groupElement.className = "visit-grid" + (listMode === "photos" ? " is-large" : "");
    visible.forEach((visit) => {
      if (listMode !== "photos") {
        // A filter can hide a different species between two visits, breaking the run.
        groupElement.appendChild(visitCard(visit, onlyPending ? unconfirmedVisits : listedVisits));
        return;
      }
      visitPhotos(visit)
        .filter(
          (photo) =>
            speciesFilter === "all" ||
            photo.name === speciesFilter ||
            albumSelection?.aliases.has(photo.name) ||
            visitSpeciesNames(visit).length < 2,
        )
        .forEach((photo) => groupElement.appendChild(photoCard(photo)));
    });
    listElement.appendChild(groupElement);
  });
  if ((listedVisits.length || unconfirmedVisits.length) && !groups.length) {
    const paragraph = document.createElement("p");
    paragraph.className = "notice";
    paragraph.textContent = t("photo.noVisitsWithThatFilter");
    listElement.appendChild(paragraph);
  }
  // Keep the private camera's familiar folded queue, with a bounded first batch.
  if (
    !isPublicSite() &&
    videos &&
    !onlyPending &&
    unconfirmedVisits.length &&
    !choosingVisits &&
    speciesFilter === "all" &&
    saveFilter === "all" &&
    !visitWindow.isDated()
  ) {
    listElement.append(unconfirmedVisitList(unconfirmedVisits));
  }
  $("reel-open").hidden = !reelCandidates.length;
  renderChosenVisits();
  renderSaveButton();
  renderDeleteSaved();
}
export function refreshVisitSelection() {
  visitWindow?.refreshSelection();
}
export function initVisitMode() {
  visitWindow = createVisitWindow({
    redraw: renderVisits,
    chosen: chosenVisitIds,
    canChoose: canChooseVisit,
    change: chooseVisits,
    toggleUnconfirmed() {
      onlyPending = !onlyPending;
      speciesFilter = saveFilter = "all";
      albumSelection = null;
    },
    clearFilters() {
      onlyPending = false;
      speciesFilter = saveFilter = "all";
      albumSelection = null;
    },
  });
  $("show-videos").onclick = () => {
    if (listMode === "videos") return;
    visitWindow.restart();
    listMode = "videos";
    renderVisits();
  };
  $("show-photos").onclick = () => {
    if (listMode === "photos" || (choosingVisits && $("show-photos").disabled)) return;
    visitWindow.restart();
    listMode = "photos";
    if (choosingVisits) setChoosingVisits(false);
    else renderVisits();
  };
}
