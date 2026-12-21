// The addresses the Worker answers before the site's files (run_worker_first in worker/wrangler.toml): every address it
// moves and every clean address it answers from the app's folder. A file answers any other address by itself, so a
// missing route would show the file where a move or a page belongs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { movedTo, pageAsset, presentationPage } from "../worker/src/moved-addresses.js";

const config = readFileSync(new URL("../worker/wrangler.toml", import.meta.url), "utf8");
const routes = JSON.parse(config.match(/^run_worker_first = (\[[\s\S]*?\])$/m)[1].replace(/,\s*\]$/, "]"));
const answeredFirst = (path) =>
  routes.some((route) => (route.endsWith("*") ? path.startsWith(route.slice(0, -1)) : path === route));

const ADDRESSES = [
  "/", "/index.html", "/en", "/en/", "/en/index.html",
  "/app", "/app/", "/app/index.html", "/app/multivista", "/app/multivista/", "/app/multivista/index.html",
  "/multivista", "/multivista/", "/multivista/index.html", "/multivista/sw.js", "/multivista/_art/wordmark.webp",
  "/multivista/_app/species", "/info", "/info/", "/info/index.html", "/info/css/landing.css", "/en/info", "/en/info/",
  "/en/info/index.html", "/_/dev", "/_/dev/", "/_/dev/multivista/", "/_/dev/sw.js",
];
const FILES = [
  "/app/sw.js", "/app/manifest.json", "/app/v149.9/js/main.js", "/app/models/birds_ar.json", "/app/licencias.html",
  "/app/multivista/sw.js", "/app/multivista/_art/wordmark.webp", "/css/landing.css", "/sitemap.xml", "/robots.txt",
  "/downloads/", "/en/downloads/",
];

test("the Worker answers first every address it moves or shows a page at", () => {
  for (const path of ADDRESSES) {
    assert.ok(movedTo(path) || pageAsset(path) || presentationPage(path), path + " is not the Worker's");
    assert.ok(answeredFirst(path), path + " would reach the files first");
  }
});

test("the app's files, Multivista's included at their own address, are served without the Worker", () => {
  for (const path of FILES) {
    assert.equal(movedTo(path) || pageAsset(path) || presentationPage(path), null, path);
    assert.ok(!answeredFirst(path), path);
  }
});
