import assert from "node:assert/strict";
import { test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

installBrowserFixture();
const { visitBounds, visitPage, visitGroups, visitSelection } = await import("../../app/js/screens/visit-window.js");

test("relative filters include today and cross months and years in local time", () => {
  const jan = new Date(2027, 0, 3, 23, 55).getTime();
  assert.equal(visitBounds("all", {}, jan), null);
  assert.deepEqual(visitBounds("current", {}, jan), ["2027-01-01", "2027-01-03"]);
  assert.deepEqual(visitBounds("week", {}, new Date(2026, 11, 16)), ["2026-12-14", "2026-12-16"]);
  assert.deepEqual(visitBounds("current", {}, new Date(2024, 1, 29)), ["2024-02-01", "2024-02-29"]);
  assert.deepEqual(visitBounds("today", {}, jan), ["2027-01-03", "2027-01-03"]);
  assert.deepEqual(visitBounds("week", {}, jan), ["2026-12-28", "2027-01-03"]);
  assert.deepEqual(visitBounds("recent", {}, jan), ["2026-12-05", "2027-01-03"]);
  assert.deepEqual(visitBounds("day", { day: "2024-02-29" }), ["2024-02-29", "2024-02-29"]);
  assert.deepEqual(visitBounds("month", { month: "2024-02" }), ["2024-02-01", "2024-02-29"]);
  assert.deepEqual(visitBounds("month", { month: "2025-02" }), ["2025-02-01", "2025-02-28"]);
  assert.deepEqual(visitBounds("month", { month: "2026-12" }), ["2026-12-01", "2026-12-31"]);
  assert.deepEqual(visitBounds("interval", { from: "2027-01-01", through: "2026-12-28" }), [
    "2026-12-28",
    "2027-01-01",
  ]);
});

test("the calendar week starts on Monday across both daylight saving changes", () => {
  const original = process.env.TZ;
  try {
    process.env.TZ = "America/New_York";
    assert.deepEqual(visitBounds("week", {}, new Date(2026, 2, 9, 0, 10)), ["2026-03-09", "2026-03-09"]);
    assert.deepEqual(visitBounds("week", {}, new Date(2026, 10, 2, 23, 55)), ["2026-11-02", "2026-11-02"]);
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test("empty and shortened lists clamp the page and never build more than 24 visit cards", () => {
  assert.deepEqual(visitPage([], 99), { count: 0, index: 0, items: [] });
  const items = Array.from({ length: 241 }, (_, i) => i);
  assert.deepEqual(visitPage(items, -1).items, items.slice(0, 24));
  assert.deepEqual(visitPage(items, 300), { count: 11, index: 10, items: [240] });
  const fewer = items.slice(0, 240);
  assert.deepEqual(visitPage(fewer, 10), { count: 10, index: 9, items: fewer.slice(-24) });
  const restored = Array.from({ length: 11 }, (_, i) => visitPage(items, i).items).flat();
  assert.deepEqual(restored, items);
});

test("a day spans pages and does not collide with the same weekday, day and month in another year", () => {
  const visits = Array.from({ length: 30 }, (_, id) => ({
    id,
    recordedAt: new Date(2026, 0, 1, 23, 59 - id).getTime(),
  }));
  visits.push({ id: 30, recordedAt: new Date(2015, 0, 1, 23, 59).getTime() });
  const first = visitGroups(visits, visitPage(visits, 0).items);
  assert.equal(first.length, 1);
  assert.equal(first[0].visible.length, 24);
  assert.equal(first[0].all.length, 30);
  const second = visitGroups(visits, visitPage(visits, 1).items);
  assert.equal(second.length, 2);
  assert.match(second[0].label, /2026/);
  assert.match(second[1].label, /2015/);
  assert.deepEqual(second[0].all, first[0].all);
  assert.equal(second[0].visible.length, 6);
  assert.equal(second[1].visible.length, 1);
});

test("only valid selected visits count even across pages, dates, save state and species", () => {
  const entries = Array.from({ length: 240 }, (_, id) => ({ id, saved: id % 2 === 1 }));
  const filter = entries.slice(0, 32);
  const chosen = new Set(["0", "29", "31", "100", "400"]);
  const canChoose = (entry) => entry.id !== 31;
  const summary = visitSelection(filter, entries, chosen, canChoose);
  assert.equal(summary.eligible.length, 31);
  assert.equal(summary.complete, false);
  assert.deepEqual(
    summary.selected.map((item) => item.id),
    [0, 29, 100],
  );
  assert.equal(summary.outside, 1);
  for (const entry of summary.eligible) chosen.add(String(entry.id));
  const full = visitSelection(filter, entries, chosen, canChoose);
  assert.equal(full.complete, true);
  assert.equal(full.selected.length, 32);
  assert.equal(full.outside, 1);
  const empty = visitSelection([], entries, chosen, canChoose);
  assert.equal(empty.outside, full.selected.length);
  assert.equal(empty.complete, false);
  const afterRemoval = visitSelection(filter, filter, chosen, canChoose);
  assert.equal(afterRemoval.outside, 0);
});
