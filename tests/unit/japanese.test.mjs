// The Japanese app uses the same stored choices, species and visit names as the original languages.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const { document } = installBrowserFixture();
const { preferredLanguage } = await import("../../app/js/i18n/locale.js");
const { displayLocale, initLanguage, localizedError, msg, setLanguage, spanishText, t, technicalDetail } =
  await import("../../app/js/i18n/i18n.js");
const { formatMs, formatDuration, joinDisplayNames } = await import("../../app/js/i18n/format.js");
const { japaneseName } = await import("../../app/js/i18n/japanese-names.js");
const { guideCatalog, guideResults, guideSightings } = await import("../../app/js/screens/field-guide-view.js");
const { albumPercentage, speciesAlbumMissingHtml, speciesAlbumProgressHtml } = await import("../../app/js/screens/species-album.js");
const { EXAMPLE_PHOTOS } = await import("../../app/js/screens/example-photos.js");
const { visitLabel, visitName, visitPhotos, videoFileName } = await import("../../app/js/visits/visit-info.js");
const { speciesIndex } = await import("../../app/js/visits/species-index.js");
const { countryMessage } = await import("../../app/js/country/names.js");
const japaneseList = new URL("../../app/models/bird-species-jp.json", import.meta.url);

test("device language, saved choices and the document locale agree", () => {
  for (const value of ["ja", "ja-JP", "JA-jp", "ja-US"]) assert.equal(preferredLanguage("", value), "ja");
  for (const value of ["en", "es", "ja"]) assert.equal(preferredLanguage(value, "ja-JP"), value);
  for (const value of ["jap", "de", "", null, "constructor"]) assert.equal(preferredLanguage("", value), "en");
  assert.equal(preferredLanguage("invalid", "es-MX"), "es");
  assert.equal(preferredLanguage("constructor", "ja-JP"), "ja");
  navigator.language = "ja-JP";
  const input = document.getElementById("setting-language");
  for (const [choice, locale] of [
    ["", "ja-JP"],
    ["es", "es-AR"],
    ["en", "en-US"],
    ["ja", "ja-JP"],
  ]) {
    input.value = choice;
    initLanguage();
    assert.equal(displayLocale(), locale);
  }
});

test("retained country names, numbers and technical details redraw in the selected language", () => {
  const country = countryMessage("JP");
  const version = technicalDetail("v100");
  const error = technicalDetail("a browser error");
  setLanguage("ja");
  assert.equal(t("country.birdList", { country }), "日本の鳥");
  assert.equal(t("homeComputer.connected", { version }), "パソコンに接続済み");
  assert.equal(t("visits.couldnTSave", { e: error }), "保存できませんでした。");
  assert.match(t("settings.cameraCouldnTOpenIt", { e: msg("country.japan") }), /日本/);
  assert.equal(formatMs(120), "0.12秒");
  assert.equal(formatDuration(61), "1分1秒");
  assert.equal(formatDuration(60), "1分");
  assert.equal(joinDisplayNames(["スズメ", "メジロ", "ツバメ"]), "スズメ、メジロ、ツバメ");
  const diagnostic = spanishText("homeComputer.connected", { version });
  assert.match(diagnostic, /v100/);
  setLanguage("es");
  assert.equal(t("homeComputer.connected", { version }), diagnostic);
  setLanguage("en");
  assert.match(t("country.birdList", { country }), /Japan/);
  assert.match(t("visits.couldnTSave", { e: error }), /a browser error/);
});

test("English app errors have their own translations and the original failure codes survive", async () => {
  const { default: english } = await import("../../app/locales/en.js");
  const { default: spanish } = await import("../../app/locales/es.js");
  const { withTimeout } = await import("../../app/js/core/timing.js");
  const { waitForEvent } = await import("../../app/js/core/dom.js");
  setLanguage("en");
  for (const id of Object.keys(spanish).filter((id) => id.startsWith("error."))) {
    assert.notEqual(english[id], spanish[id], id);
    assert.equal(localizedError(id).message, english[id], id);
  }
  await assert.rejects(withTimeout(new Promise(() => {}), 1), { code: "timeout", message: english["error.timeout"] });
  const video = new EventTarget();
  const ready = waitForEvent(video, "loadeddata");
  video.dispatchEvent(new Event("error"));
  await assert.rejects(ready, { message: english["error.videoReadFailed"] });
});

test("the guide finds the same bird by either kana, half-width writing and its scientific name", () => {
  const list = [
    { scientific: "Passer montanus", en: "Tree Sparrow" },
    { scientific: "Zosterops japonicus", en: "Warbling White-eye" },
    { scientific: "Hirundo rustica", en: "Barn Swallow" },
    { scientific: "Columba livia", en: "Rock Dove" },
  ];
  const catalog = guideCatalog(list, [], () => true);
  const names = [{ name: "Tree Sparrow", scientific: "Passer montanus" }];
  const seen = guideSightings(catalog, [{ time: 1, names }], 2);
  for (const query of ["スズメ", "すずめ", "ｽｽﾞﾒ", "すず", "Passer montanus"]) {
    const { visits, discover } = guideResults(catalog, seen, query, true, "ja");
    assert.deepEqual(
      visits.map((group) => group.entry.ja),
      ["スズメ"],
    );
    assert.equal(discover.length, 0);
  }
  const { discover } = guideResults(catalog, seen, "めじろ", false, "ja");
  assert.deepEqual(
    discover.map((bird) => bird.ja),
    ["メジロ"],
  );
  assert.equal(guideResults(catalog, seen, "すす", false, "ja").visits.length, 0);
  assert.equal(guideResults(catalog, seen, "スズメ", false, "en").visits.length, 0);
  for (const query of ["カワラバト（ドバト）", "かわらばと(どばと)", "ｶﾜﾗﾊﾞﾄ(ﾄﾞﾊﾞﾄ)"]) {
    const results = guideResults(catalog, seen, query, false, "ja");
    assert.deepEqual(
      results.discover.map((bird) => bird.scientific),
      ["Columba livia"],
    );
  }
});

test("visit labels, photo captions and filters follow scientific names without changing stored visits", () => {
  const bird = { sure: true, sci: "Passer montanus", en: "Tree Sparrow", es: "Gorrión molinero" };
  const other = { sci: "Hirundo rustica", en: "Barn Swallow", es: "Golondrina tijerita" };
  const record = { species: bird, otherSpecies: [other], recordedAt: 123, blob: { type: "video/mp4" } };
  const original = structuredClone(record);
  setLanguage("es");
  const wire = visitName(record);
  const file = videoFileName(record);
  assert.equal(visitLabel(record), wire);
  setLanguage("ja");
  assert.equal(visitLabel(record), "スズメとツバメ");
  assert.equal(visitLabel({}), t("visits.unidentified"));
  assert.equal(visitLabel({ personSpecies: other, species: bird }), "ツバメ");
  const index = speciesIndex([record]);
  assert.deepEqual(index.visitKeys(record).map(index.label), ["スズメ", "ツバメ"]);
  assert.equal(japaneseName(visitPhotos(record)[0].scientific), "スズメ");
  assert.equal(visitName(record), wire);
  assert.equal(videoFileName(record), file);
  assert.deepEqual(record, original);
  setLanguage("en");
  assert.equal(visitLabel(record), "Tree Sparrow and Barn Swallow");
});

test("welcome photographs and split species have their own Japanese names", () => {
  setLanguage("ja");
  for (const photo of EXAMPLE_PHOTOS) assert.equal(t(photo.bird), japaneseName(photo.scientific));
  assert.equal(japaneseName("Anser fabalis"), "オオヒシクイ");
  assert.equal(japaneseName("Anser serrirostris"), "ヒシクイ");
  assert.equal(japaneseName("Delichon lagopodum"), "シベリアイワツバメ");
  assert.equal(japaneseName("Delichon urbicum"), "ニシイワツバメ");
  assert.equal(japaneseName("Delichon dasypus"), "イワツバメ");
  assert.equal(japaneseName("constructor"), "");
});

test("the installed Japanese list has a name for every scientific label", { skip: !existsSync(japaneseList) }, () => {
  const { labels } = JSON.parse(readFileSync(japaneseList, "utf8"));
  const names = labels.map(([scientific]) => japaneseName(scientific));
  assert.equal(new Set(names).size, names.length);
  for (const name of names) assert.match(name, /\p{Script=Katakana}/u);
});

test("the album uses percentages in every language, including its accessible progress bar", () => {
  const entry = { scientific: "Passer montanus", en: "Tree Sparrow", es: "Gorrión molinero" };
  for (const language of ["ja", "en", "es"]) {
    setLanguage(language);
    const album = { seenCount: 2, total: 8, missing: Array(6).fill(entry) };
    const progress = speciesAlbumProgressHtml(album);
    const remaining = () => speciesAlbumMissingHtml({ count: album.total }, album);
    assert.match(t("stats.ofSpecies", { total: albumPercentage(album) }), /25\s?%/);
    assert.match(progress, /25\s?%/);
    assert.match(progress, /aria-valuemax="100" aria-valuenow="25"/);
    assert.doesNotMatch(progress, /8/);
    assert.match(remaining(), /75\s?%/);
    assert.ok(remaining().includes(language === "ja" ? "スズメ" : entry[language]));
    assert.doesNotMatch(remaining(), /<ol\b|[68]/);
    album.missing = Array(8).fill(entry);
    assert.match(remaining(), language === "ja" ? /残り100%/ : /100\s?%/);
    assert.doesNotMatch(remaining(), /8/);
    album.missing = [];
    assert.equal(remaining(), "");
  }
});
