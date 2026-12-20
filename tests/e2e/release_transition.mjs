// node --experimental-vm-modules tests/e2e/release_transition.mjs OLD_APP BUILT_APP
// Both inputs are trusted local release folders. Exercise real install, activation and fetch handlers.
// Link the actual startup and late Settings graphs. No camera, network, browser profile or application data.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { SourceTextModule } from "node:vm";
import { digest, SCOPE, serviceWorker } from "../unit/service_worker_fixture.mjs";

const [oldPath, currentPath] = process.argv.slice(2);
assert.ok(oldPath && currentPath && SourceTextModule, "Supply OLD_APP and BUILT_APP and enable VM modules");
const held = new Map();
const deferred = [];
const network = [];
let online = true;

function files(dir) {
  const root = resolve(dir);
  const read = (path) => {
    const file = resolve(root, path || "index.html");
    assert.ok(file.startsWith(root + sep));
    return readFileSync(file);
  };
  const html = read("index.html").toString();
  const worker = serviceWorker(SCOPE, { held, source: read("sw.js").toString() });
  const version = worker.VERSION.slice("pajaritos-".length);
  assert.ok(html.includes('data-version="' + version + '"'));
  const prefix = html.includes('src="' + version + '/js/main.js"') ? version + "/" : "";
  return { html, worker, version, read, prefix };
}

const old = files(oldPath);
const current = files(currentPath);
assert.ok(current.prefix, "Build the numbered release first");
assert.ok(Number(old.version.slice(1)) < Number(current.version.slice(1)));
let serving = old;
function relative(url) {
  const address = new URL(url, SCOPE);
  assert.ok(address.href.startsWith(SCOPE));
  return address.pathname.slice(new URL(SCOPE).pathname.length);
}

async function fetchLocal(input) {
  if (!online) throw new TypeError("Offline");
  const path = relative(input.url || input);
  try {
    const bytes = serving.read(path);
    network.push({ path, size: bytes.length });
    const response = new Response(bytes, { headers: { "Cross-Origin-Embedder-Policy": "require-corp" } });
    Object.defineProperty(response, "type", { value: "basic" });
    return response;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return new Response(null, { status: 404 });
  }
}

for (const release of [old, current]) release.worker.state.fetch = fetchLocal;

async function get(controller, path, navigate = false) {
  const request = { url: new URL(path, SCOPE).href, method: "GET", mode: navigate ? "navigate" : "cors" };
  let answer;
  controller.worker.handlers.get("fetch")({
    request,
    waitUntil: (task) => deferred.push(task),
    respondWith: (reply) => { answer = reply; },
  });
  return answer || fetchLocal(request);
}

async function verify(controller, release, path) {
  const response = await get(controller, path);
  assert.equal(response.status, 200, path);
  const bytes = new Uint8Array(await response.arrayBuffer());
  assert.equal(digest(bytes), digest(release.read(path)), path);
  return bytes;
}

async function startup(controller, release, settings = false) {
  const cache = new Map();
  const scripts = [...release.html.matchAll(/<script\b([^>]*)type="module"([^>]*)>([\s\S]*?)<\/script>/g)];
  const imports = scripts.map(([, left, right, body], i) => {
    const src = (left + right).match(/src="([^"]+)"/)?.[1];
    if (src) return src;
    const id = new URL("inline-" + i, SCOPE).href;
    cache.set(id, new SourceTextModule(body, { identifier: id }));
    return id;
  });
  if (settings) imports.push(release.prefix + "js/screens/settings-screen.js");
  assert.ok(imports.includes(release.prefix + "js/main.js"));
  const source = imports.map((path) => "import " + JSON.stringify(path) + ";").join("\n");
  const graph = new SourceTextModule(source, { identifier: SCOPE });
  await graph.link((name, parent) => {
    const url = new URL(name, parent.identifier).href;
    if (!cache.has(url)) {
      const path = relative(url);
      assert.ok(path.startsWith(release.prefix), path);
      cache.set(url, verify(controller, release, path).then((bytes) =>
        new SourceTextModule(new TextDecoder().decode(bytes), { identifier: url })));
    }
    return cache.get(url);
  });
  return cache.size - scripts.filter(([, left, right]) => !(left + right).includes("src=")).length;
}

async function navigation(controller, expected, path) {
  const response = await get(controller, path, true);
  assert.equal(response.status, 200);
  assert.equal(digest(await response.text()), digest(expected.html));
}

async function install({ worker }) {
  let done;
  worker.handlers.get("install")({ waitUntil: (task) => { done = task; } });
  await done;
  assert.equal(await worker.isWhole(), true);
  await worker.activate();
}

const stats = {
  from: old.version, to: current.version,
  oldPage: digest(old.html).slice(0, 12), newPage: digest(current.html).slice(0, 12),
};
await install(old);
for (const [path] of old.worker.ARGENTINA) await verify(old, old, path);
await (await old.worker.caches.open("pajaritos-files")).put(".selected-species-list", new Response("birds_ar"));
serving = current;
await navigation(old, old, "?lang=es");
stats.saved = await startup(old, old);
// A redirect can let the new page load while its requests are still intercepted by the earlier worker.
stats.fresh = await startup(old, current, true);
const previous = await old.worker.caches.open(old.worker.VERSION);
network.length = 0;
await install(current);
stats.installFiles = network.length;
stats.installBytes = network.reduce((sum, row) => sum + row.size, 0);
assert.equal(await previous.match("./"), undefined);
online = false;
stats.late = await startup(current, old, true);
await navigation(current, current, "");
await navigation(current, current, "index.html?lang=en");
stats.offline = await startup(current, current, true);
assert.equal(stats.offline, stats.fresh);
for (const [path] of current.worker.ARGENTINA) await verify(current, current, path);
stats.regional = current.worker.ARGENTINA.length;
assert.ok(stats.regional > 0);
// A missing saved script may be recovered only at the original address. A legacy path must fail closed.
const lazy = "js/screens/settings-screen.js";
assert.equal(await previous.delete(old.prefix + lazy), true);
online = true;
if (old.prefix) await verify(current, old, old.prefix + lazy);
else assert.equal((await get(current, lazy)).ok, false);
const path = current.prefix + lazy;
assert.equal(await (await current.worker.caches.open(current.worker.VERSION)).delete(path), true);
await verify(current, current, path);
online = false;
await verify(current, current, path);
await Promise.all(deferred);
console.log(JSON.stringify(stats));
