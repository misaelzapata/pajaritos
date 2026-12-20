// An explicit regional preference remains in force when a release file is missing.
import assert from "node:assert/strict";
import { test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const { document } = installBrowserFixture();
const { loadSpeciesModel, resetSpeciesModel } = await import("../../app/js/species/species-model.js");
document.getElementById("setting-species-model-id").value = "ar";
window.tf = globalThis.tf = { getBackend: () => "cpu", ready: async () => {} };
window.tflite = globalThis.tflite = { setWasmPath() {}, loadTFLiteModel: async () => ({}) };

test("a missing regional list never silently downloads a second model", async () => {
  const requested = [];
  globalThis.fetch = async (url) => {
    requested.push(url);
    return new Response("", { status: 404 });
  };
  await assert.rejects(loadSpeciesModel(), /404/);
  assert.deepEqual(requested, ["models/birds_ar.json"]);
  resetSpeciesModel();
});

test("the world list remains available by explicit choice", async () => {
  document.getElementById("setting-species-model-id").value = "aiy";
  globalThis.fetch = async () => Response.json([]);
  const model = await loadSpeciesModel();
  assert.equal(model.kind, "tflite");
  document.getElementById("setting-species-model-id").value = "ar";
  resetSpeciesModel();
});

test("a temporary failure does not replace the explicit regional preference", async () => {
  globalThis.fetch = async () => new Response("", { status: 503 });
  await assert.rejects(loadSpeciesModel(), /503/);
  assert.equal(document.getElementById("setting-species-model-id").value, "ar");
});
