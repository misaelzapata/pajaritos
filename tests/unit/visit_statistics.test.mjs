import assert from "node:assert/strict";
import { test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

installBrowserFixture();
const { activitySummary, measuredVisits } = await import("../../app/js/screens/stats-dashboard.js");
const { visitSpeciesNames, visitThumbnail } = await import("../../app/js/visits/visit-info.js");
const at = (day, hour) => new Date(2026, 0, day, hour).getTime();
const visit = (day, hour, ...names) => ({ time: at(day, hour), names });
const history = measuredVisits([
  visit(1, 0, "Hornero", "Hornero", "Benteveo"),
  visit(4, 10, "Hornero"),
  visit(5, 23, ...visitSpeciesNames({})),
  visit(6, 1, "Pajarito", "Hornero"),
  visit(7, 7, "Hornero"),
  { time: NaN, names: ["ignored"] },
]);
const album = measuredVisits([
  { ...visit(4, 10, "Hornero"), image: () => "older" },
  { ...visit(7, 7, "Hornero"), image: () => "newer" },
]);

test("history counts a visit once, with separate species and retained files", () => {
  const result = activitySummary(history, album, { period: "all" });
  assert.equal(result.count, 5);
  assert.equal(result.birds.length, 2);
  const [hornero, benteveo] = result.birds;
  assert.equal(hornero.total, 4);
  assert.equal(hornero.available, 2);
  assert.equal(hornero.image, "newer");
  assert.equal(benteveo.total, 1);
  assert.equal(benteveo.available, 0);
  assert.equal(benteveo.image, undefined);
  assert.equal(result.hours[0], 1);
  assert.equal(result.hours[23], 1);
  assert.deepEqual(result.weekdays, [1, 1, 1, 1, 0, 0, 1]);
});

test("week starts Monday, dates use local time and another day cannot provide a thumbnail", () => {
  const week = activitySummary(history, album, { period: "week" }, at(6, 20));
  assert.equal(week.count, 2);
  assert.equal(week.birds.length, 1);
  assert.equal(week.birds[0].available, 0);
  assert.equal(week.birds[0].image, undefined);
  assert.equal(activitySummary(history, album, { period: "day", day: "2026-01-05" }).birds.length, 0);
  assert.equal(activitySummary(history, album, { period: "month", month: "2026-02" }).count, 0);
});

test("the right picture follows each species including corrections", () => {
  const record = {
    thumb: "cover",
    species: { es: "Hornero", sure: true },
    extras: [{ es: "Benteveo", thumb: "other" }],
  };
  assert.equal(visitThumbnail(record, "Hornero"), "cover");
  assert.equal(visitThumbnail(record, "Benteveo"), "other");
  assert.equal(visitThumbnail(record, "Zorzal"), undefined);
  const corrected = { ...record, personSpecies: { es: "Zorzal" }, photoName: "Hornero" };
  assert.equal(visitThumbnail(corrected, "Zorzal"), "cover");
  assert.equal(visitThumbnail(corrected, "Hornero"), undefined);
  assert.equal(visitThumbnail({ ...corrected, personSpecies: { none: true } }, "Zorzal"), undefined);
});

test("a chosen calendar week includes Monday through Sunday and matches the available visits", () => {
  const result = activitySummary(history, album, { period: "pastWeek", week: "2025-12-29" }, at(6, 20));
  assert.equal(result.count, 2);
  assert.deepEqual(result.weekdays, [0, 0, 0, 1, 0, 0, 1]);
  assert.equal(result.birds[0].available, 1);
  assert.equal(result.birds[0].image, "older");
});
