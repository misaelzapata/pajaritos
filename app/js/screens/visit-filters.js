// The same choices drive the left-hand rail and the compact filter sheet.
import { language, t } from "../i18n/i18n.js";
import { foldKana } from "../i18n/japanese-names.js";
import { closeDialog } from "../ui/dialogs.js";
import { openVisitPicker } from "./date-choices.js";

const plainWords = (text) =>
  (language === "ja" ? foldKana(text) : text)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFC")
    .toLowerCase()
    .trim();
export function createVisitFilters(clear, review) {
  const get = (id) => document.getElementById(id);
  const sheet = get("visit-filter-sheet");
  const search = get("species-filter-search");
  const species = get("species-chips");
  const saved = get("saved-state-chips");
  const filter = get("visit-filters");
  const unconfirmed = get("visit-only-unconfirmed");
  const chosenButton = (group) => group.querySelector('[aria-pressed="true"]');
  // A shared name can include the scientific name. Drop only the final visit count.
  const optionName = (button) => button.textContent.replace(/ · \d+$/, "");
  function searchOptions() {
    const query = plainWords(search.value);
    let found = false;
    for (const option of species.children) {
      const show = option.dataset.species === "all" || plainWords(optionName(option)).includes(query);
      option.hidden = !show;
      if (show && option.dataset.species !== "all") found = true;
    }
    get("filter-empty").hidden = !query || found;
  }
  function open(primary) {
    search.value = "";
    searchOptions();
    sheet.dataset.primary = primary;
    openVisitPicker(sheet, primary === "all" ? filter : get("visit-open-" + primary));
    if (primary === "species") search.focus({ preventScroll: true });
    if (primary === "saved") chosenButton(saved)?.focus({ preventScroll: true });
  }
  filter.onclick = () => open("all");
  get("visit-open-saved").onclick = () => open("saved");
  get("visit-open-species").onclick = () => open("species");
  get("filter-close").onclick = get("filter-apply").onclick = () => closeDialog(sheet.id);
  get("filter-clear").onclick = () => {
    search.value = "";
    clear();
    closeDialog(sheet.id);
  };
  search.oninput = searchOptions;
  search.onkeydown = (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const options = [...species.children].filter((node) => !node.hidden && node.dataset.species !== "all");
    if (options.length === 1) options[0].click();
  };
  for (const [key, holder] of [
    ["species", species],
    ["saved", saved],
  ]) {
    get("visit-clear-" + key).onclick = () => {
      holder.querySelector('[data-species="all"]')?.click();
      get("visit-open-" + key).focus({ preventScroll: true });
    };
    holder.onclick = (event) => {
      if (sheet.dataset.primary === key && event.target.closest("button")) closeDialog(sheet.id);
    };
  }
  get("filter-unconfirmed").onclick = unconfirmed.onclick = () => {
    if (sheet.open) closeDialog(sheet.id);
    review();
  };
  function describe(key, holder, label, shown) {
    const choice = chosenButton(holder);
    const active = !!choice && choice.dataset.species !== "all";
    const parent = get("visit-" + key + "-quick");
    const title = get("visit-open-" + key);
    const text = active ? optionName(choice) : t("visits.all");
    title.title = t("visits.filterAction", { title: t(label), choice: text });
    title.setAttribute("aria-label", title.title);
    const longName = key === "species" && active && text.length > 20;
    title.textContent = longName ? t("visits.changeSpecies") : active ? text : title.title;
    parent.classList.toggle("has-long-name", shown && longName);
    parent.hidden = !shown;
    parent.classList.toggle("is-filtered", active);
    get("visit-clear-" + key).hidden = !active;
    get(key + "-options").hidden = !shown;
    return shown && active ? text : "";
  }
  return function renderFilters({ count, pending = 0, onlyPending = false, choosing = false, videos }) {
    const hasSpecies = !!species.childElementCount && !onlyPending;
    const hasSaved = videos && !saved.hidden && !onlyPending;
    const offerPending = videos && !choosing && !!pending;
    const descriptions = [
      describe("species", species, "visits.filterSpecies", hasSpecies),
      describe("saved", saved, "visits.filterSaved", hasSaved),
    ].filter(Boolean);
    const active = descriptions.length + Number(onlyPending);
    for (const control of [unconfirmed, get("filter-unconfirmed")]) {
      control.hidden = !offerPending;
      control.textContent = t("visits.unconfirmedOnly") + " · " + pending;
      control.setAttribute("aria-pressed", String(onlyPending));
    }
    filter.hidden = get("visit-quick").hidden = !(hasSpecies || hasSaved || offerPending);
    filter.setAttribute("aria-label", active ? t("visits.activeFilters", { n: active }) : t("visits.filters"));
    filter.setAttribute("aria-pressed", String(active > 0));
    get("visit-filter-number").textContent = String(active);
    get("visit-filter-number").hidden = !active;
    get("filter-apply").textContent = t("visits.showFilters") + " · " + count;
    get("filter-clear").hidden = !active;
    if (sheet.open) searchOptions();
    return descriptions;
  };
}
