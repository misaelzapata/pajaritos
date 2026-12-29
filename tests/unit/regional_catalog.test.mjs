// Cross-check the regional catalogs, immutable model names, ordered labels and offline manifests.
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";
import { digest, serviceWorker } from "./service_worker_fixture.mjs";

installBrowserFixture();
globalThis.crypto ||= webcrypto;
const { regions, regionFiles, regionForCountry, weightName } = await import("../../app/js/species/regions.js");
const { speciesModelChoice } = await import("../../app/js/species/model-loader.js");
const { readDescription, readWeights, validateDescription, verifyDescription } =
  await import("../../app/js/species/regional-package.js");
const app = new URL("../../app/", import.meta.url);
const read = (path) => readFileSync(new URL(path, app));
const lock = new Map();
for (const line of read("../tools/models.lock").toString().trim().split("\n")) {
  if (!line || line.startsWith("#")) continue;
  const [file, bytes, sha256, , asset] = line.split(/\s+/);
  lock.set(file, { bytes: Number(bytes), sha256, asset });
}

test("local and neighbouring lists share the right package and all other countries use the world list", () => {
  const codes = regions.flatMap(({ countries }) => countries);
  const southWest = ["FR", "ES", "PT", "IT", "CH", "AD", "MC", "SM", "VA"];
  const local = ["AR", "AT", "AU", "BE", "BR", "CN", "DE", "DK", "GB", "IE", "JP", "NL", "SE", "US", ...southWest];
  assert.deepEqual(codes.slice().sort(), local.sort());
  assert.equal(new Set(codes).size, codes.length);
  assert.equal(regionForCountry("IE"), regionForCountry("GB"));
  for (const code of ["NL", "BE", "AT", "DK", "SE"]) assert.equal(regionForCountry(code), regionForCountry("DE"));
  for (const code of southWest) assert.equal(regionForCountry(code).id, "bird-species-eu-sw");
  assert.notEqual(regionForCountry("FR"), regionForCountry("DE"));
  for (const [country, source] of [
    ["UY", "AR"],
    ["PY", "AR"],
    ["CL", "AR"],
    ["CA", "US"],
  ]) {
    assert.equal(regionForCountry(country), regionForCountry(source));
    assert.equal(speciesModelChoice("auto", true, country), regionForCountry(source).id);
  }
  for (const code of [...codes, "UY", "PY", "CL", "CA", "MX"])
    assert.equal(speciesModelChoice("aiy", true, code), "world");
  for (const preference of ["auto", "ar"]) {
    for (const code of ["US", "GB", "IE", "JP", "AU", "BR", "CN", "DE", "NL", "FR", "ES", "VA"]) {
      assert.equal(speciesModelChoice(preference, false, code), regionForCountry(code).id);
    }
    for (const code of ["NZ", "PL", "NO", "PE", "MX", "BO", "KR"]) {
      assert.equal(speciesModelChoice(preference, true, code), "world");
    }
  }
  assert.equal(speciesModelChoice("auto", true, "AR"), "auto");
  assert.equal(speciesModelChoice("aiy", true, "AR"), "world");
});

test("each region has the same active files and hashes in the release lock, registry and service worker", () => {
  const worker = serviceWorker();
  const listed = new Map([...worker.ARGENTINA, ...worker.REGIONAL]);
  assert.equal(listed.size, regions.length * 4);
  for (const [file] of worker.CORE) assert.ok(!listed.has(file), file);
  for (const region of regions) {
    const { registry, description } = regionFiles(region);
    const notice = "models/" + region.base + ".LICENSE.txt";
    const { current, versions } = JSON.parse(read(registry));
    const active = versions.at(-1);
    assert.equal(active.version, current);
    assert.equal(active.file, weightName(region, current));
    const weights = "models/" + active.file;
    assert.equal(listed.get(registry), digest(read(registry)));
    assert.equal(listed.get(notice), digest(read(notice)));
    assert.match(String(read(notice)), /CC BY-NC 4\.0/);
    assert.equal(listed.get(description), active.metadata_sha256);
    assert.equal(listed.get(weights), active.sha256);
    assert.equal(lock.get(description).sha256, active.metadata_sha256);
    assert.equal(lock.get(weights).sha256, active.sha256);
    assert.equal(lock.get(weights).bytes, active.bytes);
    if (region.id !== "bird-species-ar") {
      assert.equal(lock.get(weights).asset, active.file);
      assert.equal(lock.get(description).asset, active.file.replace(/\.onnx$/, ".json"));
    }
    // The unit suite also runs in a fresh checkout before the optional weights have been fetched.
    if (existsSync(new URL(description, app))) {
      const bytes = read(description);
      const metadata = JSON.parse(bytes);
      assert.equal(digest(bytes), active.metadata_sha256);
      validateDescription(region, metadata, active);
      assert.equal(metadata.labels.length, metadata.obs.length);
      assert.equal(metadata.labels.length, metadata.taxon_ids.length);
      // Each round chooses its prior power on validation photos; zero, no prior, is one of the choices.
      assert.ok(metadata.prior >= 0 && metadata.obs.some((count) => count > 0));
    }
    if (existsSync(new URL(weights, app))) assert.equal(digest(read(weights)), active.sha256);
  }
});

test("a swapped list, mismatched weights or different regional URL cannot be installed", async (t) => {
  const region = regionForCountry("US");
  const file = weightName(region, 7);
  const model = {
    model_version: 7,
    file,
    name: "birds_us_v7",
    input: { layout: "NHWC", size: 256 },
    output: { kind: "logits" },
    labels: [
      ["A", "A", "A"],
      ["B", "B", "B"],
    ],
    obs: [2, 35],
    prior: 0.3,
    taxon_ids: [7, 9],
  };
  const weights = "abcdefghij";
  const entry = {
    version: 7,
    file,
    name: model.name,
    bytes: weights.length,
    input_px: 256,
    sha256: digest(weights),
    metadata_sha256: digest(JSON.stringify(model)),
  };
  for (const changes of [{ obs: [2] }, { obs: [2, -1] }, { taxon_ids: [9] }, { prior: 2 }, { labels: [] }]) {
    assert.throws(() => validateDescription(region, { ...model, ...changes }, entry));
  }
  for (const file of ["../other.onnx", "https://example.org/weights", weightName(regionForCountry("JP"), 7)]) {
    assert.throws(() => validateDescription(region, { ...model, file }, { ...entry, file }));
  }
  const paths = regionFiles(region);
  const held = new Map([
    [paths.registry, JSON.stringify({ current: 7, versions: [entry] })],
    [paths.description, JSON.stringify(model)],
    ["models/" + file, weights],
  ]);
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  globalThis.fetch = async (path, options) => {
    assert.equal(options.mode, "same-origin");
    assert.equal(options.redirect, "error");
    assert.ok(held.has(path), path);
    return new Response(held.get(path));
  };
  const loaded = await readDescription(region);
  assert.deepEqual(await verifyDescription(region, loaded), entry);
  assert.equal(new TextDecoder().decode(await readWeights(entry)), weights);
  held.set(paths.description, JSON.stringify({ ...model, labels: model.labels.slice().reverse() }));
  await assert.rejects(verifyDescription(region, await readDescription(region)), /hash mismatch/);
  held.set("models/" + file, "ABCDEFGHIJ");
  await assert.rejects(readWeights(entry), /hash mismatch/);
  held.set("models/" + file, "abc");
  await assert.rejects(readWeights(entry), /Incomplete/);
});
