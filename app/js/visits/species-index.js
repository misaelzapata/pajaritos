// Keep the stored names as filter values. Only a common name shared by distinct species needs a second key.
import { language } from "../i18n/i18n.js";
import { displayName } from "../i18n/species-names.js";
import {
  checklist,
  distinctAlias,
  foldSpeciesName,
  loadChecklist,
  matchingEntry,
  speciesRoot,
} from "../species/checklist.js";
import { savedSpecies, visitSpeciesNames } from "./visit-info.js";

// Resolve old scientific names the same way as the album. The raw names still identify the saved visits.
function distinctSpecies(name, variants) {
  const groups = new Map();
  const english = new Map();
  const word = foldSpeciesName(name);
  for (const [scientific, entry] of variants) {
    const canonical = checklist && matchingEntry(checklist, word, scientific, entry.en);
    const root = speciesRoot(canonical?.scientific || scientific);
    const common = entry.en && foldSpeciesName(entry.en);
    const group = groups.get(root) ||
      (common && english.get(common)) || {
        ...entry,
        scientific: canonical?.scientific || entry.scientific,
        scientificNames: new Set(),
      };
    group.scientificNames.add(scientific);
    variants.set(scientific, group);
    groups.set(root, group);
    if (common) english.set(common, group);
  }
  return new Set(variants.values()).size > 1;
}

export function speciesIndex(visible, history = [], refresh) {
  const species = new Map();
  const spellings = new Map();
  const retained = new Map();
  function remember(name, scientific, english) {
    let item = spellings.get(name);
    if (!item) {
      const word = foldSpeciesName(name);
      item = species.get(word) || { name, aliases: new Set(), variants: new Map() };
      species.set(word, item);
      item.aliases.add(name);
      spellings.set(name, item);
    }
    if (!scientific) return;
    const names = item.variants;
    const id = foldSpeciesName(scientific);
    const saved = names.get(id);
    if (!saved || (!saved.en && english) || (saved.en !== english && distinctAlias(checklist, scientific, english)))
      names.set(id, { es: name, en: english, scientific });
  }
  for (const visit of visible) {
    retained.set(visit.recordedAt, visit);
    for (const name of visitSpeciesNames(visit)) {
      const entry = savedSpecies(visit, name);
      remember(name, entry?.sci, entry?.en);
    }
  }
  for (const [, , names, , , saved] of history) {
    names.forEach((name, i) => remember(name, saved?.[i]?.[0], saved?.[i]?.[1]));
  }
  let unresolved = false;
  for (const item of species.values()) {
    item.split = item.variants.size > 1 && distinctSpecies(item.name, item.variants);
    if (item.split) unresolved = true;
  }
  // Most visits need no checklist. Only unresolved names need its older aliases before the album opens.
  if (unresolved && !checklist && refresh) loadChecklist().then((list) => list && refresh());
  const items = new Map();
  function key(storedName, scientific) {
    // A newly arrived visit may have no entry in the previous snapshot.
    const {
      name,
      aliases,
      variants,
      split: ambiguous,
    } = spellings.get(storedName) || {
      name: storedName,
      aliases: new Set([storedName]),
    };
    const entry = ambiguous ? variants.get(foldSpeciesName(scientific || "")) : variants?.values().next().value;
    const id = ambiguous && entry ? name + " · " + entry.scientific : name;
    if (!items.has(id)) {
      // Old history without a scientific name cannot be assigned to either of two distinct species.
      const bird = ambiguous
        ? {
            ...entry,
            es: name,
            includeUnnamed: !entry,
            scientificNames: entry?.scientificNames || new Set(),
          }
        : undefined;
      items.set(id, { name, aliases, entry, bird });
    }
    return id;
  }
  function visitKeys(visit, names = visitSpeciesNames(visit)) {
    return names.map((name) => key(name, savedSpecies(visit, name)?.sci));
  }
  function historyKeys([time, , names, , , saved]) {
    const visit = retained.get(time);
    return names.map((name, i) => key(name, saved?.[i]?.[0] || (visit && savedSpecies(visit, name)?.sci)));
  }
  function label(id) {
    const item = items.get(id);
    if (!item) return displayName(id);
    const common = (language === "en" && item.entry?.en) || displayName(item.name, item.entry?.scientific);
    return item.bird?.scientific ? common + " · " + item.bird.scientific : common;
  }
  return { visitKeys, historyKeys, label, item: (id) => items.get(id) };
}
