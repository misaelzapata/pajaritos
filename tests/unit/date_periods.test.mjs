// Calendar movement follows days with visits, including weeks split across years.
import assert from "node:assert/strict";
import { test } from "node:test";
import "./app_modules.mjs";

const { dateCounts, periodNeighbors, visitBounds, weekCaption, weekDates, weeksInMonth } =
  await import("../../app/js/screens/date-periods.js");
const counts = dateCounts(["2026-10-19", "2026-12-31", "2027-01-01", "2027-01-01", "2027-01-12", "2027-01-15"]);
const now = new Date(2027, 0, 12, 10);

test("a week spans a year boundary and the current week only counts visits through today", () => {
  assert.deepEqual(weeksInMonth("2027-01", counts, "2027-01-12"), [
    { start: "2026-12-28", through: "2027-01-03", count: 3 },
    { start: "2027-01-11", through: "2027-01-12", count: 1 },
  ]);
  assert.deepEqual(visitBounds("pastWeek", { week: "2027-01-01" }, now), ["2026-12-28", "2027-01-03"]);
  assert.deepEqual(weeksInMonth("2026-11", counts, "2027-01-12"), []);
});

test("date arrows skip empty days, weeks and months in both directions", () => {
  const step = (period, values = {}) => periodNeighbors(period, values, counts, now);
  assert.deepEqual(step("today").earlier, ["day", "2027-01-01"]);
  assert.deepEqual(step("day", { day: "2027-01-01" }).later, ["today"]);
  assert.deepEqual(step("week").earlier, ["pastWeek", "2026-12-28"]);
  assert.deepEqual(step("pastWeek", { week: "2026-12-28" }).later, ["week"]);
  assert.deepEqual(step("current").earlier, ["month", "2026-12"]);
  assert.deepEqual(step("month", { month: "2026-12" }).earlier, ["month", "2026-10"]);
  assert.deepEqual(step("month", { month: "2026-12" }).later, ["current"]);
  assert.equal(step("month", { month: "2026-10" }).earlier, null);
  assert.equal(step("today").later, null);
  assert.equal(step("interval"), null);
});

test("historical weeks keep seven local dates across daylight saving changes, New Year and leap day", () => {
  const original = process.env.TZ;
  try {
    for (const zone of ["America/New_York", "America/Argentina/Cordoba", "Europe/Berlin"]) {
      process.env.TZ = zone;
      for (const [day, start, end] of [
        ["2024-02-29", "2024-02-26", "2024-03-03"],
        ["2026-03-08", "2026-03-02", "2026-03-08"],
        ["2026-03-29", "2026-03-23", "2026-03-29"],
        ["2026-11-01", "2026-10-26", "2026-11-01"],
        ["2027-01-01", "2026-12-28", "2027-01-03"],
      ]) {
        assert.deepEqual(weekDates(day), [start, end]);
        assert.deepEqual(visitBounds("pastWeek", { week: start }), [start, end]);
      }
    }
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test("a cross-year week keeps both years in the accessible label and fits the narrow button", () => {
  const bounds = ["2026-12-28", "2027-01-03"];
  const full = weekCaption(bounds);
  assert.match(full, /2026/);
  assert.match(full, /2027/);
  const compact = weekCaption(bounds, true);
  assert.doesNotMatch(compact, /2026|2027/);
  assert.match(compact, /28/);
  assert.match(compact, /3/);
  assert.ok(compact.length < 20);
});
