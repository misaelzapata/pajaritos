import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { LANGUAGES } from "../../tools/check_translations.mjs";
import "./app_modules.mjs";

const { guideCatalog, guideResults, guideSightings } = await import("../../app/js/screens/field-guide-view.js");
const { readChecklist } = await import("../../app/js/species/checklist.js");
const { EXAMPLE_PHOTOS } = await import("../../app/js/screens/example-photos.js");
const data = (name) => JSON.parse(readFileSync(new URL("../../app/" + name, import.meta.url), "utf8"));
const list = readChecklist(data("models/checklist-ar-2022.json"));
const art = data("img/welcome/album.json");
const credits = data("img/species/credits.json").photos;
const catalog = guideCatalog(list.species, art, (id) => credits[id]);
const now = new Date(2026, 11, 10, 9).getTime();
const day = 24 * 60 * 60 * 1000;
const one = (name, time, image) => ({ names: [{ name }], time, image });

test("a regional guide reuses matching artwork and never borrows another taxon's photo", () => {
  const birds = [
    { scientific: "Columba livia", taxon: 3017 },
    { scientific: "Other name", taxon: 1000 },
    { scientific: "Changed name", taxon: 2222 },
  ];
  const pictures = [["Columba livia", 12, 3017], ["Other name", 40, null], ["Changed name", 19, 1111]];
  const { entries } = guideCatalog(birds, pictures, (id) => id);
  assert.deepEqual(entries.map(({ cell, photo }) => [cell, photo]), [[12, 3017], [40, 1000], [69, 2222]]);
});

test("a stored American barn owl does not turn into a Western barn owl in a UK guide", () => {
  const name = "Lechuza de campanario";
  const american = { name, scientific: "Tyto furcata", es: name, en: "American Barn Owl" };
  const western = { name, scientific: "Tyto alba", es: name, en: "Western Barn Owl" };
  const uk = guideCatalog([western], [], () => null);
  const visits = [{ time: now - day, names: [american] }, { time: now, names: [western] }];
  const seen = guideSightings(uk, visits, now);
  assert.equal(seen.size, 2);
  for (const owl of [american, western]) {
    const { visits } = guideResults(uk, seen, owl.scientific, false, "en");
    assert.equal(visits.length, 1);
    assert.equal(visits[0].count, 1);
    assert.equal(visits[0].entry.en, owl.en);
  }
  assert.equal(guideSightings(uk, [one(name, now)], now).get(uk.entries[0]).count, 1);
});

test("all checklist names are searchable, with the existing illustrations and photo credits", () => {
  assert.equal(catalog.entries.length, list.count);
  assert.equal(catalog.entries.filter((item) => item.photo).length, Object.keys(credits).length);
  for (const { scientific, drawing } of EXAMPLE_PHOTOS) {
    const found = catalog.byName.get(scientific.toLowerCase());
    assert.equal(found.cell, drawing, scientific);
  }
  const seen = new Map();
  const find = (name) => guideResults(catalog, seen, name, false, "es").discover;
  assert.ok(find("GORRION").some((entry) => entry.scientific === "Passer domesticus"));
  assert.ok(find("rufous hornero").some((entry) => entry.scientific === "Furnarius rufus"));
  const withoutPhoto = catalog.entries.find((entry) => !entry.photo);
  assert.ok(find(withoutPhoto.scientific).includes(withoutPhoto));
  assert.ok(find("").every((entry) => entry.photo));
});

test("the optional list completes the checklist once and stays distinct from seen birds and search", () => {
  const first = catalog.entries.find((entry) => !entry.photo);
  const second = catalog.entries.find((entry) => entry.photo);
  const visits = guideSightings(catalog, [one(first.scientific, now), one(second.scientific, now)], now);
  for (const language of LANGUAGES) {
    const view = guideResults(catalog, visits, "", true, language);
    assert.equal(view.visits.length, 2);
    assert.ok(view.missing.length > 72);
    assert.ok(view.missing.every((bird) => !bird.photo));
    assert.ok(view.discover.every((bird) => bird.photo));
    const complete = [...view.visits.map((group) => group.entry), ...view.discover, ...view.missing];
    assert.equal(complete.length, list.count);
    assert.equal(new Set(complete).size, list.count);
    const target = view.missing[71];
    const result = guideResults(catalog, visits, target.scientific, false, language);
    assert.deepEqual(result.missing, []);
    assert.ok(result.discover.includes(target));
  }
});

test("a single visit is counted once per species even when two name variants point to it", () => {
  const visits = [
    one("Hornero", now - day, "latest"),
    { time: now - 2 * day, names: [{ name: "Furnarius rufus" }, { name: "Hornero" }], image: "previous" },
    one("Benteveo", now - 5 * day),
    one("Benteveo", now),
    one("Hornero", "invalid"),
  ];
  const seen = guideSightings(catalog, visits, now);
  assert.equal(seen.size, 2);
  const recent = guideResults(catalog, seen, "", false, "es");
  assert.deepEqual(
    recent.visits.map(({ entry }) => entry.es),
    ["Hornero", "Benteveo"],
  );
  const hornero = recent.visits[0];
  assert.equal(hornero.count, 2);
  assert.equal(hornero.image, "latest");
  assert.deepEqual([...hornero.aliases], ["Hornero", "Furnarius rufus"]);
  assert.equal(hornero.isNew, true);
  assert.equal(recent.visits[1].isNew, false);
  const alpha = guideResults(catalog, seen, "", true, "es");
  assert.equal(alpha.visits[0].entry.es, "Benteveo");
  assert.ok(!alpha.discover.includes(hornero.entry));
  assert.equal(guideResults(catalog, seen, "FURNARIUS RUFUS", false, "en").visits.length, 1);
});

test("the ten demonstration pictures stay separate from catalogue photos and actual visits", () => {
  const samples = EXAMPLE_PHOTOS.map((sample, index) => ({
    names: [{ name: sample.bird, scientific: sample.scientific }],
    time: now - day * index,
    image: sample.file,
  }));
  const seen = guideSightings(catalog, samples, now);
  assert.equal(seen.size, 7);
  const result = guideResults(catalog, seen, "hornero", false, "es");
  assert.equal(result.visits[0].count, 3);
  assert.deepEqual([...result.visits[0].aliases], ["welcome.rufousHornero"]);
  assert.equal(guideSightings(catalog, [], now).size, 0);
});

test("old discoveries are not badged and a species outside this checklist keeps its own name", () => {
  const seen = guideSightings(catalog, [one("Anas example", now - 8 * day)], now);
  const result = guideResults(catalog, seen, "anas example", false, "en");
  assert.equal(result.visits.length, 1);
  assert.equal(result.visits[0].entry.en, "Anas example");
  assert.equal(result.visits[0].isNew, false);
  assert.equal(result.discover.length, 0);
});

test("world sightings keep their scientific and local names across languages", () => {
  const species = { scientific: "Anas example", es: "Pato de ejemplo", en: "Example duck" };
  const seen = guideSightings(
    catalog,
    [
      {
        time: now,
        names: [
          { ...species, name: species.en },
          { ...species, name: species.es },
        ],
      },
      { time: now - day, names: [{ ...species, name: "Example drake" }] },
    ],
    now,
  );
  assert.equal(seen.size, 1);
  for (const name of ["anas EXAMPLE", "pato de ejemplo", "example duck", "drake"]) {
    const [group] = guideResults(catalog, seen, name, false, "es").visits;
    assert.equal(group.count, 2);
    assert.equal(group.entry.es, species.es);
    assert.equal(group.entry.en, species.en);
    assert.equal(group.aliases.size, 3);
  }
});

test("an additional species never inherits the cover bird's photo", () => {
  const primary = { name: "Hornero", image: "hornero" };
  const secondary = { name: "Benteveo", image: "benteveo" };
  const records = [
    { time: now - day, names: [primary, secondary], image: "cover" },
    { time: now, names: [primary, { name: "Benteveo" }], image: "different bird" },
  ];
  const seen = guideSightings(catalog, records, now);
  assert.equal(guideResults(catalog, seen, "hornero", false, "es").visits[0].image, "hornero");
  assert.equal(guideResults(catalog, seen, "benteveo", false, "es").visits[0].image, "benteveo");
});
