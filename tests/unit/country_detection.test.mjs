import assert from "node:assert/strict";
import { test } from "node:test";
import "./app_modules.mjs";

const { countries, detectCountry } = await import("../../app/js/country/detection.js");
const { listCountry, regionForCountry } = await import("../../app/js/species/regions.js");
const selection = await import("../../app/js/country/selection.js");

test("country, including aliases, takes precedence over the phone's language", () => {
  for (const [code, region, zones] of [
    ["AR", "ar", ["America/Argentina/Cordoba", "America/Buenos_Aires", "America/Jujuy"]],
    ["US", "us", ["America/New_York", "America/Indiana/Knox", "US/Pacific", "Pacific/Honolulu", "America/Adak"]],
    ["GB", "uk", ["Europe/London", "Europe/Belfast", "GB"]],
    ["IE", "uk", ["Europe/Dublin", "Eire"]],
    ["JP", "jp", ["Asia/Tokyo", "Japan"]],
    ["UY", "ar", ["America/Montevideo"]],
    ["PY", "ar", ["America/Asuncion"]],
    ["CL", "ar", ["America/Santiago", "Pacific/Easter"]],
    ["CA", "us", ["America/Toronto", "America/Coral_Harbour"]],
    ["FR", "eu-sw", ["Europe/Paris"]],
    ["ES", "eu-sw", ["Europe/Madrid"]],
    ["PT", "eu-sw", ["Europe/Lisbon"]],
    ["IT", "eu-sw", ["Europe/Rome"]],
    ["CH", "eu-sw", ["Europe/Zurich"]],
    ["VA", "eu-sw", ["Europe/Vatican"]],
  ]) {
    for (const zone of zones) {
      const country = detectCountry(zone, "pt-BR");
      assert.equal(country, code, zone);
      assert.equal(regionForCountry(country).id, "bird-species-" + region);
    }
  }
});

test("a country using the world list stays distinct from an inconclusive signal", () => {
  assert.equal(new Set(countries()).size, countries().length);
  for (const [zone, code] of [
    ["America/La_Paz", "BO"],
    ["Pacific/Auckland", "NZ"],
    ["Europe/Warsaw", "PL"],
    ["Asia/Calcutta", "IN"],
    ["Africa/Asmera", "ER"],
    ["Atlantic/Faeroe", "FO"],
    ["Pacific/Enderbury", "KI"],
  ]) {
    assert.equal(detectCountry(zone, "en-US"), code);
    assert.equal(regionForCountry(code), undefined);
  }
  for (const zone of ["UTC", "Etc/GMT+4", "Unknown/City", undefined]) {
    assert.equal(detectCountry(zone, "en-GB"), "GB");
    assert.equal(detectCountry(zone, "es-Latn-US-u-ca-iso8601"), "US");
    assert.equal(detectCountry(zone, "ja-JP"), "JP");
    assert.equal(detectCountry(zone, "en-IE"), "IE");
    assert.equal(detectCountry(zone, "es-MX"), "MX");
    for (const tag of ["ja", "en", "es-419", "en-ZZ", "bad_input", null]) assert.equal(detectCountry(zone, tag), "AR");
  }
});

test("manual country persists across initialization, and automatic is reversible", () => {
  selection.initCountry("IE");
  assert.equal(selection.currentCountry, "IE");
  selection.chooseCountry("JP");
  assert.equal(selection.currentCountry, "JP");
  selection.initCountry(selection.countryChoice);
  assert.equal(selection.currentCountry, "JP");
  for (const bad of ["UK", "__proto__", "", null, 12]) {
    selection.chooseCountry(bad);
    assert.equal(selection.countryChoice, "");
    assert.equal(selection.currentCountry, selection.automaticCountry);
  }
});

test("all countries keep their identity and use only the approved local, neighbouring or world list", async () => {
  const { speciesModelChoice } = await import("../../app/js/species/model-loader.js");
  const northWest = Object.fromEntries(["DE", "NL", "BE", "AT", "DK", "SE"].map((code) => [code, "eu-nw"]));
  const southWest = Object.fromEntries(
    ["FR", "ES", "PT", "IT", "CH", "AD", "MC", "SM", "VA"].map((code) => [code, "eu-sw"]),
  );
  const single = { AR: "ar", US: "us", GB: "uk", IE: "uk", JP: "jp", AU: "au", BR: "br", CN: "cn" };
  const local = { ...single, ...northWest, ...southWest };
  const neighbours = { UY: "AR", PY: "AR", CL: "AR", CA: "US" };
  const codes = new Set(countries());
  assert.equal(codes.size, 250);
  for (const code of [...Object.keys(local), ...Object.keys(neighbours), "XK"]) assert.ok(codes.has(code), code);
  for (const code of codes) {
    selection.chooseCountry(code);
    assert.equal(selection.currentCountry, code);
    const source = neighbours[code] || code;
    assert.equal(listCountry(code), source, code);
    const expected = local[source] ? "bird-species-" + local[source] : "world";
    assert.equal(regionForCountry(code)?.id || "world", expected, code);
    assert.equal(speciesModelChoice("auto", true, code), code === "AR" ? "auto" : expected, code);
    assert.equal(speciesModelChoice("aiy", true, code), "world", code);
  }
});
