// Argentina's birds for the species album: the national list also resolves old names shared by visits.
// models/checklist-ar-2022.json is written by tools/build_species_checklist.py. A visit names its species with a
// species model's Spanish name, which may not be the list's: every name a species has leads to it, compared without
// accents or capitals. A species outside the list (a cage bird) is seen, never counted.
const CHECKLIST_URL = "models/checklist-ar-2022.json";
// The loaded list, or null until it is.
export let checklist = null;
let checklistLoad = null;

export function foldSpeciesName(name) {
  return String(name).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().split(/\s+/).filter(Boolean).join(" ");
}

// A subspecies has the same two-part scientific name as its parent species.
export function speciesRoot(scientific) {
  return foldSpeciesName(scientific).split(" ", 2).join(" ");
}

export function speciesWords(bird) {
  return [bird.scientific, bird.es, bird.en, ...(bird.otherNames || [])].filter(Boolean).map(foldSpeciesName);
}

// An older synonym can also be the current scientific name of another regional bird.
// Give the more specific identification precedence regardless of the order of visits.
export function distinctAlias(catalog, scientific, english) {
  if (!catalog || !scientific || !english) return false;
  const entry = catalog.byName.get(foldSpeciesName(scientific));
  return (
    !!entry?.otherNames &&
    speciesRoot(entry.scientific) !== speciesRoot(scientific) &&
    !entry.words.includes(foldSpeciesName(english))
  );
}

export function matchingEntry(catalog, word, scientific, english) {
  const entry = catalog.byName.get(scientific || word) || (scientific && catalog.byName.get(speciesRoot(scientific)));
  if (!scientific || (entry && speciesRoot(scientific) === speciesRoot(entry.scientific))) return entry;
  // The national checklist knows earlier names. Some of those, such as Tyto alba,
  // now identify a different species in another country.
  const candidate = entry || catalog.byName.get(word);
  if (!candidate) return;
  if (english && candidate.words.includes(foldSpeciesName(english))) return candidate;
  if (!candidate.otherNames) return;
  if (!english) return candidate;
  // The world list also uses old Spanish aliases. A shared Spanish
  // name alone cannot join two regional species with different English names.
  if (!entry && candidate.otherNames.some((alias) => foldSpeciesName(alias) === word)) return candidate;
}

// The file's list, with each folded name leading to its species.
export function readChecklist(data) {
  const species = data.species.map(([scientific, es, en, observations, otherNames]) => ({
      scientific,
      es,
      en,
      observations,
      otherNames,
    })),
    placeByName = new Map(),
    byName = new Map();
  species.forEach((entry, place) => {
    entry.words = speciesWords(entry);
    for (const key of entry.words) {
      if (placeByName.has(key)) continue;
      placeByName.set(key, place);
      byName.set(key, entry);
    }
  });
  return { count: data.count, source: data.source, species, placeByName, byName };
}

// Loads the list once; resolves to it, or to null when it cannot be read.
export function loadChecklist() {
  return (checklistLoad ||= fetch(CHECKLIST_URL)
    .then((response) => (response.ok ? response.json() : null))
    .then((data) => (checklist = data ? readChecklist(data) : null))
    .catch(() => null)
    .finally(() => {
      if (!checklist) checklistLoad = null;
    }));
}

// How far the album is: the list's species among seenNames (the visits' species names), and the ones still to see,
// the most observed first.
export function albumProgress(list, seenNames) {
  const seenPlaces = new Set();
  for (const name of seenNames) {
    const place = list.placeByName.get(foldSpeciesName(name));
    if (place !== undefined) seenPlaces.add(place);
  }
  return {
    seenCount: seenPlaces.size,
    total: list.count,
    missing: list.species.filter((entry, place) => !seenPlaces.has(place)),
  };
}
