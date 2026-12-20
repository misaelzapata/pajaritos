// Presets apply before the Settings panel loads. A saved theme remains independent of panel material.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import "./app_modules.mjs";
const { localeTag, preferredLanguage } = await import("../../app/js/i18n/locale.js");

const html = readFileSync(new URL("../../app/index.html", import.meta.url), "utf8");
const startup = html
  .match(/<script type="module" id="pre-paint">([\s\S]*?)<\/script>/)[1]
  .replace(/^\s*import .*$/gm, "");
const { initBrandOptions } = await import("../../app/js/screens/brand-options.js");

function initialDocument(saved, language = "es-AR") {
  const dataset = {};
  const meta = {};
  const style = { setProperty: (key, value) => (dataset[key] = value) };
  const documentElement = { dataset, style, classList: { add() {} } };
  vm.runInNewContext(startup, {
    document: { documentElement, querySelector: () => meta },
    localStorage: { getItem: () => saved },
    navigator: { language },
    matchMedia: () => ({ matches: false }),
    migrateLocalStorage() {},
    localeTag,
    preferredLanguage,
    setTimeout() {},
  });
  return { lang: documentElement.lang, appearance: { ...dataset, color: meta.content } };
}

function beforePaint(saved) {
  return initialDocument(saved).appearance;
}

test("the first paint selects Japanese from the device or a saved choice independently of appearance", () => {
  assert.equal(initialDocument(null, "ja-JP").lang, "ja-JP");
  assert.equal(initialDocument("invalid", "ja").lang, "ja-JP");
  assert.equal(initialDocument('{"language":"ja"}', "es-AR").lang, "ja-JP");
  assert.equal(initialDocument('{"language":"es"}', "ja-JP").lang, "es-AR");
  assert.equal(initialDocument('{"language":"en"}', "ja-JP").lang, "en-US");
});

test("a fresh window and the first paint after a reload have the selected material and theme", () => {
  assert.deepEqual(beforePaint(null), { appearance: "glass", theme: "dark", color: "#0d0d0d" });
  assert.deepEqual(beforePaint('{"theme":"auto"}'), { appearance: "glass", theme: "auto", color: "#fff8ec" });
  assert.deepEqual(beforePaint('{"theme":"dark","appearance":"calm"}'), {
    appearance: "calm",
    theme: "dark",
    color: "#0d0d0d",
  });
  assert.deepEqual(beforePaint("invalid"), beforePaint(null));
});

test("the first paint honors zero transparency and limits saved values to the slider range", () => {
  const alpha = (value) => beforePaint(JSON.stringify({ transparency: value }))["--glass-transparency"];
  assert.equal(alpha("0"), "0");
  assert.equal(alpha("50"), "0.5");
  assert.equal(alpha(35), "0.35");
  for (const invalid of [-5, 60, "bad", null, 27]) assert.equal(alpha(invalid), undefined);
});

test("the header selects a preset while the Settings radio changes only the material", () => {
  const fields = new Map();
  function get(id) {
    if (!fields.has(id)) {
      const element = new EventTarget();
      element.setAttribute = (key, value) => (element[key] = value);
      fields.set(id, element);
    }
    return fields.get(id);
  }
  const dataset = {};
  const style = {
    setProperty(name, value) {
      this[name] = value;
    },
  };
  const logo = Object.assign(new EventTarget(), { value: "classic" });
  const footer = Object.assign(new EventTarget(), { value: "hills" });
  globalThis.document = {
    documentElement: { style, dataset },
    getElementById: get,
    addEventListener() {},
    querySelector: () => null,
    querySelectorAll: (selector) => {
      if (selector.includes("camera-logo")) return [logo];
      if (selector.includes("camera-footer")) return [footer];
      return [];
    },
  };
  get("setting-appearance").value = "glass";
  get("setting-theme").value = "dark";
  get("setting-transparency").valueAsNumber = 35;
  initBrandOptions();
  assert.equal(style["--glass-transparency"], "0.35");
  assert.equal(get("appearance-glass")["aria-pressed"], "true");
  assert.equal(get("look-glass").checked, true);
  const events = [];
  for (const setting of ["theme", "appearance"]) {
    get("setting-" + setting).addEventListener("input", (event) => events.push([setting, event.target.value]));
  }
  get("appearance-calm").onclick();
  assert.deepEqual(events, [
    ["theme", "light"],
    ["appearance", "calm"],
  ]);
  assert.equal(get("look-calm").checked, true);
  assert.equal(get("appearance-glass")["aria-pressed"], "false");
  get("look-glass").oninput();
  assert.equal(get("setting-theme").value, "light");
  assert.equal(dataset.appearance, "glass");
  assert.equal(get("appearance-glass")["aria-pressed"], "true");
  get("appearance-glass").onclick();
  assert.equal(get("setting-theme").value, "dark");
  get("setting-transparency").valueAsNumber = 0;
  get("setting-transparency").dispatchEvent(new Event("input"));
  assert.equal(style["--glass-transparency"], "0");
  assert.equal(get("transparency-value").textContent, "0%");
});
