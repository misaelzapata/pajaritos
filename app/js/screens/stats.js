// Visit statistics and their display.
import { $ } from "../core/dom.js";
import { currentCountry } from "../country/selection.js";
import { isPublicSite } from "../core/env.js";
import { showTab } from "../ui/tabs.js";
import { median } from "../core/geometry.js";
import japanese from "../../locales/ja-display.js";
import { displayLocale, language, t } from "../i18n/i18n.js";
import { formatDistance, formatDuration, joinDisplayNames } from "../i18n/format.js";
import { isNamedSpecies } from "../i18n/species-names.js";
import { HISTORY_KEY } from "../storage/local-storage.js";
import { visits } from "../storage/visit-store.js";
import { isVisitListed, visitThumbnail } from "../visits/visit-info.js";
import { speciesIndex } from "../visits/species-index.js";
import { historyRow, readHistory } from "../visits/history.js";
import { albumProgress, checklist, loadChecklist } from "../species/checklist.js";
import { albumPercentage, speciesAlbumMissingHtml, speciesAlbumProgressHtml } from "./species-album.js";
import { mountStats } from "./stats-dashboard.js";
import { filterFromAlbum } from "./visits-list.js";
let firstStatsView = true;
export function renderStats() {
  const retained = visits.filter(isVisitListed);
  let visitHistory = readHistory();
  // Initializes history from stored visits on the first load.
  if (!visitHistory) {
    visitHistory = retained.slice().reverse().map(historyRow);
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(visitHistory));
    } catch (caughtError) {}
  }
  const index = speciesIndex(retained, visitHistory, () => {
    if (!$("stats-view").hidden) renderStats();
  });
  visitHistory = visitHistory.map((row) => {
    const copy = row.slice();
    copy[2] = index.historyKeys(row);
    return copy;
  });
  const statsPanel = $("stats-history");
  const archive = $("stats-archive");
  archive.hidden = !visitHistory.length;
  if (firstStatsView && !isPublicSite()) archive.open = true;
  firstStatsView = false;
  mountStats({
    entries: visitHistory.map(([time, , names]) => ({ time, names })),
    files: retained.map((visit) => ({
      time: visit.recordedAt,
      names: index.visitKeys(visit),
      image(key) {
        for (const name of index.item(key).aliases) {
          const image = visitThumbnail(visit, name);
          if (image) return image;
        }
      },
    })),
    label: index.label,
    openVisits(key, range) {
      const { aliases, bird } = index.item(key);
      filterFromAlbum([...aliases], range, bird);
      showTab("visits");
      $("tab-visits").focus({ preventScroll: true });
    },
  });
  archive.ontoggle = () => {
    if (archive.open && !statsPanel.childElementCount) renderStats();
  };
  if (!archive.open || !visitHistory.length) {
    statsPanel.replaceChildren();
    return;
  }
  // The complete archive needs the regional checklist. Skip it when only the summary is visible.
  if (currentCountry === "AR" && !checklist)
    loadChecklist().then((loaded) => loaded && !$("stats-view").hidden && archive.open && renderStats());
  const escapeText = (text) =>
    String(text).replace(
      /[&<>"']/g,
      (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character],
    );
  const todayKey = new Date().toDateString(),
    units = language === "ja" ? japanese : { second: " s", minute: " min", hour: " h" },
    formatChartDuration = (seconds) =>
      seconds < 60
        ? Math.round(seconds) + units.second
        : seconds < 3600
          ? Math.round(seconds / 60) + units.minute
          : (Math.round(seconds / 360) / 10).toLocaleString(displayLocale()) + units.hour;
  const speciesStats = Object.create(null);
  for (const [visitedAt, durationSeconds, speciesNames, distanceMeters] of visitHistory)
    for (const speciesNameText of speciesNames) {
      const speciesSummary = (speciesStats[speciesNameText] ||= {
        n: 0,
        seconds: 0,
        lastVisitedAt: 0,
        firstVisitedAt: visitedAt,
        dist: [],
      });
      speciesSummary.n++;
      speciesSummary.seconds += durationSeconds;
      speciesSummary.lastVisitedAt = Math.max(speciesSummary.lastVisitedAt, visitedAt);
      speciesSummary.firstVisitedAt = Math.min(speciesSummary.firstVisitedAt, visitedAt);
      if (distanceMeters) speciesSummary.dist.push(distanceMeters);
    }
  const namedSpeciesStats = Object.entries(speciesStats)
    .filter(([speciesNameText]) => isNamedSpecies(speciesNameText))
    .sort((leftSpeciesSummary, rightSpeciesSummary) => rightSpeciesSummary[1].n - leftSpeciesSummary[1].n);
  const visitsByHour = Array(24).fill(0);
  visitHistory.forEach(([visitedAt]) => visitsByHour[new Date(visitedAt).getHours()]++);
  const recentDays = [...Array(14)].map((unusedValue, dayIndex) => {
    const dayDate = new Date();
    dayDate.setHours(0, 0, 0, 0);
    dayDate.setDate(dayDate.getDate() - 13 + dayIndex);
    return dayDate;
  });
  const visitsByDay = recentDays.map(
    (dayDate) =>
      visitHistory.filter(([visitedAt]) => new Date(visitedAt).toDateString() === dayDate.toDateString()).length,
  );
  const chartHtml = (counts, labelAt, descriptionAt, chartTitle) => {
    const maxCount = Math.max(1, ...counts),
      isDense = counts.length > 10;
    // Bars fit their counts so a 24-hour chart fits at 320 px. Exceptionally large counts scroll rather than squeeze labels.
    const barWidthPx = isDense
        ? Math.max(9, String(maxCount).length * 5 - 1)
        : Math.max(20, String(maxCount).length * 7 + 4),
      barGapPx = counts.length > 14 ? 1 : isDense ? 2 : 4;
    return (
      `<div class="chart-scroll" tabindex="0" role="region" aria-label="${chartTitle}"><div class="bar-chart${
        isDense ? " is-dense" : ""
      }" style="--bar-columns:${counts.length};--bar-width:${barWidthPx}px;--bar-gap:${barGapPx}px">` +
      counts
        .map(
          (visitCount, barIndex) =>
            `<div class="bar-column" role="img" aria-label="${descriptionAt(
              barIndex,
            )}: ${visitCount} ${t(visitCount === 1 ? "stats.visit" : "stats.visits")}"><div class="bar-area"><i style="height:${Math.round(
              (visitCount / maxCount) * 100,
            )}%">${
              visitCount ? `<b class="bar-count">${visitCount}</b>` : ""
            }</i></div><small>${labelAt(barIndex)}</small></div>`,
        )
        .join("") +
      "</div></div>"
    );
  };
  const longestVisit = visitHistory.reduce((currentHistoryEntry, candidateHistoryEntry) =>
      candidateHistoryEntry[1] > currentHistoryEntry[1] ? candidateHistoryEntry : currentHistoryEntry,
    ),
    mostBirdsVisit = visitHistory.reduce((currentHistoryEntry, candidateHistoryEntry) =>
      (candidateHistoryEntry[4] || 1) > (currentHistoryEntry[4] || 1) ? candidateHistoryEntry : currentHistoryEntry,
    );
  const closestVisit = visitHistory
    .filter((historyEntry) => historyEntry[3])
    .reduce(
      (currentHistoryEntry, candidateHistoryEntry) =>
        !currentHistoryEntry || candidateHistoryEntry[3] < currentHistoryEntry[3]
          ? candidateHistoryEntry
          : currentHistoryEntry,
      null,
    );
  const formatDate = (visitedAt) =>
    new Date(visitedAt).toLocaleDateString(displayLocale(), {
      day: "numeric",
      month: "short",
      year: new Date(visitedAt).getFullYear() === new Date().getFullYear() ? undefined : "numeric",
    });
  const newSpeciesStats = namedSpeciesStats
    .slice()
    .sort(
      (leftSpeciesSummary, rightSpeciesSummary) =>
        rightSpeciesSummary[1].firstVisitedAt - leftSpeciesSummary[1].firstVisitedAt,
    )
    .slice(0, 5);
  const todayCount = visitHistory.filter(([visitedAt]) => new Date(visitedAt).toDateString() === todayKey).length;
  const maxVisitCount = namedSpeciesStats.length ? namedSpeciesStats[0][1].n : 1,
    album =
      currentCountry === "AR" &&
      checklist &&
      albumProgress(
        checklist,
        Object.keys(speciesStats).map((key) => index.item(key).name),
      );
  statsPanel.innerHTML = `
  <div class="card"><h3>${t("stats.inTotal")}</h3><div class="stats-totals">
    <div><b>${visitHistory.length}</b><span>${t(visitHistory.length === 1 ? "stats.visit" : "stats.visits")}</span></div><div><b>${
      album ? album.seenCount : namedSpeciesStats.length
    }</b><span>${album ? t("stats.ofSpecies", { total: albumPercentage(album) }) : t("stats.species2")}</span></div>
    <div><b>${formatChartDuration(
      visitHistory.reduce((totalSeconds, historyEntry) => totalSeconds + historyEntry[1], 0),
    )}</b><span>${t("stats.withBirds")}</span></div>
    <div><b>${todayCount}</b><span>${t(todayCount === 1 ? "stats.visitToday" : "stats.visitsToday")}</span></div></div></div>
  <div class="card"><h3>${t(album ? "stats.albumOfSpecies" : "stats.species3")}</h3>${
    album ? speciesAlbumProgressHtml(album) : ""
  }<table class="stats-species">${
    namedSpeciesStats
      .map(
        ([speciesNameText, speciesSummary]) => `<tr><td>${escapeText(
          index.label(speciesNameText),
        )}<span class="species-bar" style="width:${Math.round((speciesSummary.n / maxVisitCount) * 100)}%"></span></td>
    <td>${speciesSummary.n} ${t(speciesSummary.n > 1 ? "stats.visits" : "stats.visit")}<small>${formatChartDuration(
      speciesSummary.seconds,
    )}${
      speciesSummary.dist.length
        ? " · " + t("visits.away", { d: formatDistance(median(speciesSummary.dist), displayLocale()) })
        : ""
    }</small></td>
    <td><small>${t("stats.last")}<span class="stats-date">${formatDate(speciesSummary.lastVisitedAt)}</span></small></td></tr>`,
      )
      .join("") || `<tr><td colspan="3">${t("stats.noSpeciesRecognizedYet")}</td></tr>`
  }</table>${album ? speciesAlbumMissingHtml(checklist, album) : ""}</div>
  <div class="card"><h3>${t("stats.whatTimeDoTheyCome")}</h3>${chartHtml(
    visitsByHour,
    (hourIndex) => (hourIndex % 3 ? "" : hourIndex + (language === "ja" ? japanese.oclock : "h")),
    (hourIndex) => hourIndex + (language === "ja" ? japanese.oclock : " h"),
    t("stats.visitsPerHour"),
  )}</div>
  <div class="card"><h3>${t("stats.last14Days")}</h3>${chartHtml(
    visitsByDay,
    (dayIndex) => recentDays[dayIndex].getDate(),
    (dayIndex) => formatDate(recentDays[dayIndex]),
    t("stats.visitsPerDay"),
  )}</div>
  <div class="card"><h3>${t("stats.records")}</h3><ul class="stats-records">
    <li>${t("stats.longestVisit")} <b>${formatDuration(longestVisit[1])}</b> <small>(${escapeText(
      joinDisplayNames(longestVisit[2].map((key) => index.label(key))),
    )}, ${formatDate(longestVisit[0])})</small></li>
    <li>${t("stats.mostBirdsAtOnce")} <b>${mostBirdsVisit[4] || 1}</b> <small>(${formatDate(
      mostBirdsVisit[0],
    )})</small></li>
    ${
      closestVisit
        ? `<li>${t("stats.closestOne")} <b>${formatDistance(
            closestVisit[3],
            displayLocale(),
          )}</b> <small>(${escapeText(index.label(closestVisit[2][0]))}, ${formatDate(closestVisit[0])})</small></li>`
        : ""
    }
    ${
      newSpeciesStats.length
        ? `<li>${t("stats.newSpecies")} ${newSpeciesStats
            .map(
              ([speciesNameText, speciesSummary]) =>
                `<b>${escapeText(index.label(speciesNameText))}</b> <small>${formatDate(speciesSummary.firstVisitedAt)}</small>`,
            )
            .join(", ")}</li>`
        : ""
    }
  </ul><p class="notice">${t("stats.distancesAreRoughTheyComeFromEachSpeciesTypical")}</p></div>`;
}
