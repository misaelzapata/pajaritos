// Bundle a small published release and run it: the page preloads only the bundles, every module still runs once, the
// library files stay at their own addresses, and the offline list and checksums name the final bytes.
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { publishCode } from "../worker/scripts/release-assets.mjs";
import { BUNDLE_BANNER, bundleStartup } from "../worker/scripts/startup-bundle.mjs";

const digest = (text) => createHash("sha256").update(text).digest("hex");
const list = (rows) => "[\n" + rows.map((row) => "  " + JSON.stringify(row) + ",\n").join("") + "]";

function release(t) {
  const folder = mkdtempSync(join(tmpdir(), "pajaritos-bundle-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const page = [
    '<html data-version="v7">',
    '<link rel="stylesheet" href="css/a.css">',
    '    <link rel="modulepreload" href="js/early.js" />',
    '    <link rel="modulepreload" href="js/shared.js" />',
    '    <link rel="modulepreload" href="js/main.js" />',
    '    <link rel="modulepreload" href="js/wire.js" />',
    '    <link rel="modulepreload" href="lib/engine-wire.js" />',
    '<script type="module" id="early">import { boot } from "./js/early.js"; boot();</script>',
    '<script>import("./locales/" + lang + ".js");</script>',
    '<script type="module" src="js/main.js"></script>',
  ].join("\n");
  const files = {
    "index.html": page,
    "js/early.js": 'import { count } from "./shared.js";\nexport function boot() {\n  return count();\n}\n',
    "js/shared.js":
      "globalThis.sharedRuns = (globalThis.sharedRuns || 0) + 1;\nlet n = 0;\nexport function count() {\n  return ++n;\n}\n",
    "js/main.js":
      'import { count } from "./shared.js";\nimport { wire } from "./wire.js";\n' +
      'export const fromMain = count();\nexport const library = wire();\nexport const later = () => import("./lazy.js");\n',
    "js/wire.js": 'import "../lib/engine-wire.js";\nexport function wire() {\n  return globalThis.wire;\n}\n',
    "js/lazy.js": 'export default "lazy screen";\n',
    "locales/en.js": 'export default "en";\n',
    "lib/engine-wire.js": 'globalThis.wire = "library";\n',
    "css/a.css": "body { color: red; }\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  const entries = Object.entries({ ...files, "./": page }).map(([path, text]) => [path, digest(text)]);
  const groups = { STYLE_FILES: ["css/a.css"], CORE: entries, WORLD: [], ARGENTINA: [], REGIONAL: [] };
  const arrays = Object.entries(groups).map(([name, rows]) => "const " + name + " = " + list(rows) + ";");
  writeFileSync(join(folder, "sw.js"), "const VERSION = 'pajaritos-v7';\n" + arrays.join("\n") + "\n");
  return folder;
}

test("the page opens from a few bundles that run each module once and keep the library at its address", async (t) => {
  const app = release(t);
  const [prefix] = publishCode(app);
  const written = await bundleStartup(app, prefix);
  const page = readFileSync(join(app, "index.html"), "utf8");
  const preloads = [...page.matchAll(/<link rel="modulepreload" href="([^"]+)" \/>/g)].map((match) => match[1]);
  const chunks = written.filter((path) => path.startsWith("v7/js/chunks/"));
  assert.ok(chunks.length >= 1, "shared code lives in a chunk");
  assert.deepEqual(
    new Set(preloads),
    new Set([
      "v7/js/early.js",
      "v7/js/main.js",
      "v7/lib/engine-wire.js",
      ...chunks.filter((path) => !/lazy/.test(path)),
    ]),
  );
  assert.equal(page.match(/modulepreload/g).length, preloads.length);
  for (const path of written) assert.ok(readFileSync(join(app, path), "utf8").startsWith(BUNDLE_BANNER + "\n"), path);

  const early = await import(pathToFileURL(join(app, "v7/js/early.js")).href);
  const main = await import(pathToFileURL(join(app, "v7/js/main.js")).href);
  assert.equal(globalThis.sharedRuns, 1, "a module shared by two entries runs once");
  assert.equal(main.fromMain, 1);
  assert.equal(early.boot(), 2);
  assert.equal(main.library, "library");
  assert.equal((await main.later()).default, "lazy screen");

  const worker = readFileSync(join(app, "sw.js"), "utf8");
  const listed = new Map(JSON.parse(worker.match(/const CORE = (\[[\s\S]*?\n\]);/)[1].replace(/,\s*\]/g, "]")));
  for (const path of written) assert.equal(listed.get(path), digest(readFileSync(join(app, path))), path);
  assert.equal(listed.get("./"), digest(page));
  assert.equal(listed.get("index.html"), digest(page));
  const checksums = new Map(JSON.parse(readFileSync(join(app, "v7/checksums.json"), "utf8")));
  const code = readdirSync(join(app, "v7"), { recursive: true })
    .map((file) => "v7/" + file.split(sep).join("/"))
    .filter((path) => /\.(js|css)$/.test(path));
  assert.deepEqual(new Set(checksums.keys()), new Set(code));
  for (const path of code) assert.equal(checksums.get(path), digest(readFileSync(join(app, path))), path);
});

test("a page that does not load the release's main module is refused", async (t) => {
  const app = release(t);
  const [prefix] = publishCode(app);
  const page = join(app, "index.html");
  writeFileSync(page, readFileSync(page, "utf8").replace('<script type="module" src="v7/js/main.js"></script>', ""));
  await assert.rejects(bundleStartup(app, prefix), /does not load v7\/js\/main\.js/);
});
