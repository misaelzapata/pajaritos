// Shared by the offline preview and the public phone screen. Sorting uses local calendar days.
import { foldKana } from "../i18n/japanese-names.js";
import { hasOwnBirdNames, ownBirdNames } from "../i18n/bird-names.js";
import { localeTag } from "../i18n/locale.js";
import { t } from "../i18n/i18n.js";
import { distinctAlias, foldSpeciesName, matchingEntry, speciesRoot, speciesWords } from "../species/checklist.js";

export function guideCatalog(list, artwork, reference) {
  const byName = new Map();
  const drawings = new Map(artwork.map(([name, cell, taxon]) => [name, { cell, taxon }]));
  const entries = [];
  const bySpecies = new Map();
  // Prefer the parent species even when a subspecies appears first in the model's label order.
  const parents = new Map(list.map((bird) => [foldSpeciesName(bird.scientific), bird]));
  for (const label of list) {
    const bird = parents.get(speciesRoot(label.scientific)) || label;
    const root = speciesRoot(bird.scientific);
    const previous = bySpecies.get(root);
    const words = speciesWords(label);
    if (previous) {
      // A world list may include both a species and one of its subspecies. Keep both searchable on one tile.
      for (const word of words) {
        if (!previous.words.includes(word)) previous.words.push(word);
        if (!byName.has(word)) byName.set(word, previous);
      }
      continue;
    }
    // Reuse existing illustrations across ranges only for the same species.
    const drawing = drawings.get(bird.scientific);
    const conflict = drawing?.taxon != null && bird.taxon != null && bird.taxon !== drawing.taxon;
    const cell = conflict ? 69 : (drawing?.cell ?? 69);
    const taxon = bird.taxon ?? drawing?.taxon;
    const entry = {
      ...bird,
      ...ownBirdNames(bird.scientific, bird.en || bird.es),
      cell,
      photo: reference(taxon),
      words,
    };
    for (const word of words) if (!byName.has(word)) byName.set(word, entry);
    byName.set(root, entry);
    bySpecies.set(root, entry);
    entries.push(entry);
  }
  return { byName, entries };
}

export function guideSightings(catalog, records, now) {
  const seen = new Map();
  const separate = new Set();
  for (const record of records) {
    for (const { scientific, en } of record.names)
      if (distinctAlias(catalog, scientific, en)) separate.add(foldSpeciesName(scientific));
  }
  let newest = 0;
  for (const record of records) {
    const when = new Date(record.time).getTime();
    if (!Number.isFinite(when)) continue;
    const counted = new Set();
    for (const { name, label, scientific, es, en, image } of record.names) {
      if (!name) continue;
      const word = foldSpeciesName(name);
      const scientificKey = scientific && foldSpeciesName(scientific);
      const entry = separate.has(scientificKey) ? undefined : matchingEntry(catalog, word, scientificKey, en);
      const key = entry || scientificKey || word;
      const group = seen.get(key) || {
        entry: entry || {
          es: es || label || name,
          en: en || label || name,
          ...ownBirdNames(scientific, label || en || name),
          scientific,
          words: [],
          cell: 69,
        },
        aliases: new Set(),
        scientificNames: new Set(),
        includeUnnamed: false,
        count: 0,
        first: when,
        last: when,
        photoAt: -Infinity,
      };
      // The world model can identify a species outside the regional checklist in either language.
      if (!entry) {
        for (const alias of [name, label, scientific, es, en].filter(Boolean).map(foldSpeciesName)) {
          if (!group.entry.words.includes(alias)) group.entry.words.push(alias);
        }
      }
      group.aliases.add(name);
      if (scientificKey) group.scientificNames.add(scientificKey);
      else group.includeUnnamed = true;
      if (counted.has(key)) continue;
      counted.add(key);
      group.count++;
      group.first = Math.min(when, group.first);
      group.last = Math.max(when, group.last);
      const preview = image || (record.names.length === 1 ? record.image : null);
      if (preview && when >= group.photoAt) {
        group.image = preview;
        group.photoAt = when;
      }
      seen.set(key, group);
    }
  }
  for (const group of seen.values()) newest = Math.max(newest, group.first);
  const firstDay = new Date(now);
  firstDay.setHours(0, 0, 0, 0);
  firstDay.setDate(firstDay.getDate() - 6);
  for (const group of seen.values()) {
    group.isNew =
      group.first >= firstDay &&
      group.first <= now &&
      new Date(group.first).toDateString() === new Date(newest).toDateString();
  }
  return seen;
}

function japaneseSearchKey(text) {
  return foldSpeciesName(foldKana(text)).normalize("NFC");
}

export function guideResults(catalog, seen, query, byName, language) {
  const searchKey = language === "ja" ? japaneseSearchKey : foldSpeciesName;
  const search = searchKey(query);
  const matches = (entry) =>
    !search ||
    entry.words.some((word) => word.includes(search)) ||
    (hasOwnBirdNames(language) && searchKey(entry[language]).includes(search));
  const sortName = (a, b) => a[language].localeCompare(b[language], language);
  const visits = [...seen.values()].filter(({ entry }) => matches(entry));
  visits.sort((a, b) => (byName ? 0 : b.first - a.first) || sortName(a.entry, b.entry));
  const available = catalog.entries.filter((entry) => !seen.has(entry) && matches(entry));
  const discover = search ? available : available.filter((entry) => entry.photo);
  const missing = search ? [] : available.filter((entry) => !entry.photo);
  if (byName) discover.sort(sortName);
  if (byName) missing.sort(sortName);
  return { visits, discover, missing };
}

function guideNode(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function guideDrawing(entry) {
  const well = guideNode("span", "guide-well");
  const bird = guideNode("span", "guide-bird");
  bird.setAttribute("aria-hidden", "true");
  bird.style.setProperty("--cell-x", String(entry.cell % 10));
  bird.style.setProperty("--cell-y", String(Math.floor(entry.cell / 10)));
  well.append(bird);
  return well;
}

function guideImage(src) {
  const photo = guideNode("img", "guide-photo");
  photo.alt = "";
  photo.loading = "lazy";
  photo.decoding = "async";
  photo.src = src;
  return photo;
}

// Only render more reference cards on request. A visit count never includes a reference photograph.
export function mountGuide({ catalog, language, records, openVisits, openPhoto, credits, sampleNote }) {
  const get = (id) => document.getElementById("guide-" + id);
  const search = get("search"),
    more = get("more"),
    seenList = get("seen"),
    discover = get("discover");
  const seen = guideSightings(catalog, records, Date.now());
  const byName = get("name"),
    recent = get("recent");
  const locale = localeTag(language);
  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" });
  const fullDate = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" });
  const currentYear = new Date().getFullYear();
  const missingList = get("pending");
  const missingSection = get("missing");
  const loadNext = get("next");
  let alphabetical = byName.getAttribute("aria-pressed") === "true";
  let remaining, pending;
  function seenCard(group) {
    const entry = group.entry;
    const tile = guideNode("button", "guide-tile");
    tile.type = "button";
    tile.dataset.species = entry.scientific || entry[language];
    tile.title = t("guide.showVisits", { name: entry[language] });
    const pictures = guideNode("span", "guide-pictures");
    pictures.append(guideDrawing(entry));
    if (group.image) pictures.append(guideImage(group.image));
    const title = guideNode("span", "guide-name");
    title.append(guideNode("strong", "", entry[language]));
    if (group.isNew) title.append(guideNode("span", "guide-new", t("guide.new")));
    const footer = guideNode("span", "guide-facts");
    const format =
      new Date(group.first).getFullYear() === currentYear && new Date(group.last).getFullYear() === currentYear
        ? date
        : fullDate;
    const days =
      new Date(group.first).toDateString() === new Date(group.last).toDateString()
        ? format.format(group.first)
        : format.format(group.first) + " – " + format.format(group.last);
    footer.append(
      guideNode(
        "span",
        "",
        group.count + (language === "ja" ? "" : " ") + t(group.count === 1 ? "stats.visit" : "stats.visits"),
      ),
      guideNode("span", "", days),
    );
    tile.append(pictures, title, guideNode("em", "", entry.scientific), footer);
    tile.onclick = () =>
      openVisits([...group.aliases], {
        ...entry,
        scientificNames: group.scientificNames,
        includeUnnamed: group.includeUnnamed,
      });
    return tile;
  }
  function addCards(host, button, entries, moveFocus, count) {
    const additions = entries.splice(0, count).map((entry) => {
      const tile = guideNode(entry.photo ? "button" : "article", "guide-reference");
      tile.dataset.species = entry.scientific;
      tile.append(guideDrawing(entry));
      if (entry.photo) {
        tile.type = "button";
        tile.append(guideImage(entry.photo.src));
        tile.onclick = () => openPhoto(entry);
      }
      const label = guideNode("span", "guide-words");
      label.append(guideNode("strong", "", entry[language]), guideNode("em", "", entry.scientific));
      tile.append(label);
      return tile;
    });
    host.append(...additions);
    button.hidden = !entries.length;
    if (moveFocus && additions.length) {
      if (!additions[0].matches("button")) additions[0].tabIndex = -1;
      additions[0].focus({ preventScroll: true });
      additions[0].scrollIntoView({ block: "nearest" });
    }
  }
  function describeMissing() {
    get("missing-count").textContent = t(missingSection.open ? "guide.hideMissing" : "guide.showMissing");
    if (missingSection.open && !missingList.childElementCount) addCards(missingList, loadNext, pending, false, 36);
  }
  function render(restore = false) {
    const origin = document.activeElement?.closest("[data-species]");
    const focused =
      restore && origin && (seenList.contains(origin) || discover.contains(origin)) ? origin.dataset.species : null;
    const count = restore ? Math.max(12, discover.childElementCount) : 12;
    const { visits, discover: others, missing } = guideResults(catalog, seen, search.value, alphabetical, language);
    const empty = !visits.length && !others.length && !missing.length;
    const note = get("note");
    note.textContent = !seen.size && !search.value ? t("guide.start") : empty ? t("guide.empty") : sampleNote || "";
    note.hidden = !note.textContent;
    seenList.replaceChildren(...visits.map(seenCard));
    seenList.hidden = !visits.length;
    get("explore").hidden = !others.length && !missing.length;
    get("credits").hidden = !others.some((entry) => entry.photo);
    const shown = restore ? missingList.childElementCount : 0;
    missingList.replaceChildren();
    pending = missing;
    missingSection.hidden = !pending.length;
    if (missingSection.open && shown) addCards(missingList, loadNext, pending, false, shown);
    describeMissing();
    discover.replaceChildren();
    remaining = others;
    addCards(discover, more, remaining, false, count);
    if (focused) {
      const target = [...seenList.children, ...discover.children].find((item) => item.dataset.species === focused);
      (target || search).focus({ preventScroll: true });
    }
  }
  function order(next) {
    alphabetical = next;
    for (const button of [byName, recent]) {
      const chosen = (button === byName) === next;
      button.setAttribute("aria-pressed", String(chosen));
      button.classList.toggle("is-on", chosen);
    }
    render();
  }
  recent.onclick = () => order(false);
  byName.onclick = () => order(true);
  search.oninput = () => render();
  more.onclick = () => addCards(discover, more, remaining, true, 12);
  loadNext.onclick = () => addCards(missingList, loadNext, pending, true, 36);
  missingSection.ontoggle = describeMissing;
  get("credits").onclick = () => credits(catalog.entries.filter((entry) => entry.photo));
  render(true);
}
