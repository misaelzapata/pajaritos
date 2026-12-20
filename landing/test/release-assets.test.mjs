// Build small, genuinely different releases. No network, model payload or application version change is needed.
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { appHeaders } from "../worker/scripts/app-headers.mjs";
import { checkPublishedName } from "../worker/scripts/published-name.mjs";
import { publishCode } from "../worker/scripts/release-assets.mjs";

const read = (root, path) => readFileSync(join(root, path), "utf8");
const digest = (text, encoding = "hex") => createHash("sha256").update(text).digest(encoding);
const list = (rows) => "[\n" + rows.map((row) => "  " + JSON.stringify(row) + ",\n").join("") + "]";

// `change` gives a build of the same name other bytes in one lazy module.
function sample(t, version, change = "") {
  const folder = mkdtempSync(join(tmpdir(), "pajaritos-code-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const page = [
    '<html data-version="' + version + '">',
    '<link rel="stylesheet" href="css/a.css"><link rel="modulepreload" href="js/main.js">',
    '<link rel="modulepreload" href="lib/engine-wire.js">',
    '<script type="module">import "./js/main.js"; import("./locales/" + lang + ".js");</script>',
    '<script type="module" src="js/main.js"></script>',
  ].join("\n");
  const files = {
    "index.html": page,
    "licencias.html": '<script type="module">import "./locales/en.js";</script>',
    "js/main.js": 'import "../lib/engine-wire.js"; import("./lazy.js"); new Worker("finder-worker.js");',
    "js/lazy.js": 'export default "' + version + change + '";',
    "js/world.js": 'export default "world";',
    "locales/en.js": 'export default "en";',
    "lib/engine-wire.js": "globalThis.wire = {};",
    "lib/model.js": "self.load = true;",
    "finder-worker.js": 'importScripts("lib/model.js"); new URL("models/coco/model.json", self.location.href);',
    "css/a.css": 'body { background: url("../img/sky.png"); }',
    "img/sky.png": "sky",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  const entries = Object.entries({ ...files, "./": page }).map(([path, text]) => [path, digest(text)]);
  const groups = {
    STYLE_FILES: ["css/a.css"],
    CORE: entries.filter(([path]) => path !== "js/world.js"),
    WORLD: entries.filter(([path]) => path === "js/world.js"),
    ARGENTINA: [],
    REGIONAL: [],
  };
  const arrays = Object.entries(groups).map(([name, rows]) => "const " + name + " = " + list(rows) + ";");
  writeFileSync(join(folder, "sw.js"), "const VERSION = 'pajaritos-" + version + "';\n" + arrays.join("\n"));
  return folder;
}

test("publication pins all entry points, nested imports, optional scripts, style paths and the finder policy", (t) => {
  const app = sample(t, "v7");
  const prefixes = publishCode(app);
  assert.deepEqual(prefixes, ["v7/"]);
  const html = read(app, "index.html");
  for (const url of ["v7/css/a.css", "v7/js/main.js", "v7/lib/engine-wire.js", "./v7/js/main.js", "./v7/locales/"]) {
    assert.ok(html.includes('"' + url + '"'), url);
  }
  assert.ok(read(app, "licencias.html").includes('"./v7/locales/en.js"'));
  assert.ok(read(app, "v7/js/main.js").includes('import("./lazy.js"); new Worker("v7/finder-worker.js")'));
  assert.ok(read(app, "v7/css/a.css").includes('url("../../img/sky.png")'));
  assert.ok(read(app, "v7/finder-worker.js").includes('"../lib/model.js"'));
  assert.ok(read(app, "v7/finder-worker.js").includes('"../models/coco/model.json"'));
  assert.ok(existsSync(join(app, "lib/model.js")));
  for (const old of ["js", "locales", "css", "lib/engine-wire.js", "finder-worker.js"]) {
    assert.equal(existsSync(join(app, old)), false, old);
  }
  const { CORE, STYLE_FILES, WORLD } = runInNewContext(read(app, "sw.js") + "\n({ CORE, STYLE_FILES, WORLD })");
  assert.equal(STYLE_FILES[0], "v7/css/a.css");
  assert.equal(WORLD[0][0], "v7/js/world.js");
  for (const [file, sha] of [...CORE, ...WORLD]) {
    assert.equal(digest(read(app, file === "./" ? "index.html" : file)), sha, file);
  }
  const headers = appHeaders(app, "/app/", prefixes);
  assert.match(headers, /\/app\/v7\/finder-worker\.js\n/);
  assert.doesNotMatch(headers, /\/app\/finder-worker\.js\n/);
  for (const page of [html, read(app, "licencias.html")]) {
    const inline = page.match(/<script type="module">([^<]+)<\/script>/)[1];
    assert.ok(headers.includes("'sha256-" + digest(inline, "base64") + "'"));
  }
});

function addViewer(root, version) {
  mkdirSync(join(root, "multivista/js"), { recursive: true });
  const viewer = [
    '<link rel="modulepreload" href="js/start.js">',
    '<link rel="modulepreload" href="../js/main.js">',
    '<link rel="modulepreload" href="../lib/engine-wire.js">',
    '<script type="module">import { open } from "./js/start.js";</script>',
    '<script>import("./js/start.js");</script>',
  ].join("\n");
  writeFileSync(join(root, "multivista/index.html"), viewer);
  writeFileSync(join(root, "multivista/js/start.js"), 'import "../../js/main.js"; export const open = "' + version + '";');
  writeFileSync(join(root, "multivista/sw.js"), "// viewer worker");
}

test("the viewer keeps its own address, worker and artwork while its imports follow the release", (t) => {
  const first = sample(t, "v7"), second = sample(t, "v8");
  addViewer(first, "v7");
  addViewer(second, "v8");
  publishCode(first);
  publishCode(second, first);
  const page = read(second, "multivista/index.html");
  for (const url of ["../v8/multivista/js/start.js", "../v8/js/main.js", "../v8/lib/engine-wire.js"]) {
    assert.ok(page.includes('href="' + url + '"'), url);
  }
  assert.equal(page.split('"../v8/multivista/js/start.js"').length, 4);
  assert.equal(read(second, "multivista/sw.js"), "// viewer worker");
  assert.equal(existsSync(join(second, "multivista/js/start.js")), false);
  assert.ok(!read(second, "sw.js").includes("multivista/js/start.js"));
  const headers = appHeaders(second, "/app/", ["v8/", "v7/"]);
  for (const match of page.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) {
    assert.ok(headers.includes("'sha256-" + digest(match[1], "base64") + "'"));
  }
  for (const version of ["v7", "v8"]) {
    const entry = read(second, version + "/multivista/js/start.js");
    assert.ok(entry.includes('import "../../js/main.js"'));
    assert.ok(entry.includes('"' + version + '"'));
    assert.equal(existsSync(join(second, version, "multivista/index.html")), false);
  }
  writeFileSync(join(second, "v8/multivista/js/start.js"), "tampered");
  assert.throws(() => publishCode(sample(t, "v9"), second), /Changed previous release file/);
});

test("the preceding release retains just its own verified code, including lazy and world modules", (t) => {
  const first = sample(t, "v7"), second = sample(t, "v8"), third = sample(t, "v9");
  publishCode(first);
  publishCode(second, first);
  const prefixes = publishCode(third, second);
  assert.deepEqual(prefixes, ["v9/", "v8/"]);
  assert.equal(read(third, "v8/js/lazy.js"), read(second, "v8/js/lazy.js"));
  assert.notEqual(read(third, "v8/js/lazy.js"), read(third, "v9/js/lazy.js"));
  assert.equal(read(third, "v8/js/world.js"), read(second, "v8/js/world.js"));
  assert.ok(appHeaders(third, "/app/", prefixes).includes("/app/v8/finder-worker.js\n"));
  assert.ok(!read(third, "sw.js").includes('"v8/'));
  for (const stale of ["v7", "v8/index.html", "v8/sw.js", "v8/img", "v8/lib/model.js"]) {
    assert.equal(existsSync(join(third, stale)), false, stale);
  }
});

test("neither a changed source nor a changed archived screen can acquire fresh trusted hashes", (t) => {
  const damaged = sample(t, "v7"), old = sample(t, "v7");
  writeFileSync(join(damaged, "js/main.js"), "changed");
  assert.throws(() => publishCode(damaged), /Stale source hash/);
  publishCode(old);
  writeFileSync(join(old, "v7/js/lazy.js"), "changed");
  assert.throws(() => publishCode(sample(t, "v8"), old), /Changed previous release file/);
  assert.throws(() => publishCode(sample(t, "v7"), old), /older app release/);
});

test("the first deployment publishes no moving aliases for legacy tabs", (t) => {
  const target = sample(t, "v8"), legacy = sample(t, "v7");
  assert.deepEqual(publishCode(target, legacy), ["v8/"]);
  assert.equal(existsSync(join(target, "js/lazy.js")), false);
  assert.equal(existsSync(join(target, "v7")), false);
});

test("a shortened preceding inventory cannot silently drop an older screen or viewer module", (t) => {
  for (const path of ["v7/js/lazy.js", "v7/multivista/js/start.js"]) {
    const old = sample(t, "v7");
    addViewer(old, "v7");
    publishCode(old);
    const inventory = JSON.parse(read(old, "v7/checksums.json"));
    const filtered = inventory.filter(([name]) => name !== path);
    assert.equal(filtered.length, inventory.length - 1);
    writeFileSync(join(old, "v7/checksums.json"), JSON.stringify(filtered));
    assert.throws(() => publishCode(sample(t, "v8"), old), /Incomplete previous release/);
  }
});

test("the preceding code must still match its original offline list", (t) => {
  const old = sample(t, "v7");
  publishCode(old);
  const lazy = "v7/js/lazy.js";
  const text = "an inconsistent copy";
  const inventory = JSON.parse(read(old, "v7/checksums.json"));
  inventory.find(([path]) => path === lazy)[1] = digest(text);
  writeFileSync(join(old, lazy), text);
  writeFileSync(join(old, "v7/checksums.json"), JSON.stringify(inventory));
  assert.throws(() => publishCode(sample(t, "v8"), old), /Previous offline list disagrees/);
});

test("a damaged release directory cannot masquerade as an unversioned app", (t) => {
  const old = sample(t, "v7");
  publishCode(old);
  mkdirSync(join(old, "js"));
  writeFileSync(join(old, "js/main.js"), "unversioned alias");
  assert.throws(() => publishCode(sample(t, "v8"), old), /Mixed previous app/);
});

test("the viewer UI has a single verified release URL shared by the preload and the page", (t) => {
  const first = sample(t, "v7");
  addViewer(first, "v7");
  const page = "multivista/index.html";
  const code = 'const goto = () => import("./js/start.js");';
  const start = '<script id="connection-hint">window.hint = true;</script>';
  const block = '<script id="viewer-ui">' + code + '</script>';
  writeFileSync(join(first, page), start + '<style>main{display:block}</style>' + block + read(first, page));
  const prefixes = publishCode(first);
  const html = read(first, page);
  const path = "v7/multivista/js/viewer-ui.js";
  const script = read(first, path);
  const attributes = '"../' + path + '" integrity="sha256-' + digest(script, "base64") + '"';
  assert.equal(script, 'const goto = () => import("../v7/multivista/js/start.js");');
  assert.ok(!html.includes(code) && !html.includes(script));
  assert.ok(html.includes('<link rel="preload" as="script" href=' + attributes + '>' + start));
  assert.ok(html.includes('<script src=' + attributes + '></script>'));
  assert.ok(html.indexOf("as=\"script\"") < html.indexOf("<style>"));
  assert.ok(html.indexOf("src=") < html.indexOf('type="module"'));
  assert.equal(new Map(JSON.parse(read(first, "v7/checksums.json"))).get(path), digest(script));
  assert.ok(!read(first, "sw.js").includes(path));
  const headers = appHeaders(first, "/app/", prefixes);
  assert.ok(!headers.includes(digest(script, "base64")));
  assert.ok(headers.includes(digest("window.hint = true;", "base64")));
  const second = sample(t, "v8");
  publishCode(second, first);
  assert.equal(read(second, path), script);
  writeFileSync(join(first, path), "unexpected");
  assert.throws(() => publishCode(sample(t, "v9"), first), /Changed previous release file/);
});

test("an incomplete viewer cannot silently publish a UI with no recovery action", (t) => {
  const app = sample(t, "v2");
  addViewer(app, "v2");
  writeFileSync(join(app, "multivista/index.html"), '<script id="viewer-ui">open()</script>');
  assert.throws(() => publishCode(app), /Missing viewer bootstrap/);
});

test("a revision is published in its own folder beside the retained release it revises", (t) => {
  const release = sample(t, "v7"), revision = sample(t, "v7.1");
  publishCode(release);
  const prefixes = publishCode(revision, release);
  assert.deepEqual(prefixes, ["v7.1/", "v7/"]);
  assert.ok(read(revision, "sw.js").includes("const VERSION = 'pajaritos-v7.1';"));
  assert.ok(read(revision, "index.html").includes('"v7.1/js/main.js"'));
  assert.ok(read(revision, "v7.1/js/lazy.js").includes('"v7.1"'));
  assert.ok(read(revision, "v7.1/js/main.js").includes('new Worker("v7.1/finder-worker.js")'));
  assert.ok(read(revision, "v7/js/lazy.js").includes('"v7"'), "pages still open on the release keep their code");
  assert.equal(read(revision, "v7/checksums.json"), read(release, "v7/checksums.json"));
  const { CORE } = runInNewContext(read(revision, "sw.js") + "\n({ CORE })");
  for (const [file, sha] of CORE) {
    assert.ok(!file.startsWith("v7/"), "the revision never installs the release's folder: " + file);
    assert.equal(digest(read(revision, file === "./" ? "index.html" : file)), sha, file);
  }
  const headers = appHeaders(revision, "/app/", prefixes);
  assert.match(headers, /\/app\/v7\.1\/finder-worker\.js\n/);
  assert.match(headers, /\/app\/v7\/finder-worker\.js\n/);
});

test("a later revision retains the one before it, ordered as numbers", (t) => {
  const ninth = sample(t, "v7.9"), tenth = sample(t, "v7.10");
  publishCode(ninth);
  assert.deepEqual(publishCode(tenth, ninth), ["v7.10/", "v7.9/"]);
  const back = sample(t, "v7.9", " again");
  assert.throws(() => publishCode(back, tenth), /v7\.9 is older than the published v7\.10: versions only go up/);
});

test("a second revision keeps the first revision and the release it revises when both are named", (t) => {
  const release = sample(t, "v7"), first = sample(t, "v7.1"), second = sample(t, "v7.2");
  publishCode(release);
  publishCode(first, release);
  const prefixes = publishCode(second, first, release);
  assert.deepEqual(prefixes, ["v7.2/", "v7.1/", "v7/"]);
  assert.equal(read(second, "v7.1/checksums.json"), read(first, "v7.1/checksums.json"));
  assert.equal(read(second, "v7/checksums.json"), read(release, "v7/checksums.json"));
  assert.ok(read(second, "v7/js/lazy.js").includes('"v7"'), "pages still open on the release keep their code");
  assert.ok(!read(second, "sw.js").includes('"v7/') && !read(second, "sw.js").includes('"v7.1/'));
  const headers = appHeaders(second, "/app/", prefixes);
  for (const prefix of prefixes) assert.ok(headers.includes("/app/" + prefix + "finder-worker.js\n"), prefix);
  assert.throws(
    () => publishCode(sample(t, "v7.3"), second, first, first),
    /The same previous release v7\.1\/ was named twice/,
  );
});

test("a build that reuses the published name with other files is refused and told its next name", (t) => {
  const published = sample(t, "v7");
  publishCode(published);
  assert.throws(
    () => publishCode(sample(t, "v7", " debug"), published),
    /v7 is already published with other files: name the changed build v7\.1/,
  );
  const revision = sample(t, "v7.1");
  publishCode(revision, published);
  assert.throws(
    () => publishCode(sample(t, "v7.1", " fixed"), revision),
    /v7\.1 is already published with other files: name the changed build v7\.2/,
  );
  assert.throws(() => publishCode(sample(t, "v7", " debug"), revision), /v7 is older than the published v7\.1/);
  assert.throws(() => publishCode(sample(t, "v7.1"), revision), /Expected an older app release/);
});

test("the published worker alone is enough to refuse a reused name", () => {
  const worker = (version, files) => "const VERSION = 'pajaritos-" + version + "';\nconst CORE = " + files + ";";
  const published = worker("v148", '[["./", "release"]]');
  checkPublishedName(published, published);
  checkPublishedName(worker("v148.1", '[["./", "debug"]]'), published);
  checkPublishedName(worker("v149", '[["./", "next"]]'), published);
  assert.throws(
    () => checkPublishedName(worker("v148", '[["./", "debug"]]'), published),
    /v148 is already published with other files: name the changed build v148\.1/,
  );
  assert.throws(() => checkPublishedName(worker("v147", "[]"), published), /v147 is older than the published v148/);
  assert.throws(() => checkPublishedName("no version here", published), /names no version/);
  assert.throws(() => checkPublishedName(published, "<html>not a worker</html>"), /names no version/);
});
