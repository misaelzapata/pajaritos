// The Brazilian Portuguese app uses the same stored choices, species and visit names as the other languages.
import assert from "node:assert/strict";
import { test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const { document } = installBrowserFixture();
const { preferredLanguage } = await import("../../app/js/i18n/locale.js");
const { displayLocale, initLanguage, setLanguage, t } = await import("../../app/js/i18n/i18n.js");
const { joinDisplayNames } = await import("../../app/js/i18n/format.js");
const { ownBirdName } = await import("../../app/js/i18n/bird-names.js");
const { japaneseName } = await import("../../app/js/i18n/japanese-names.js");
const { guideCatalog, guideResults, guideSightings } = await import("../../app/js/screens/field-guide-view.js");
const { speciesAlbumMissingHtml } = await import("../../app/js/screens/species-album.js");
const { EXAMPLE_PHOTOS } = await import("../../app/js/screens/example-photos.js");
const { visitLabel, visitName } = await import("../../app/js/visits/visit-info.js");
const { speciesIndex } = await import("../../app/js/visits/species-index.js");
const { default: portuguese } = await import("../../app/locales/pt.js");
const { default: birds } = await import("../../app/locales/pt-birds.js");

const portugueseName = (scientific) => ownBirdName("pt", scientific);

test("a Portuguese device chooses Portuguese, and a saved choice still wins", () => {
  for (const value of ["pt", "pt-BR", "PT-br", "pt-PT"]) assert.equal(preferredLanguage("", value), "pt");
  for (const value of ["en", "es", "ja", "pt"]) assert.equal(preferredLanguage(value, "pt-BR"), value);
  navigator.language = "pt-BR";
  const input = document.getElementById("setting-language");
  for (const [choice, locale] of [
    ["", "pt-BR"],
    ["es", "es-AR"],
    ["pt", "pt-BR"],
  ]) {
    input.value = choice;
    initLanguage();
    assert.equal(displayLocale(), locale);
  }
});

test("zero takes the plural message, because the singular ones write the number 1", () => {
  setLanguage("pt");
  const { one, other } = portuguese["multivista.uploadingStoredVisits"];
  assert.match(one, /\b1\b/);
  assert.equal(t("multivista.uploadingStoredVisits", { n: 0 }), other.replace("{n}", "0"));
  assert.equal(t("multivista.uploadingStoredVisits", { n: 1 }), one);
  assert.equal(t("multivista.uploadingStoredVisits", { n: 2 }), other.replace("{n}", "2"));
  assert.equal(joinDisplayNames(["Pardal", "Bem-te-vi", "Cardeal"]), "Pardal, Bem-te-vi e Cardeal");
  setLanguage("es");
});

test("the screens never say pássaro and name no number of species", () => {
  for (const [id, entry] of Object.entries(portuguese)) {
    for (const text of typeof entry === "string" ? [entry] : Object.values(entry)) {
      assert.doesNotMatch(text, /\bp[áa]ssaros?\b/iu, id);
      assert.doesNotMatch(text, /\{\w+\}\s+espécies|\d\s+espécies/u, id);
    }
  }
});

test("birds have their Brazilian names, looked up by scientific name", () => {
  assert.equal(portugueseName("Pitangus sulphuratus"), "Bem-te-vi");
  assert.equal(portugueseName("Furnarius rufus"), "João-de-barro");
  assert.equal(portugueseName("Passer domesticus"), "Pardal");
  assert.equal(portugueseName("constructor"), "");
  assert.equal(portugueseName(""), "");
  assert.equal(japaneseName("Passer montanus"), "スズメ");
  for (const [scientific, name] of Object.entries(birds)) {
    assert.match(scientific, /^[A-Z][a-z]+ \S/, scientific);
    assert.equal(name, name.trim(), scientific);
    assert.equal(name[0], name[0].toUpperCase(), scientific);
  }
});

test("welcome photographs show the same names as the species lists", () => {
  setLanguage("pt");
  for (const photo of EXAMPLE_PHOTOS) assert.equal(t(photo.bird), portugueseName(photo.scientific), photo.scientific);
  setLanguage("es");
});

test("visit labels and the species filter use Portuguese names without changing stored visits", () => {
  const bird = { sure: true, sci: "Passer domesticus", en: "House Sparrow", es: "Gorrión" };
  const other = { sci: "Pitangus sulphuratus", en: "Great Kiskadee", es: "Benteveo" };
  const record = { species: bird, otherSpecies: [other], recordedAt: 123, blob: { type: "video/mp4" } };
  const original = structuredClone(record);
  setLanguage("es");
  const wire = visitName(record);
  setLanguage("pt");
  assert.equal(visitLabel(record), "Pardal e Bem-te-vi");
  const index = speciesIndex([record]);
  assert.deepEqual(index.visitKeys(record).map(index.label), ["Pardal", "Bem-te-vi"]);
  assert.equal(visitName(record), wire);
  assert.deepEqual(record, original);
  setLanguage("es");
});

test("the guide finds a bird by its Portuguese name with or without accents", () => {
  const list = [
    { scientific: "Furnarius rufus", en: "Rufous Hornero", es: "Hornero" },
    { scientific: "Pitangus sulphuratus", en: "Great Kiskadee", es: "Benteveo" },
  ];
  const catalog = guideCatalog(list, [], () => true);
  const seen = guideSightings(catalog, [{ time: 1, names: [{ name: "Hornero", scientific: "Furnarius rufus" }] }], 2);
  for (const query of ["João-de-barro", "joao-de-barro", "JOÃO"]) {
    const { visits } = guideResults(catalog, seen, query, true, "pt");
    assert.deepEqual(
      visits.map((group) => group.entry.pt),
      ["João-de-barro"],
    );
  }
  const { discover } = guideResults(catalog, seen, "bem-te", false, "pt");
  assert.deepEqual(
    discover.map((entry) => entry.pt),
    ["Bem-te-vi"],
  );
  assert.equal(guideResults(catalog, seen, "bem-te", false, "en").discover.length, 0);
});

test("the album's missing species use Portuguese names", () => {
  setLanguage("pt");
  const entry = { scientific: "Pitangus sulphuratus", en: "Great Kiskadee", es: "Benteveo" };
  const html = speciesAlbumMissingHtml({ count: 4 }, { seenCount: 2, total: 4, missing: [entry, entry] });
  assert.match(html, /Bem-te-vi/);
  setLanguage("es");
});
