// Planted public text makes each wording rule fail (tools/check_wording.mjs): the author in the third person,
// «pájaro», a number of species, a particular home or city, a training recipe, an old finder label, a marketing
// adjective and the history of the work. The same words pass where a rule does not reach (code, link targets, the
// app's changelog, a screen's own finder labels), and an exception allows only its own line.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { checkWording, PUBLIC_SOURCES, sourceFiles } from "../../tools/check_wording.mjs";

const SPANISH_SAMPLES = {
  author: "Según el desarrollador, anda bien.",
  birdWord: "Llegó un pájaro al comedero.",
  count: "Reconoce más de mil aves de Argentina.",
  home: "Lo hago para mi comedero.",
  finderLabel: "Afinado (prueba)",
  changelog: "Nuevo buscador, ronda 3.",
};

function repository(t, files) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "pajaritos-wording-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    fs.writeFileSync(path.join(folder, name), text);
  }
  return folder;
}

const check = (folder, entries = []) => checkWording(folder, { sources: PUBLIC_SOURCES, entries });
const rulesOf = (findings) => findings.map((finding) => finding.split(": ")[1].split(",")[0]);

test("each rule finds its words in a document", (t) => {
  const folder = repository(t, {
    "README.md": [
      "Frames from the developer's cameras.",
      SPANISH_SAMPLES.author,
      SPANISH_SAMPLES.birdWord,
      SPANISH_SAMPLES.count,
      "It knows 1,018 species, and {total} birds of Argentina.",
      "A feeder in Córdoba.",
      SPANISH_SAMPLES.home,
      "Trained for 50 epochs with label smoothing.",
      `Download the «${SPANISH_SAMPLES.finderLabel}» finder.`,
      "An amazing camera.",
      "Version 2 (training round 3).",
    ].join("\n"),
  });
  const { findings } = check(folder);
  assert.deepEqual(rulesOf(findings), [
    "author",
    "author",
    "bird-word",
    "species-count",
    "species-count",
    "species-count",
    "home",
    "home",
    "recipe",
    "recipe",
    "finder-label",
    "hype",
    "history",
  ]);
  assert.match(findings[0], /^README\.md:1: author/);
});

test("plain public text passes", (t) => {
  const folder = repository(t, {
    "README.md": [
      "Point the camera at your feeder: the videos stay in your house.",
      "It recognizes the birds of Argentina. On the feeder test it finds 3,041 birds and 432 empty frames.",
      "Quick start for developers. Each photo is credited to its author.",
    ].join("\n"),
  });
  assert.deepEqual(check(folder).findings, []);
});

test("code, link targets, comments and attributes that are not read are left alone", (t) => {
  const folder = repository(t, {
    "docs/models.md": [
      "The file is `models/finder-round-3.onnx`; see [the arch](img/cordoba-arch.webp), `training round 3`.",
      "<!-- written in round 3 -->",
      "```sh",
      "echo 'the developer trained 50 epochs'",
      "```",
    ].join("\n"),
    "landing/site/index.html":
      '<!doctype html><html><body><img src="img/cordoba-arch.webp" alt="An amazing hornero">' +
      "<script>const note = 'the developer';</script></body></html>",
  });
  const { findings } = check(folder);
  assert.deepEqual(rulesOf(findings), ["hype"]);
  assert.match(findings[0], /^landing\/site\/index\.html:1: hype/);
});

test("a screen keeps its finder labels, and the changelog keeps its history", (t) => {
  const table = (finder, changelog) =>
    `export default {\n  "settings.tuned": ${JSON.stringify(finder)},\n  "whatsNew.tuned": ${JSON.stringify(changelog)}\n};\n`;
  const folder = repository(t, {
    "app/locales/es.js": table(SPANISH_SAMPLES.finderLabel, SPANISH_SAMPLES.changelog),
    "app/locales/en.js": table("Tuned (test)", "A new finder, round 3."),
    "docs/finders.md": `The ${SPANISH_SAMPLES.finderLabel} finder.\n`,
  });
  const { findings } = check(folder);
  assert.deepEqual(findings.length, 1);
  assert.match(findings[0], /^docs\/finders\.md:1: finder-label/);
});

test("an exception allows its own line only, and one that matches nothing fails", (t) => {
  const folder = repository(t, {
    "app/locales/en.js":
      'export default {\n  "about.made": "Made in Córdoba",\n  "about.home": "Our home in Córdoba"\n};\n',
  });
  const allowed = { path: "app/locales/*.js", rule: "home", text: '"Made in Córdoba"', reason: "The maker's mark." };
  const stale = {
    path: "app/locales/en.js",
    rule: "home",
    text: '"Made in Rosario"',
    reason: "A mark no longer used.",
  };
  const { findings } = check(folder, [allowed, stale]);
  assert.equal(findings.length, 3);
  assert.match(findings[0], /^app\/locales\/en\.js:3: home/);
  assert.match(findings[1], /^app\/locales\/en\.js:3: home/);
  assert.match(findings[2], /exception «"Made in Rosario"» matches nothing any more/);
});

test("a source whose files are not in the tree is skipped", (t) => {
  const folder = repository(t, { "README.md": "Pajaritos.\n", "docs/PUBLISHING.md": "The owner's token.\n" });
  const sources = [...PUBLIC_SOURCES, { path: "mobile/store/*.md", kind: "store" }];
  assert.deepEqual([...sourceFiles(folder, sources).keys()], ["README.md"]);
});

test("Japanese screen wording rejects technical details and list sizes but keeps visits and named slots", (t) => {
  const folder = repository(t, {
    "app/locales/ja.js": [
      '"test.count": "日本の鳥を４７５種類見分けます",',
      '"test.total": "{n}種の鳥",',
      '"test.words": "数百種の鳥",',
      '"test.technical": "モデルをダウンロード（10 MB）",',
      '"test.version": "v147",',
      '"test.keep": "{version}接続中",',
      '"test.visit": "鳥が{n}羽遊びに来ました",',
    ].join("\n"),
    "app/locales/ja-display.js": '"size": "ファイル",',
    "app/locales/en.js": '"test.keep": "Download, 10 MB",',
  });
  const { findings } = check(folder);
  assert.deepEqual(rulesOf(findings).sort(), [...Array(3).fill("ja-species-count"), ...Array(5).fill("ja-technical")]);
});
