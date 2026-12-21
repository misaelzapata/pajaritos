// Multivista's built page prepared to be shown at /multivista/: every name on it reaches the same file from there as
// from its former address in the app's folder, and its head names its one address and keeps it out of search results.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { serveViewerPage } from "../worker/scripts/viewer-page.mjs";
import { pageAsset } from "../worker/src/moved-addresses.js";

const FORMER = "https://pajaritos.app/app/multivista/";
const PAGE = "https://pajaritos.app/multivista/";
const HEAD = '<link rel="canonical" href="https://pajaritos.app/multivista/"><meta name="robots" content="noindex">';
// The page as the release build leaves it (release-assets.mjs): the release's modules and the credits a folder up, its
// artwork, its worker and the home computer's paths beside it.
const BUILT =
  '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width">\n' +
  '<title>pajaritos.app · Multivista</title><link rel="modulepreload" href="../v8/multivista/js/connection.js">' +
  '<link rel="modulepreload" href="../v8/js/core/env.js"><link rel="modulepreload" href="../v8/lib/msgpack.min.js">\n' +
  '<link rel="icon" sizes="32x32" href="_art/icono-32.png?v=4"><style>body{margin:0}</style>\n' +
  "<script>const SHEET = '_art/species-drawings.png'; fetch('_app/species?country=AR'); register('sw.js');</script>\n" +
  '<link rel="preload" as="script" href="../v8/multivista/js/viewer-ui.js" integrity="sha256-x">\n' +
  '<a id="wordmark" href="./"><img src="_art/wordmark.webp"></a><a href="../licencias.html" target="_blank">\n' +
  '<script src="../v8/multivista/js/viewer-ui.js" integrity="sha256-x"></script>\n' +
  '<script type="module">import("../v8/multivista/js/start.js").then((module) => module.start());</script>\n';

// The addresses a page names, in order: in its markup, its imports and its scripts' strings.
const names = (html) =>
  [...html.matchAll(/\b(?:href|src)="([^"]+)"|\bimport\("([^"]+)"\)|'([^']+)'/g)]
    .map((match) => match[1] ?? match[2] ?? match[3])
    .filter((name) => !name.startsWith("https:"));

function builtApp(t, page) {
  const app = mkdtempSync(join(tmpdir(), "pajaritos-viewer-"));
  t.after(() => rmSync(app, { recursive: true, force: true }));
  if (page !== null) {
    mkdirSync(join(app, "multivista"));
    writeFileSync(join(app, "multivista/index.html"), page);
  }
  return app;
}

function prepared(t, page = BUILT) {
  const app = builtApp(t, page);
  serveViewerPage(app, "/app/");
  return readFileSync(join(app, "multivista/index.html"), "utf8");
}

test("every name on the page reaches the same file from /multivista/ as from /app/multivista/", (t) => {
  const before = names(BUILT);
  const after = names(prepared(t));
  assert.equal(after.length, before.length);
  assert.ok(before.length >= 12);
  for (const [index, name] of after.entries()) {
    const former = new URL(before[index], FORMER).pathname;
    // The Worker answers an address under /multivista/ with its file in the app's folder (src/moved-addresses.js).
    const reached = new URL(name, PAGE).pathname;
    assert.equal(pageAsset(reached) ?? reached, former, name);
    assert.equal(new URL(name, FORMER).pathname, former, name);
  }
});

test("names outside the folder start at the app's folder; names beside the page stay beside it", (t) => {
  const page = prepared(t);
  assert.doesNotMatch(page, /["']\.\.\//);
  for (const name of ["/app/v8/multivista/js/connection.js", "/app/v8/js/core/env.js", "/app/licencias.html"]) {
    assert.ok(page.includes(`"${name}"`), name);
  }
  assert.ok(page.includes('import("/app/v8/multivista/js/start.js")'));
  for (const name of ["_art/icono-32.png?v=4", "./", "'_app/species?country=AR'", "'sw.js'"]) {
    assert.ok(page.includes(name), name);
  }
});

test("the head names /multivista/ as the page's one address and keeps it out of search results", (t) => {
  const page = prepared(t);
  assert.ok(page.includes("<title>pajaritos.app · Multivista</title>" + HEAD + "<link"));
  assert.equal(page.split('rel="canonical"').length, 2);
  assert.equal(page.replace(HEAD, "").replaceAll('"/app/', '"../'), BUILT);
});

test("a build without Multivista's page is left alone, and a page without a title is refused", (t) => {
  serveViewerPage(builtApp(t, null), "/app/");
  assert.throws(() => prepared(t, "<!doctype html><p>No title</p>"), /title/);
});
