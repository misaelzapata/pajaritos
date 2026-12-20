import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { existsSync, readFileSync } from "node:fs";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

installBrowserFixture();
const { chooseCountry } = await import("../../app/js/country/selection.js");
const { setLanguage } = await import("../../app/js/i18n/i18n.js");
const { displayName, loadSpeciesNames } = await import("../../app/js/i18n/species-names.js");
const { visitHasSpecies, visitLabel, visitSpeciesNames } = await import("../../app/js/visits/visit-info.js");
const hash = (text) => createHash("sha256").update(text).digest("hex");

test("the selected region translates shared names while past visits retain their own English names", async (t) => {
  const es = "Lechuza de campanario";
  const american = { sci: "Tyto furcata", es, en: "American Barn Owl", sure: true };
  const western = { sci: "Tyto alba", es, en: "Western Barn Owl", sure: true };
  assert.equal(visitHasSpecies({ species: american }, es, western.sci), false);
  assert.equal(visitHasSpecies({ species: american }, es, american.sci), true);
  assert.equal(visitHasSpecies({ otherSpecies: [western] }, es, western.sci), true);
  assert.equal(visitHasSpecies({ species: western, personSpecies: american }, es, western.sci), false);
  assert.equal(visitHasSpecies({ species: { es, sure: true } }, es, american.sci), true);
  const paths = new Map();
  for (const [code, owl] of [
    ["us", american],
    ["uk", western],
  ]) {
    const base = "bird-species-" + code;
    const file = base + "-v5.onnx";
    const name = "birds_" + code + "_v5";
    const metadata = JSON.stringify({
      name,
      file,
      model_version: 5,
      labels: [[owl.sci, owl.en, owl.es]],
      input: { layout: "NHWC", size: 256 },
      output: { kind: "logits" },
      prior: 0.3,
      obs: [300],
      taxon_ids: [5],
    });
    const versions = [
      { name, file, version: 5, input_px: 256, bytes: 1, sha256: hash("x"), metadata_sha256: hash(metadata) },
    ];
    paths.set("models/" + base + ".json", metadata);
    paths.set("models/" + base + ".versions.json", JSON.stringify({ current: 5, versions }));
  }
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    requests.push(url);
    return new Response(paths.get(url), { status: paths.has(url) ? 200 : 404 });
  });
  for (const [code, species] of [
    ["US", american],
    ["IE", western],
    ["GB", western],
    ["US", american],
  ]) {
    chooseCountry(code);
    setLanguage("es");
    await loadSpeciesNames();
    assert.equal(visitLabel({ species }), es);
    setLanguage("en");
    assert.equal(displayName(es), species.en);
    assert.equal(visitLabel({ species: american }), american.en);
    assert.equal(visitLabel({ species: western }), western.en);
    assert.equal(visitLabel({ species: western, personSpecies: american }), american.en);
  }
  chooseCountry("BR");
  await loadSpeciesNames();
  assert.equal(visitLabel({ species: western }), western.en);
  assert.deepEqual(requests, [...paths.keys()]);
});

const { readChecklist, foldSpeciesName, loadChecklist } = await import("../../app/js/species/checklist.js");
const { guideCatalog, guideSightings } = await import("../../app/js/screens/field-guide-view.js");
const { speciesIndex } = await import("../../app/js/visits/species-index.js");
const { addToHistory, historyRow, readHistory, updateHistory } = await import("../../app/js/visits/history.js");
const readData = (file) => JSON.parse(readFileSync(new URL("../../app/" + file, import.meta.url)));
const national = readChecklist(readData("models/checklist-ar-2022.json"));
const guide = guideCatalog(national.species, [], () => null);
const visitFor = ([sci, en, es], recordedAt) => ({ recordedAt, species: { sci, es, en, sure: true } });
const recordFor = ([scientific, en, es], time) => ({ time, names: [{ scientific, en, es, name: es || en }] });
function matches(group, visit) {
  return [...group.aliases].some((name) =>
    visitHasSpecies(visit, name, {
      ...group.entry,
      scientificNames: group.scientificNames,
      includeUnnamed: group.includeUnnamed,
    }),
  );
}
test("scientific aliases open just the matching stored visits, including the full Argentine list when present", () => {
  const other = visitFor(["Other bird", "Other", "Otra"], 5);
  const names = new Set();
  // A clean checkout has the checklist but the matching labels arrive with the weights.
  const present = existsSync(new URL("../../app/models/birds_ar.json", import.meta.url));
  const labels = present
    ? readData("models/birds_ar.json").labels
    : [["Daptrius chimango", "Chimango Caracara", "Chimango"]];
  for (const label of labels) {
    const word = foldSpeciesName(label[0]);
    const entry = guide.byName.get(word);
    if (!entry || word === foldSpeciesName(entry.scientific)) continue;
    names.add(word);
    const visit = visitFor(label, 10);
    const group = guideSightings(guide, [recordFor(label, 10)], 20).get(entry);
    assert.ok(group, label[0]);
    assert.equal(group.count, 1);
    assert.equal(matches(group, visit), true, label[0]);
    assert.equal(visitHasSpecies(visit, label[2] || label[1], entry), true, label[0]);
    assert.equal(matches(group, other), false, label[0]);
    assert.equal(matches(group, { ...other, otherSpecies: [visit.species] }), true, label[0]);
    assert.equal(matches(group, { ...visit, personSpecies: other.species }), false, label[0]);
  }
  assert.ok(names.has("daptrius chimango"));
  if (present) assert.ok(names.size >= 31);
});
test("world names missing a scientific alias still open the correct Argentine checklist entry", () => {
  const found = new Set();
  for (const label of readData("models/aves.json")) {
    const [sci, en, es] = label;
    const byCommon = guide.byName.get(foldSpeciesName(es || en));
    if (!byCommon || guide.byName.has(foldSpeciesName(sci))) continue;
    const group = guideSightings(guide, [recordFor(label, 1)], 2).get(byCommon);
    assert.ok(group, sci);
    assert.ok(matches(group, visitFor(label, 1)), sci);
    assert.ok(!matches(group, visitFor(["Other bird", en, es], 2)), sci);
    found.add(sci);
  }
  assert.ok(found.has("Columba livia domestica"));
  assert.ok(found.has("Vireo olivaceus"));
  assert.ok(found.size >= 7);
});
test("a common name by itself never merges distinct regional birds into the national album", () => {
  const path = new URL("../../app/models/bird-species-us.json", import.meta.url);
  const examples = ["Netta rufina", "Icterus spurius", "Hydrobates furcatus"];
  const duck = guide.byName.get("spatula cyanoptera");
  const labels = existsSync(path)
    ? JSON.parse(readFileSync(path)).labels.filter(([sci]) => examples.includes(sci))
    : [[examples[0], "Other duck", duck.es]];
  assert.equal(labels.length, existsSync(path) ? examples.length : 1);
  for (const label of labels) {
    const [sci, en, es] = label;
    const candidate = guide.byName.get(foldSpeciesName(es || en));
    assert.ok(candidate, sci);
    const local = [candidate.scientific, candidate.en, candidate.es];
    const groups = guideSightings(guide, [recordFor(local, 1), recordFor(label, 2)], 3);
    assert.equal(groups.size, 2, sci);
    const foreign = groups.get(foldSpeciesName(sci));
    assert.ok(foreign && matches(foreign, visitFor(label, 2)), sci);
    assert.ok(!matches(foreign, visitFor(local, 1)), sci);
    assert.ok(!matches(groups.get(candidate), visitFor(label, 2)), sci);
  }
});
const owlName = "Lechuza de campanario";
const owls = [
  ["Tyto furcata", "American Barn Owl", owlName],
  ["Tyto alba", "Western Barn Owl", owlName],
];
test("the UK name is also a historical alias in Argentina, but the two saved owls keep their own entries", () => {
  const records = owls.map(recordFor);
  const visits = owls.map(visitFor);
  const groups = guideSightings(guide, records, 5);
  assert.equal(groups.size, 2);
  for (const [id, label] of owls.entries()) {
    const group = [...groups.values()].find((group) => group.entry.scientific === label[0]);
    assert.ok(matches(group, visits[id]));
    assert.ok(!matches(group, visits[1 - id]));
  }
});
test("plain chips, statistics and retained history keep shared common names separate across deletion and renaming", () => {
  const visits = owls.map(visitFor);
  const history = visits.map(historyRow);
  for (const [retained, rows] of [
    [visits, history],
    [visits, history.map((row) => row.slice(0, 5))],
    [[], history],
  ]) {
    const index = speciesIndex(retained, rows);
    const keys = rows.map((row) => index.historyKeys(row)[0]);
    assert.equal(new Set(keys).size, 2);
    for (const [i, key] of keys.entries()) {
      const { name, bird } = index.item(key);
      assert.equal(name, owlName);
      assert.ok(index.label(key).endsWith(" · " + owls[i][0]), index.label(key));
      assert.ok(visitHasSpecies(visits[i], name, bird));
      assert.ok(!visitHasSpecies(visits[1 - i], name, bird));
      if (retained.length) assert.deepEqual(index.visitKeys(retained[i]), [key]);
    }
  }
  for (const visit of visits) addToHistory(visit);
  assert.deepEqual(readHistory(), history);
  updateHistory({ ...visits[0], personSpecies: visits[1].species });
  assert.equal(readHistory()[0][5][0][0], "Tyto alba");
  updateHistory({ ...visits[0], personSpecies: { none: true } });
  assert.equal(readHistory()[0][5], null);
});

test("subspecies and common English names share one chip and history row even before the album opens", () => {
  const records = readData("models/aves.json");
  const world = new Map(records.map((row) => [row[0], row]));
  const fromGuide = (name) => {
    const item = guide.byName.get(foldSpeciesName(name));
    return [name, item.en, item.es];
  };
  for (const [parent, other] of [
    ["Columba livia", "Columba livia domestica"],
    ["Larus dominicanus", "Larus dominicanus dominicanus"],
    ["Hirundo rustica", "Hirundo rustica erythrogaster"],
    ["Nannopterum brasilianum", "Phalacrocorax brasilianus"],
  ]) {
    const primary = world.get(parent) || fromGuide(parent);
    const labels = [primary, world.get(other)];
    assert.ok(labels.every(Boolean), parent);
    const common = labels[1][2];
    const visits = labels.map(([sci, en], i) => visitFor([sci, en, common], i + 1));
    const rows = [...visits.map(historyRow), [100, 2, [common], null, 1]];
    for (const live of [visits, [], visits.slice().reverse()]) {
      const index = speciesIndex(live, rows);
      for (const visit of live) assert.deepEqual(index.visitKeys(visit), [common], parent);
      for (const row of rows) assert.deepEqual(index.historyKeys(row), [common], parent);
      assert.equal(index.item(common).bird, undefined);
      const catalog = guideCatalog(
        records
          .filter(([sci]) => [parent, other].includes(sci))
          .reverse()
          .map(([scientific, en, es]) => ({ scientific, en, es })),
        [],
        () => null,
      );
      const groups = guideSightings(catalog, labels.map(recordFor), 5);
      assert.equal(groups.size, 1, parent);
      assert.equal([...groups.values()][0].count, 2);
      if (world.has(parent)) assert.equal([...groups.values()][0].entry.scientific, parent);
    }
  }
});

test("an on-demand checklist resolves historical aliases without combining distinct species", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, "models/checklist-ar-2022.json");
    calls++;
    return Response.json(readData(url));
  });
  const old = readData("models/aves.json").find(([name]) => name === "Bubulcus ibis");
  const egret = [["Ardea ibis", "Western Cattle-Egret", old[2]], old].map(visitFor);
  const rows = egret.map(historyRow);
  const ready = new Promise((resolve) => speciesIndex(egret, rows, resolve));
  await ready;
  await loadChecklist();
  assert.equal(calls, 1);
  for (const entries of [egret, egret.slice().reverse(), []]) {
    const birds = speciesIndex(entries, rows);
    assert.deepEqual(
      rows.map((row) => birds.historyKeys(row)[0]),
      [old[2], old[2]],
    );
  }
  const visits = owls.map(visitFor);
  const index = speciesIndex(visits);
  assert.notEqual(index.visitKeys(visits[0])[0], index.visitKeys(visits[1])[0]);
});
test("mixed names merge only the real aliases even when a third species shares the Spanish name", () => {
  const old = readData("models/aves.json").find(([sci]) => sci === "Anas cyanoptera");
  const birds = [["Spatula cyanoptera", old[1], old[2]], old, ["Netta rufina", "Other duck", old[2]]];
  for (const labels of [birds, birds.slice().reverse()]) {
    const visits = labels.map(visitFor);
    const rows = visits.map(historyRow);
    const index = speciesIndex(visits, rows);
    const keys = visits.map((visit) => index.visitKeys(visit)[0]);
    assert.equal(new Set(keys).size, 2);
    assert.deepEqual(
      rows.map((row) => index.historyKeys(row)[0]),
      keys,
    );
    for (const key of new Set(keys)) {
      const { name, bird } = index.item(key);
      assert.deepEqual(
        visits.map((visit) => visitHasSpecies(visit, name, bird)),
        keys.map((k) => k === key),
      );
    }
  }
});

test("common names across the real lists agree with the national album in either visit order", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) => Response.json(readData(url)));
  await loadChecklist();
  const labels = readData("models/aves.json");
  for (const base of ["birds_ar", "bird-species-uk", "bird-species-us", "bird-species-jp"]) {
    const url = new URL("../../app/models/" + base + ".json", import.meta.url);
    if (existsSync(url)) labels.push(...JSON.parse(readFileSync(url)).labels);
  }
  // Keep the case difference and two English meanings of the same historic alias in a checkout without weights.
  labels.push(...owls, ["Columba livia", "Rock Pigeon", "Paloma Doméstica"]);
  const names = new Map();
  for (const label of labels) {
    const [, en, es] = label;
    const word = foldSpeciesName(es || en);
    if (!names.has(word)) names.set(word, []);
    names.get(word).push(label);
  }
  for (const [word, variants] of names) {
    if (new Set(variants.map(([sci]) => sci)).size < 2) continue;
    const results = [];
    for (const order of [variants, variants.slice().reverse()]) {
      const visits = order.map(visitFor);
      const rows = visits.map(historyRow);
      const index = speciesIndex(visits, rows);
      const keys = visits.map((visit) => index.visitKeys(visit)[0]);
      assert.deepEqual(
        rows.map((row) => index.historyKeys(row)[0]),
        keys,
        word,
      );
      const seen = guideSightings(guide, order.map(recordFor), 100);
      assert.equal(new Set(keys).size, seen.size, word);
      for (const key of new Set(keys)) {
        const { aliases, bird } = index.item(key);
        const active = visits.map((v) => [...aliases].some((name) => visitHasSpecies(v, name, bird)));
        assert.deepEqual(
          active,
          keys.map((k) => k === key),
          word,
        );
        assert.ok(
          [...seen.values()].some((group) => visits.every((visit, i) => matches(group, visit) === active[i])),
          word,
        );
      }
      results.push(seen.size);
    }
    assert.equal(results[0], results[1], word);
    if (word === foldSpeciesName(owlName)) assert.equal(results[0], 2);
    if (word === "paloma domestica") assert.equal(results[0], 1);
  }
});

test("pending birds keep their own names in an empty or mixed list and across a change of snapshot", () => {
  const confirmed = { recordedAt: 1, species: { es: "Chingolo", sure: true } };
  const unknown = { recordedAt: 2, unconfirmed: true };
  const pending = { recordedAt: 3, unconfirmed: true, species: { es: "Benteveo", sure: true } };
  for (const visits of [[], [confirmed], [unknown, pending], [confirmed, unknown, pending]]) {
    const index = speciesIndex(visits);
    assert.deepEqual(index.visitKeys(unknown), visitSpeciesNames(unknown));
    assert.deepEqual(index.visitKeys(pending), ["Benteveo"]);
    assert.deepEqual([...index.item("Benteveo").aliases], ["Benteveo"]);
    assert.deepEqual(index.visitKeys(confirmed), ["Chingolo"]);
  }
});
