// Execute the bundled feature probe with isolation and shared memory, before loading a model.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { digest, serviceWorker, SCOPE } from "./service_worker_fixture.mjs";

const read = path => readFileSync(new URL("../../app/" + path, import.meta.url), "utf8");
const application = read("js/species/world-model.js");
const path = application.match(/loadScript\("(lib\/tflite-v2\/tf-tflite[^"]+)"\)/)[1];
const library = read(path);

for (const simd of [true, false]) {
  test("an isolated phone uses a shipped world model loader with SIMD " + simd, async () => {
    const scripts = [];
    const context = vm.createContext({
      URL, Blob, TextDecoder, TextEncoder, SharedArrayBuffer, crossOriginIsolated: true,
      MessageChannel: class { port1 = {postMessage() {}}; },
      navigator: { hardwareConcurrency: 8, userAgent: "Chrome" },
      tf: {}, location: new URL("https://example.test/app/"),
      WebAssembly: {
        async instantiate(bytes) {
          if (!simd && new Uint8Array(bytes).includes(0xfd)) throw new Error("SIMD unavailable");
          return {};
        },
      },
      document: {
        currentScript: { getAttribute: () => path },
        head: { appendChild() {}, removeChild() {} },
        createElement: () => ({
          setAttribute(key, url) {
            if (key === "src") scripts.push(new URL(url).pathname.slice(5));
          },
        }),
      },
    });
    context.window = context.self = context;
    vm.runInContext(library, context, { filename: path });
    const features = await context.tflite.getWasmFeatures();
    await new Promise(resolve => setImmediate(resolve));
    const stem = "tflite_web_api_cc" + (simd ? "_simd" : "");
    const base = "lib/tflite-v2/" + stem;
    assert.deepEqual(scripts, [base + ".js"]);
    assert.ok(read(base + ".js").includes('"../' + stem + '.wasm"'));
    assert.equal(features.multiThreading, false);
    assert.equal(features.simd, simd);
    const world = read("sw.js").split("const WORLD = [")[1].split("];")[0];
    for (const file of [path, base + ".js", "lib/" + stem + ".wasm"])
      assert.ok(world.includes(JSON.stringify(file)), file);
    assert.ok(world.includes(digest(library)));
  });
}

test("world inference passes a single thread to the model runner", async () => {
  let options;
  const tflite = { setWasmPath(folder) { assert.equal(folder, "lib/tflite-v2/"); }, loadTFLiteModel: (_, value) => { options = value; } };
  const source = application.replace(/^import .*$/gm, "").replace("export ", "");
  await vm.runInNewContext(source + "\nprepareWorldModel()", {
    navigator: {}, window: { tf: {}, tflite }, tflite, loadTf: async () => {}, prepareTf: async () => {},
    fetch: async () => ({json: async () => []}),
  });
  assert.equal(options?.numThreads, 1);
});

test("activation keeps a previous world loader without a second download on current phones", async () => {
  const worker = serviceWorker();
  await worker.complete();
  const shared = await worker.caches.open("pajaritos-files");
  const legacy = ["lib/tf-tflite.min.js", "lib/tf-tflite-single.min.js",
    "lib/tflite_web_api_cc.js", "lib/tflite_web_api_cc_simd.js"];
  for (const url of legacy) await shared.put(url, new Response("cached original"));
  await worker.activate();
  for (const url of legacy) {
    assert.ok(await shared.match(url), "activation lost " + url);
    await shared.delete(url);
  }
  const world = read("sw.js").split("const WORLD = [")[1].split("];")[0];
  for (const url of legacy) assert.ok(world.includes(digest(read(url))));
  for (const [, file] of world.matchAll(/\["([^"]+)",/g)) {
    if (legacy.includes(file) || file === path) continue;
    const cache = file.startsWith("lib/") || file.endsWith(".tflite") ? shared : await worker.caches.open(worker.VERSION);
    await cache.put(file, new Response("saved"));
  }
  worker.state.fetch = async () => new Response(library);
  let pending;
  worker.handlers.get("message")({
    data: { type: "cache-world-species" },
    source: { url: SCOPE },
    waitUntil: promise => { pending = promise; },
  });
  await pending;
  assert.ok(await shared.match(path));
  assert.equal(worker.state.requests.length, 1);
  for (const url of legacy) assert.equal(await shared.match(url), undefined);
});

// A shared asset is reused by URL. Replacing a loader under its original name would strand upgraded phones.
test("a world-list upgrade reuses the stored entry script but replaces both old bindings", async () => {
  for (const intact of [true, false]) {
    const worker = serviceWorker();
    const shared = await worker.caches.open("pajaritos-files");
    const previous = await worker.caches.open("pajaritos-v111");
    const page = "next release";
    worker.CORE.splice(0, worker.CORE.length, ["./", digest(page)], ["index.html", digest(page)]);
    const changed = ["lib/tflite-v2/tflite_web_api_cc.js", "lib/tflite-v2/tflite_web_api_cc_simd.js"];
    for (const [file] of worker.WORLD) {
      if (file.startsWith("lib/tflite-v2/")) continue;
      const cache = file.startsWith("lib/") || file.endsWith(".tflite") ? shared : previous;
      const bytes = readFileSync(new URL("../../app/" + file, import.meta.url));
      await cache.put(file, new Response(file === "lib/tf-tflite-single.min.js" && !intact ? "damaged" : bytes));
    }
    worker.state.fetch = async url => new Response(url === "index.html" ? page : read(url));
    await worker.saveVersion();
    await worker.activate();
    assert.deepEqual(worker.state.requests.map(row => row.request).sort(),
      ["index.html", ...changed, ...(intact ? [] : [path])].sort());
    worker.state.fetch = null;
    for (const file of [path, ...changed]) {
      const cached = await worker.answer({ request: new Request(SCOPE + file) }, file);
      assert.equal(digest(await cached.text()), digest(read(file)));
    }
    for (const file of changed) {
      const original = file.replace("tflite-v2/", "");
      assert.equal(digest(await (await shared.match(original)).text()), digest(read(original)));
    }
  }
});
