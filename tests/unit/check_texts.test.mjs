// Planted faults make missing IDs, unused messages and changed renders fail the text check.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { checkTexts, readTable } from "../../tools/check_texts.mjs";

function fixture(t, es, en, caller = 't("test.note");') {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "pajaritos-text-check-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  fs.mkdirSync(path.join(folder, "locales"));
  fs.mkdirSync(path.join(folder, "js/i18n"), { recursive: true });
  for (const [language, table] of Object.entries({ es, en, ja: es, pt: es })) {
    fs.writeFileSync(path.join(folder, `locales/${language}.js`), `export default ${JSON.stringify(table)};\n`);
  }
  fs.writeFileSync(path.join(folder, "js/caller.js"), caller);
  fs.writeFileSync(path.join(folder, "index.html"), "<!doctype html><html><body></body></html>");
  fs.writeFileSync(
    path.join(folder, "js/i18n/i18n.js"),
    'export function setLanguage() {} export function msg(id) {return {messageId:id};} export function t() {return "changed";}\n' +
      "export function pluralForm(language, n) {return new Intl.PluralRules(language).select(n);}\n",
  );
  return folder;
}

test("language files contain strict JSON rather than executable object values", (t) => {
  const folder = fixture(t, { "test.note": "Text" }, { "test.note": "Text" });
  const file = path.join(folder, "locales/es.js");
  assert.deepEqual(readTable(file), { "test.note": "Text" });
  fs.writeFileSync(file, 'export default {"test.note":"Text",};');
  assert.throws(() => readTable(file));
  fs.writeFileSync(file, 'export default {"test.note": String("Text")};');
  assert.throws(() => readTable(file));
});

test("missing, extra and unused messages fail", async (t) => {
  const folder = fixture(t, { "test.note": "Text", "test.unused": "Unused" }, { "test.extra": "Extra" });
  const result = await checkTexts(folder);
  assert.ok(result.faults.some((fault) => fault.includes("English is missing test.note")));
  assert.ok(result.faults.some((fault) => fault.includes("English has extra test.extra")));
  assert.ok(result.faults.some((fault) => fault.includes("unused message test.unused")));
  fs.writeFileSync(path.join(folder, "js/caller.js"), 't("test.missing");');
  const changed = await checkTexts(folder);
  assert.ok(changed.faults.some((fault) => fault.includes("missing message test.missing")));
});

test("placeholder names and plural forms must agree", async (t) => {
  const folder = fixture(
    t,
    { "test.note": { one: "One {n}", other: "Many {n}" } },
    { "test.note": { one: "One {count}", other: "Many {n}", "=0": "None" } },
  );
  const result = await checkTexts(folder);
  assert.ok(result.faults.some((fault) => fault.includes("plural forms differ")));
  assert.ok(result.faults.some((fault) => fault.includes("placeholders differ")));
});

test("the actual runtime render is compared with each table", async (t) => {
  const folder = fixture(t, { "test.note": "Before {name}" }, { "test.note": "After {name}" });
  const result = await checkTexts(folder);
  assert.equal(result.renders, 24);
  assert.equal(result.faults.length, 24);
  assert.ok(result.faults.every((fault) => fault.includes('rendered "changed", expected')));
});

test("classic and module inline scripts count references and reject missing IDs", async (t) => {
  const folder = fixture(t, { "test.note": "Text" }, { "test.note": "Text" }, "");
  const page = path.join(folder, "index.html");
  fs.writeFileSync(
    page,
    '<!doctype html><html><head><script>const notice = "test.note";</script><script type="module">export const label = "test.missing";</script></head><body></body></html>',
  );
  const result = await checkTexts(folder);
  assert.ok(result.faults.some((fault) => fault.includes("index.html:1: missing message test.missing")));
  assert.ok(!result.faults.some((fault) => fault.includes("unused message test.note")));
});

test("legacy plural branches keep zero semantics and nested message values", async (t) => {
  const table = {
    "test.count": { "=0": "One {n}", one: "One {n}", other: "Many {n}" },
    "test.camera": "Camera{count}{details}",
    "test.cameraCount": " ({n} cameras)",
    "test.resolution": " {width}x{height}",
  };
  const folder = fixture(
    t,
    table,
    table,
    'const ids = ["test.count", "test.camera", "test.cameraCount", "test.resolution"];',
  );
  for (const module of ["i18n.js", "locale.js"])
    fs.copyFileSync(new URL(`../../app/js/i18n/${module}`, import.meta.url), path.join(folder, "js/i18n", module));
  const before = path.join(folder, "before");
  fs.mkdirSync(path.join(before, "js/i18n"), { recursive: true });
  fs.writeFileSync(path.join(before, "index.html"), "<!doctype html><html><body></body></html>");
  fs.writeFileSync(
    path.join(before, "js/i18n/i18n.js"),
    'function englishDictionary() {return {"One {#}":"One {#}", "Many {#}":"Many {#}", "Camera ({#} cameras) {#}x{#}":"Camera ({#} cameras) {#}x{#}"};}',
  );
  const mapFile = path.join(folder, "mapping.json");
  const mapping = {
    "One {#}": {
      id: "test.count",
      slots: ["n"],
      samples: [0, 1],
      reason: "The old branch selects singular at most one.",
    },
    "Many {#}": {
      id: "test.count",
      slots: ["n"],
      samples: [2, 5, 21],
      reason: "The old branch selects plural above one.",
    },
    "Camera ({#} cameras) {#}x{#}": {
      id: "test.camera",
      slots: ["n", "width", "height"],
      replacement: {
        id: "test.camera",
        values: {
          count: { messageId: "test.cameraCount", values: { n: { $value: "n" } } },
          details: {
            messageId: "test.resolution",
            values: { width: { $value: "width" }, height: { $value: "height" } },
          },
        },
      },
    },
  };
  fs.writeFileSync(mapFile, JSON.stringify(mapping));
  const result = await checkTexts(folder, { before, mapFile });
  assert.deepEqual(result.faults, []);
  assert.equal(result.baseline.compared, 20);
  mapping["One {#}"].samples = [];
  fs.writeFileSync(mapFile, JSON.stringify(mapping));
  const broken = await checkTexts(folder, { before, mapFile });
  assert.ok(broken.faults.some((fault) => fault.includes("invalid or unexplained sample bounds")));
});

test("Japanese must have every message, every plural form and the same placeholder occurrences", async (t) => {
  const original = { "test.note": { one: "{n}", other: "{n} of {n}" }, "test.keep": "Keep" };
  const folder = fixture(t, original, original, 't("test.note"); t("test.keep");');
  const changed = { "test.note": { other: "{n}" }, "test.extra": "Extra" };
  fs.writeFileSync(path.join(folder, "locales/ja.js"), `export default ${JSON.stringify(changed)};\n`);
  const { faults } = await checkTexts(folder);
  for (const fault of [
    "Japanese is missing test.keep",
    "Japanese has extra test.extra",
    "ja:test.note: plural forms differ",
    "ja:test.note:other: placeholders differ",
  ])
    assert.ok(
      faults.some((line) => line.includes(fault)),
      fault,
    );
});
