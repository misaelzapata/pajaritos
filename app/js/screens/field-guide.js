// Loaded only when the Species tab opens. Local visit media never enters the reference list.
import { $ } from "../core/dom.js";
import { currentCountry } from "../country/selection.js";
import { regionForCountry } from "../species/regions.js";
import { selectedRegion } from "../species/selected-list.js";
import { regionalCatalog } from "../species/regional-package.js";
import { language, t } from "../i18n/i18n.js";
import { displayName, isNamedSpecies } from "../i18n/species-names.js";
import { loadChecklist } from "../species/checklist.js";
import { loadReferencePhotos, referencePhoto } from "../species/reference-photos.js";
import { visits } from "../storage/visit-store.js";
import { closeDialog, openDialog } from "../ui/dialogs.js";
import { showTab } from "../ui/tabs.js";
import { isVisitListed, savedSpecies, visitSpeciesNames, visitThumbnail } from "../visits/visit-info.js";
import { filterFromAlbum, onAlbumChange } from "./visits-list.js";
import { guideCatalog, mountGuide } from "./field-guide-view.js";

let catalog, pending, loadedRegion;

async function readGuide(region) {
  const [list, art, photos] = await Promise.all([
    region?.base === "birds_ar" ? loadChecklist() : regionalChecklist(region),
    fetch("img/welcome/album.json").then((response) => (response.ok ? response.json() : null)),
    loadReferencePhotos(),
  ]);
  if (!list || !art || !Object.keys(photos).length) throw new Error("Missing species catalogue");
  return guideCatalog(list.species, art, referencePhoto);
}

async function regionalChecklist(region) {
  const { labels, taxon_ids: ids } = region
    ? await regionalCatalog(region)
    : { labels: (await (await fetch("models/aves.json")).json()).filter(([name]) => name && name !== "background") };
  const species = labels.map(([scientific, en, es], index) => ({ scientific, en, es: es || en, taxon: ids?.[index] }));
  return { species };
}

function creditRow(entry) {
  const row = document.createElement("p");
  const link = document.createElement("a");
  link.href = entry.photo.page;
  link.rel = "noopener noreferrer";
  link.target = "_blank";
  link.textContent = entry.photo.creator + " · " + entry.photo.licence;
  row.append(entry[language] + " · ", link);
  return row;
}

function showDetail(title, nodes) {
  $("guide-heading").textContent = title;
  const content = $("guide-content");
  content.replaceChildren(...nodes);
  $("guide-close").onclick = () => closeDialog("guide-dialog");
  openDialog("guide-dialog", "guide-close");
  content.scrollTop = 0;
}

function openPhoto(entry) {
  const image = document.createElement("img");
  image.src = entry.photo.src;
  image.alt = entry[language];
  const name = document.createElement("em");
  name.textContent = entry.scientific;
  showDetail(entry[language], [image, name, creditRow(entry)]);
}

function credits(entries) {
  const note = document.createElement("p");
  note.textContent = t("guide.source");
  showDetail(t("guide.credits"), [note, ...entries.map(creditRow)]);
}

function openVisits(names, entry) {
  filterFromAlbum(names, undefined, entry);
  showTab("visits");
  $("tab-visits").focus({ preventScroll: true });
}

function records() {
  return visits.filter(isVisitListed).map((visit) => {
    const names = visitSpeciesNames(visit)
      .filter(isNamedSpecies)
      .map((name) => {
        const species = savedSpecies(visit, name);
        return {
          name,
          label: displayName(name, species?.sci),
          scientific: species?.sci,
          es: species?.es,
          en: species?.en,
          image: visitThumbnail(visit, name),
        };
      });
    return { time: visit.recordedAt, names };
  });
}

function refreshGuide() {
  if (!catalog || !$("panel-species").classList.contains("is-active")) return;
  mountGuide({ catalog, language, records: records(), credits, openVisits, openPhoto });
}

export async function openFieldGuide() {
  // The national album and statistics cover the same birds whichever classifier a person uses.
  const region = currentCountry === "AR" ? regionForCountry(currentCountry) : selectedRegion();
  if (region !== loadedRegion) {
    loadedRegion = region;
    pending = catalog = null;
    // While another list is loading, old controls must not redisplay the previous country's birds.
    for (const id of ["guide-seen", "guide-discover", "guide-pending"]) $(id).replaceChildren();
    for (const id of ["guide-recent", "guide-name", "guide-more", "guide-next", "guide-credits"]) $(id).onclick = null;
    $("guide-search").oninput = null;
    $("guide-missing").ontoggle = null;
  }
  if (!catalog) {
    const note = $("guide-note");
    note.hidden = false;
    note.textContent = t("guide.loading");
    $("guide-explore").hidden = true;
    const request = (pending ||= readGuide(region));
    try {
      const result = await request;
      if (request !== pending) return;
      catalog = result;
    } catch {
      if (request !== pending) return;
      pending = null;
      note.textContent = t("guide.unavailable");
      return;
    }
    onAlbumChange(refreshGuide);
  }
  refreshGuide();
}
