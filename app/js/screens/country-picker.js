// The tour menu and Settings search share a single sorted country list and preference.
import { $, RUNTIME_DOM_NAMES } from "../core/dom.js";
import { countries } from "../country/detection.js";
import { countryFlag } from "../country/flags.js";
import { countryName } from "../country/names.js";
import { automaticCountry, countryChoice, currentCountry } from "../country/selection.js";
import { switchCountry } from "../country/switch.js";
import { language, t } from "../i18n/i18n.js";
import { textIdOf } from "../i18n/text-bindings.js";
import { listCountry, regionForCountry } from "../species/regions.js";
import { selectedRegion } from "../species/selected-list.js";
import { closeDialog, openDialog } from "../ui/dialogs.js";
import { hideToast, showToast } from "../ui/status.js";

const pickers = [];
let busyTimer;

function clearBusyNotice() {
  clearTimeout(busyTimer);
  if (textIdOf(RUNTIME_DOM_NAMES.toastText) === "country.busy") hideToast();
}

function countryBusy() {
  // Do not dismiss an update or cover it with a second notification.
  if ($("toast").classList.contains("is-on") && textIdOf(RUNTIME_DOM_NAMES.toastText) !== "country.busy") {
    $("country-notice").textContent = t("country.busy");
  } else {
    showToast("country.busy");
  }
  clearTimeout(busyTimer);
  busyTimer = setTimeout(() => {
    clearBusyNotice();
    renderCountryPickers();
  }, 5000);
}

function selectCountry(value) {
  if (!switchCountry(value)) {
    renderCountryPickers();
    countryBusy();
    return;
  }
  clearBusyNotice();
  renderCountryPickers();
}

// A closed native select can emit one change per keystroke while someone looks for a country.
function bindSelection(select) {
  let keyboard = false;
  let timer;
  function finish() {
    keyboard = false;
    clearTimeout(timer);
    if (select.value !== countryChoice) selectCountry(select.value);
  }
  select.onkeydown = (event) => {
    if (event.key === "Escape") {
      select.value = countryChoice;
      finish();
    } else if (event.key === "Enter" || event.key === "Tab") finish();
    else if (/^(Arrow|Page|End|Home)/.test(event.key) || event.key.length === 1) keyboard = true;
  };
  select.onpointerdown = () => {
    keyboard = false;
  };
  select.onchange = () => {
    clearTimeout(timer);
    if (keyboard) timer = setTimeout(finish, 600);
    else finish();
  };
  select.onblur = finish;
}

export function createCountryPicker() {
  const label = document.createElement("label");
  label.className = "country-picker";
  const flag = document.createElement("span");
  flag.setAttribute("aria-hidden", "true");
  const select = document.createElement("select");
  bindSelection(select);
  label.append(flag, select);
  pickers.push({ label, flag, select });
  return label;
}

let menuLanguage;
let menu;

function countryOptions() {
  if (menuLanguage !== language) {
    const compare = new Intl.Collator(language).compare;
    menu = countries().map((code) => ({ code, name: countryName(code) }));
    menu.sort((a, b) => compare(a.name, b.name));
    menu.unshift({ code: "", name: t("country.automatic", { country: countryName(automaticCountry) }) });
    menuLanguage = language;
  }
  return menu;
}

function fillCountries(select) {
  const options = countryOptions().map(({ code, name }) => {
    const option = document.createElement("option");
    option.value = code;
    option.textContent = name;
    return option;
  });
  select.replaceChildren(...options);
  select.lang = language;
}

// Accept unaccented names, narrow and full-width text, and either kana spelling.
function searchKey(text) {
  return text
    .trim()
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ぁ-ゖ]/g, (letter) => String.fromCharCode(letter.charCodeAt(0) + 96))
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function matchingCountries(query) {
  if (!query) return countryOptions();
  const matches = [];
  for (const option of countryOptions()) {
    if (!option.code) continue;
    const name = searchKey(option.name);
    // Enter chooses the first result. Keep partial matches in their original order below an exact match.
    if (name === query || option.code.toLowerCase() === query) matches.unshift(option);
    else if (name.includes(query)) matches.push(option);
  }
  return matches;
}

export function initCountrySearch() {
  // Saved pages before v149 have only the native country picker.
  const opener = $("country-find");
  if (!opener) return;
  const search = $("country-search");
  const results = $("country-results");
  let active;
  function highlight(option) {
    active?.classList.remove("is-on");
    active = option;
    if (!active) {
      search.removeAttribute("aria-activedescendant");
      return;
    }
    active.classList.add("is-on");
    search.setAttribute("aria-activedescendant", active.id);
    active.scrollIntoView({ block: "nearest" });
  }
  function filter() {
    const rows = matchingCountries(searchKey(search.value)).map(({ code, name }) => {
      const row = document.createElement("div");
      row.id = "country-option-" + (code || "auto");
      row.dataset.code = code;
      row.textContent = name;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(code === countryChoice));
      return row;
    });
    results.replaceChildren(...rows);
    $("country-empty").hidden = rows.length > 0;
    results.scrollTop = 0;
    highlight(rows[0]);
  }
  function choose(row) {
    closeDialog("country-dialog");
    const code = row.dataset.code;
    if (code !== countryChoice) selectCountry(code);
  }
  opener.onclick = () => {
    search.value = "";
    openDialog("country-dialog", "country-search", opener);
    filter();
  };
  $("country-close").onclick = () => closeDialog("country-dialog");
  search.oninput = filter;
  search.onkeydown = (event) => {
    if (event.isComposing || !active) return;
    if (event.key === "Enter") {
      event.preventDefault();
      choose(active);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = event.key === "ArrowDown" ? active.nextElementSibling : active.previousElementSibling;
      if (next) highlight(next);
    }
  };
  results.onclick = (event) => {
    const row = event.target.closest('[role="option"]');
    if (row) choose(row);
  };
}

export function renderCountryPickers() {
  const country = countryName(currentCountry);
  for (const { label, flag, select } of pickers) {
    if (select.lang !== language) fillCountries(select);
    select.value = countryChoice;
    flag.innerHTML = countryFlag(currentCountry);
    label.title = t("country.select", { country });
    select.setAttribute("aria-label", label.title);
  }
  const source = listCountry(currentCountry);
  const list = countryName(source);
  $("country-notice").textContent = !selectedRegion()
    ? t("country.world", { country })
    : source === currentCountry
      ? t("country.local", { country })
      : t("country.neighbour", { country, list });
  $("argentina-filter-row").hidden = currentCountry !== "AR";
  $("species-model-row").hidden = !regionForCountry(currentCountry);
  $("regional-list-option").textContent =
    currentCountry === "AR"
      ? t("settings.birdsOfArgentina")
      : source === currentCountry
        ? t("country.local", { country: list })
        : t("country.birdList", { country: list });
  $("list-explanation").textContent = t(
    currentCountry === "AR" ? "settings.automaticUsesTheListOfBirdsOfArgentinaIf" : "settings.automaticUsesRegion",
    { list },
  );
}
