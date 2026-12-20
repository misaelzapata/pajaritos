// A detail caption covers the whole run, including rows on neighbouring pages.
import assert from "node:assert/strict";
import { test } from "node:test";
import "./app_modules.mjs";

const { visitRunHeading } = await import("../../app/js/visits/visit-run.js");
const { isNamedSpecies } = await import("../../app/js/i18n/format.js");
const { setLanguage } = await import("../../app/js/i18n/i18n.js");
const row = (hour, minute, ...names) => ({ recordedAt: new Date(2026, 11, 16, hour, minute).getTime(), names });
const heading = (rows, i) => visitRunHeading(rows, rows[i], (visit) => visit.names);

test("a run keeps its two start times, crossing pages but stopping at an interruption", () => {
  const rows = Array.from({ length: 26 }, (_, i) => row(9, 30 - i, "Hornero"));
  rows.push(row(8, 55, "hornero"), row(8, 44, "Hornero"));
  rows.unshift(row(9, 31, "Benteveo"));
  assert.equal(heading(rows, 24), "27 visitas seguidas · 8:55–9:30");
  assert.equal(heading(rows, 0), "");
  assert.equal(heading(rows, 28), "");
  assert.equal(heading(rows, -1), "");
  setLanguage("en");
  try {
    assert.equal(heading(rows, 1), "27 consecutive visits · 8:55–9:30");
  } finally {
    setLanguage("es");
  }
});

test("runs respect the local day, named species order and legacy unnamed visits", () => {
  const rows = [
    row(0, 12, "Hornero", "Gorrión"),
    row(0, 10, "gorrion", "Hornero"),
    row(0, 9, "Gorrión", "Hornero"),
    row(0, 7, "Sin identificar"),
    row(0, 0, "Pajarito"),
    row(0, -1, "Pajarito"),
  ];
  assert.equal(heading(rows, 0), "");
  assert.equal(heading(rows, 1), "2 visitas seguidas · 0:09–0:10");
  assert.equal(heading(rows, 3), "2 visitas seguidas · 0:00–0:07");
  assert.equal(heading(rows, 5), "");
});

test("historical placeholders never become display names and complete species names survive", () => {
  for (const value of ["Pájaro", " pájaro ", "PÁJAROS", "Pajarito", "Pajaritos", "Sin identificar", "", null])
    assert.equal(isNamedSpecies(value), false);
  assert.equal(isNamedSpecies("Pájaro campana"), true);
});
