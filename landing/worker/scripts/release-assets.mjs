// Keep the release's module tree together, including code loaded after a service worker handoff.
// Only the copy under dist changes. Directly served source and native packages keep their original paths.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { compareVersions, pageVersion } from "../src/app-version.js";
import { checkPublishedName } from "./published-name.mjs";

const code = /^(?:(?:js|locales|multivista\/js)\/[\w/-]+\.js|css\/[\w/-]+\.css|lib\/(?:engine-wire|msgpack\.min)\.js|[\w-]+-worker\.js)$/;
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const read = (folder, file) => readFileSync(join(folder, file), "utf8");

function releaseVersion(folder) {
  const version = pageVersion(read(folder, "index.html"));
  if (!version) return null;
  if (!read(folder, "sw.js").includes("const VERSION = 'pajaritos-" + version + "';")) {
    throw new Error("The page and service worker disagree on the release");
  }
  return version;
}

// Only read the two literal arrays written by the app, without evaluating the service worker.
function list(source, name) {
  const match = source.match(new RegExp("const " + name + " = (\\[[\\s\\S]*?\\n\\]);"));
  if (!match) throw new Error("Missing service worker list " + name);
  return { text: match[1], values: JSON.parse(match[1].replace(/,\s*\]/g, "]")) };
}

function inventories(worker) {
  return ["CORE", "WORLD", "ARGENTINA", "REGIONAL"].map((name) => list(worker, name));
}

function rewrite(path, text, prefix) {
  if (path.endsWith(".html")) {
    // This includes the inline recovery import and the separate credits page.
    return text.replace(/(["'](?:\.\/)?)((?:js|css|locales)\/|lib\/(?:engine-wire|msgpack\.min)\.js)/g, "$1" + prefix + "$2");
  }
  if (path.endsWith(".css")) return text.replace(/(url\(\s*["']?)\.\.\/img\//g, "$1../../img/");
  if (path.endsWith("-worker.js")) return text.replace(/(["'])(lib|models)\//g, "$1../$2/");
  // A classic Worker's URL is relative to the document, even in an ES module.
  return text.replace(/(new Worker\(\s*["'])([\w-]+-worker\.js["'])/g, "$1" + prefix + "$2");
}

// The viewer imports phone modules two levels above its own modules. Keep that geometry, its page URL
// and its separate worker scope. Its modules are served online and never installed in the phone cache.
function publishViewer(app, prefix) {
  if (!existsSync(join(app, "multivista/js"))) return [];
  const page = "multivista/index.html";
  let html = read(app, page)
    .replace(/(["'])(?:\.\/)?js\//g, "$1../" + prefix + "multivista/js/")
    .replace(/(["'])\.\.\/(js|locales|lib)\//g, "$1../" + prefix + "$2/");
  const folder = prefix + "multivista/js/";
  mkdirSync(join(app, prefix, "multivista"));
  renameSync(join(app, "multivista/js"), join(app, folder));
  // A release can cache the UI independently of the document. Its exact numbered
  // bytes belong to both the integrity attribute and the retained release inventory.
  // Keep the engine and source runnable as one page, including older releases.
  const script = html.match(/<script id="viewer-ui">([\s\S]*?)<\/script>/);
  if (script) {
    const marker = '<script id="connection-hint">';
    if (!html.includes(marker)) throw new Error("Missing viewer bootstrap");
    const bytes = script[1];
    const file = folder + "viewer-ui.js";
    const digest = "sha256-" + createHash("sha256").update(bytes).digest("base64");
    const link = `<link rel="preload" as="script" href="../${file}" integrity="${digest}">`;
    const tag = `<script src="../${file}" integrity="${digest}"></script>`;
    html = html.replace(script[0], () => tag).replace(marker, () => link + marker);
    writeFileSync(join(app, file), bytes, { flag: "wx" });
  }
  writeFileSync(join(app, page), html);
  return readdirSync(join(app, folder), { recursive: true }).sort().flatMap((file) => {
    const path = folder + file.split(sep).join("/");
    if (!path.endsWith(".js")) return [];
    return [[path, hash(readFileSync(join(app, path)))]];
  });
}

function publishCurrent(app, prefix) {
  const worker = read(app, "sw.js");
  const groups = inventories(worker);
  const files = groups.flatMap((group) => group.values);
  const styles = list(worker, "STYLE_FILES");
  const paths = new Set(files.map(([path]) => path));
  if (!paths.has("js/main.js") || !paths.has("index.html") || !paths.has("./")) {
    throw new Error("Incomplete app entry list");
  }
  mkdirSync(join(app, prefix));
  const changed = new Map();
  for (const [path, digest] of files) {
    const file = path === "./" ? "index.html" : path;
    if (!code.test(file) && file !== "index.html" && file !== "licencias.html") continue;
    if (!changed.has(file)) {
      const before = read(app, file);
      const after = rewrite(file, before, prefix);
      changed.set(file, { before: hash(before), after: hash(after) });
      if (after !== before) writeFileSync(join(app, file), after);
    }
    if (changed.get(file).before !== digest) throw new Error("Stale source hash for " + path);
  }
  // The protocol also imports two files in lib/ as modules. The large inference runtimes keep their shared URLs.
  for (const file of ["js", "css", "locales"]) renameSync(join(app, file), join(app, prefix, file));
  for (const path of paths) {
    if (!code.test(path) || /^(?:js|css|locales)\//.test(path)) continue;
    mkdirSync(join(app, prefix, path, ".."), { recursive: true });
    renameSync(join(app, path), join(app, prefix, path));
  }
  const array = (rows) => "[\n" + rows.map((row) => "  " + JSON.stringify(row) + ",\n").join("") + "]";
  let result = worker.replace(styles.text, array(styles.values.map((file) => prefix + file)));
  const checksums = publishViewer(app, prefix);
  for (const group of groups) {
    const rows = group.values.map(([path, digest]) => {
      const file = path === "./" ? "index.html" : path;
      return [code.test(path) ? prefix + path : path, changed.get(file)?.after ?? digest];
    });
    checksums.push(...rows.filter(([path]) => path.startsWith(prefix)));
    result = result.replace(group.text, array(rows));
  }
  writeFileSync(join(app, "sw.js"), result);
  writeFileSync(join(app, prefix, "checksums.json"), JSON.stringify(checksums) + "\n");
}

// Check both sources before retaining a release. The viewer is online only, so it has no offline entries.
function checkPrevious(previous, prefix, entries) {
  const paths = new Map(entries);
  if (!paths.has(prefix + "js/main.js") || paths.size !== entries.length) {
    throw new Error("Invalid previous entry list");
  }
  const actual = readdirSync(join(previous, prefix), { recursive: true })
    .map((file) => file.split(sep).join("/"))
    .filter((file) => code.test(file));
  if (actual.length !== paths.size || actual.some((file) => !paths.has(prefix + file))) {
    throw new Error("Incomplete previous release");
  }
  const offline = inventories(read(previous, "sw.js")).flatMap((group) => group.values);
  for (const [file, digest] of offline) {
    if (file.startsWith(prefix) && paths.get(file) !== digest) {
      throw new Error("Previous offline list disagrees with " + file);
    }
  }
}

// Only the preceding release's verified code is carried forward. Never copy a previous page or its cached history.
function retainPrevious(app, previous, current) {
  const version = releaseVersion(previous);
  if (!version) throw new Error("Expected an older app release");
  checkPublishedName(read(app, "sw.js"), read(previous, "sw.js"));
  if (compareVersions(version, current) >= 0) throw new Error("Expected an older app release");
  const prefix = version + "/";
  if (existsSync(join(previous, "js/main.js"))) {
    if (existsSync(join(previous, prefix))) throw new Error("Mixed previous app layouts");
    return null;
  }
  const files = JSON.parse(read(previous, prefix + "checksums.json"));
  checkPrevious(previous, prefix, files);
  for (const [path, digest] of files) {
    if (!path.startsWith(prefix) || !code.test(path.slice(prefix.length))) {
      throw new Error("Invalid previous code path " + path);
    }
    const bytes = readFileSync(join(previous, path));
    if (hash(bytes) !== digest) throw new Error("Changed previous release file " + path);
    mkdirSync(join(app, path, ".."), { recursive: true });
    writeFileSync(join(app, path), bytes);
  }
  writeFileSync(join(app, prefix, "checksums.json"), JSON.stringify(files) + "\n");
  return prefix;
}

// Each previous app keeps its own release folder: the preceding release, and any older one still open in pages.
export function publishCode(app, ...previous) {
  const version = releaseVersion(app);
  if (!version) return [""];
  const prefix = version + "/";
  publishCurrent(app, prefix);
  const retained = [];
  for (const folder of previous.filter(Boolean)) {
    const kept = retainPrevious(app, folder, version);
    if (kept && retained.includes(kept)) throw new Error("The same previous release " + kept + " was named twice");
    if (kept) retained.push(kept);
  }
  return [prefix, ...retained];
}
