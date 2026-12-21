// The family's species album and suggestions from the national checklist.
import { escapeHtml } from "../core/dom.js";
import { hasOwnBirdNames, ownBirdName } from "../i18n/bird-names.js";
import { displayLocale, language, t } from "../i18n/i18n.js";

function shareOfAlbum(count, total) {
  return total ? Math.round((count / total) * 1000) / 10 : 0;
}

// The album shows personal sightings and percentages. The checklist size stays internal.
export function albumPercentage({ seenCount, total }) {
  return shareOfAlbum(seenCount, total).toLocaleString(displayLocale());
}

export function speciesAlbumProgressHtml({ seenCount, total }) {
  const share = shareOfAlbum(seenCount, total);
  return `<p class="album-progress">${t("stats.albumProgress", {
    n: `<b>${seenCount.toLocaleString(displayLocale())}</b>`,
    total: share.toLocaleString(displayLocale()),
  })}</p><div class="album-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${share}"
    aria-label="${escapeHtml(t("stats.albumOfSpecies"))}"><i style="width:${share}%"></i></div>`;
}

// Below them: the species still to see, folded away, the most observed first (the likeliest to come next), and where
// the list comes from. list: the loaded checklist.
export function speciesAlbumMissingHtml(list, { missing }) {
  if (!missing.length) return "";
  const name = (entry) => {
    if (hasOwnBirdNames(language)) return ownBirdName(language, entry.scientific) || entry.en;
    return language === "en" ? entry.en : entry.es;
  };
  return `<details class="album-missing"><summary>${t("stats.stillToSee", {
    n: missing.length,
    count: shareOfAlbum(missing.length, list.count).toLocaleString(displayLocale()),
  })}</summary><ul class="album-missing-list">${missing
    .map((entry) => `<li>${escapeHtml(name(entry))}</li>`)
    .join("")}</ul><p class="notice">${escapeHtml(t("stats.albumListSource"))}</p></details>`;
}
