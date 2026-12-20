// The built app prepared to be shown at the site's root: the page's base address, manifests that open the root, and
// the offline list naming the new bytes of both.
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { serveAtRoot } from "../worker/scripts/root-page.mjs";

const digest = (text) => createHash("sha256").update(text).digest("hex");
const STALE = "0".repeat(64);

function builtApp(t, page) {
  const folder = mkdtempSync(join(tmpdir(), "pajaritos-root-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const manifest = { id: "./", name: "Pajaritos", start_url: "./", scope: "./", display: "standalone" };
  const files = {
    "index.html": page,
    "manifest.json": JSON.stringify(manifest, null, 2) + "\n",
    "manifest.en.json": JSON.stringify({ ...manifest, lang: "en-US" }, null, 2) + "\n",
    "sw.js": [
      "const VERSION = 'pajaritos-v1';",
      "const CORE = [",
      ...["./", "index.html", "manifest.json", "manifest.en.json", "js/main.js"].map(
        (path) => `  ${JSON.stringify([path, STALE])},`,
      ),
      "];",
    ].join("\n"),
  };
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  return folder;
}

const PAGE =
  '<!doctype html>\n<html>\n  <head>\n    <meta charset="utf-8" />\n    <link rel="manifest" href="manifest.json" />\n';

test("the page names the app's folder as its base address before its first relative address", (t) => {
  const app = builtApp(t, PAGE);
  serveAtRoot(app, "/app/");
  const page = readFileSync(join(app, "index.html"), "utf8");
  assert.equal(
    page,
    '<!doctype html>\n<html>\n  <head>\n    <meta charset="utf-8" />\n    <base href="/app/" />\n' +
      '    <link rel="manifest" href="manifest.json" />\n',
  );
});

test("every manifest opens and covers the root and keeps its id, language and the rest", (t) => {
  const app = builtApp(t, PAGE);
  serveAtRoot(app, "/app/");
  for (const [name, lang] of [
    ["manifest.json", undefined],
    ["manifest.en.json", "en-US"],
  ]) {
    const manifest = JSON.parse(readFileSync(join(app, name), "utf8"));
    assert.deepEqual(manifest, {
      id: "./",
      name: "Pajaritos",
      start_url: "/",
      scope: "/",
      display: "standalone",
      ...(lang && { lang }),
    });
  }
});

test("the offline list names the new bytes of the page, its completion marker and the manifests", (t) => {
  const app = builtApp(t, PAGE);
  serveAtRoot(app, "/app/");
  const worker = readFileSync(join(app, "sw.js"), "utf8");
  const listed = Object.fromEntries(
    [...worker.matchAll(/\["([^"]+)",\s*"([0-9a-f]{64})"\]/g)].map((m) => [m[1], m[2]]),
  );
  const page = digest(readFileSync(join(app, "index.html"), "utf8"));
  assert.equal(listed["./"], page);
  assert.equal(listed["index.html"], page);
  for (const name of ["manifest.json", "manifest.en.json"]) {
    assert.equal(listed[name], digest(readFileSync(join(app, name), "utf8")), name);
  }
  assert.equal(listed["js/main.js"], STALE, "an unchanged file keeps its hash");
});

test("a page without its character set line is refused", (t) => {
  const app = builtApp(t, "<html><head><title>No charset</title>");
  assert.throws(() => serveAtRoot(app, "/app/"), /character set/);
});
