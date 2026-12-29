// A clean install fetches no regions. A page selects its package, including the offline restart case.
import assert from "node:assert/strict";
import { test } from "node:test";
import { digest, serviceWorker, SCOPE } from "./service_worker_fixture.mjs";

function fixture() {
  const worker = serviceWorker();
  const files = new Map();
  // Keep the real paths and algorithms. Small bodies make a corrupted response and a retry inexpensive.
  for (const row of [...worker.ARGENTINA, ...worker.REGIONAL, ...worker.WORLD]) {
    const path = row[0];
    files.set(path, "test bytes for " + path);
    row[1] = digest(files.get(path));
    worker.optionalHashes.set(path, row[1]);
  }
  const fetch = async (path, options) => {
    assert.equal(options.mode, "same-origin");
    assert.equal(options.redirect, "error");
    return files.has(path) ? new Response(files.get(path)) : new Response("", { status: 404 });
  };
  function select(base, url = SCOPE) {
    let result;
    let completion;
    worker.handlers.get("message")({
      data:
        base === "none"
          ? { type: "no-species-list" }
          : base === "world"
            ? { type: "cache-world-species" }
            : { type: "cache-region", base },
      source: { url },
      ports: [
        {
          postMessage(value) {
            result = value;
          },
        },
      ],
      waitUntil(task) {
        completion = task;
      },
    });
    return Promise.resolve(completion).then(() => result);
  }
  const read = (path) => worker.answer({ request: new Request(SCOPE + path) }, path);
  return { worker, files, fetch, select, read };
}

test("requesting Japan saves exactly that list and weights and serves them with the network gone", async () => {
  const { worker, files, fetch, select, read } = fixture();
  await worker.complete();
  worker.state.fetch = fetch;
  const japanese = [...files.keys()].filter((path) => path.startsWith("models/bird-species-jp"));
  assert.equal(japanese.length, 4);
  // Concurrent pages share one download of each file.
  assert.deepEqual(await Promise.all([select("bird-species-jp"), select("bird-species-jp")]), [true, true]);
  assert.deepEqual(worker.state.requests.map(({ request }) => request).sort(), japanese.sort());
  worker.state.requests.length = 0;
  worker.state.fetch = null;
  await worker.activate();
  assert.equal(await select("bird-species-jp", SCOPE + "index.html?test"), true);
  for (const path of japanese) assert.equal(await (await read(path)).text(), files.get(path));
  assert.equal(worker.state.requests.length, 0);
  assert.equal(await select("bird-species-us"), false);
  for (const path of japanese) assert.equal(await (await read(path)).text(), files.get(path));
});

test("an invalid response does not enter the cache and a retry requests only the missing file", async () => {
  const { worker, files, fetch, select, read } = fixture();
  await worker.complete();
  const model = [...files.keys()].find((path) => path.startsWith("models/bird-species-uk-") && path.endsWith(".onnx"));
  worker.state.fetch = (path, options) => (path === model ? new Response("truncated") : fetch(path, options));
  assert.equal(await select("bird-species-uk"), false);
  assert.equal(await (await worker.caches.open("pajaritos-files")).match(model), undefined);
  worker.state.requests.length = 0;
  worker.state.fetch = fetch;
  assert.equal(await select("bird-species-uk"), true);
  assert.deepEqual(
    worker.state.requests.map(({ request }) => request),
    [model],
  );
  worker.state.fetch = null;
  assert.equal(await (await read(model)).text(), files.get(model));
});

test("an existing Argentine install is reused without an automatic Argentina request", async () => {
  const { worker, files, select, read } = fixture();
  const earlier = await worker.caches.open("pajaritos-v111");
  await earlier.put("./", new Response("earlier app"));
  for (const [path] of worker.ARGENTINA) {
    const cache = path.endsWith(".onnx") ? await worker.caches.open("pajaritos-files") : earlier;
    await cache.put(path, new Response(files.get(path)));
  }
  await worker.complete();
  await worker.activate();
  assert.equal(await select("birds_ar"), true);
  for (const [path] of worker.ARGENTINA) assert.equal(await (await read(path)).text(), files.get(path));
  assert.equal(worker.state.requests.length, 0);
});

test("only app pages can request a known region and missing packages do not trigger another one", async () => {
  const { worker, select } = fixture();
  await worker.complete();
  for (const base of ["", null, {}, "bird-species-nz", "bird-species-", "../", "bird-species-uk-v5.onnx"]) {
    assert.equal(await select(base), undefined);
  }
  for (const url of [SCOPE + "multivista/", SCOPE + "licencias.html", "https://other.example/"]) {
    assert.equal(await select("bird-species-us", url), undefined);
  }
  assert.equal(worker.state.requests.length, 0);
  assert.equal(await select("bird-species-us"), false);
  assert.ok(worker.state.requests.every(({ request }) => request.startsWith("models/bird-species-us")));
});

async function upgrade() {
  const candidate = fixture();
  const { worker, files, fetch } = candidate;
  const index = "<html data-version='new'>";
  worker.CORE.splice(0, worker.CORE.length, ["./", digest(index)], ["index.html", digest(index)]);
  const previous = await worker.caches.open("pajaritos-v111");
  const shared = await worker.caches.open("pajaritos-files");
  const current = await worker.caches.open(worker.VERSION);
  await previous.put("./", new Response("previous release"));
  await previous.put("index.html", new Response("previous release"));
  const online = async (path, options) => (path === "index.html" ? new Response(index) : fetch(path, options));
  worker.state.fetch = online;
  return { ...candidate, previous, shared, current, online, index };
}

test("a fresh install saves no lists, including when a newer installation has already started", async () => {
  const { worker } = await upgrade();
  const staging = await worker.caches.open("pajaritos-v999.0.0");
  await staging.put("models/birds_ar.json", new Response("newer"));
  await worker.saveVersion();
  assert.deepEqual(
    worker.state.requests.map((row) => row.request),
    ["index.html"],
  );
});

test("updating a list never drops its older offline weights on an interrupted installation", async () => {
  const { worker, files, previous, shared, current, online, read, index } = await upgrade();
  const original = "models/birds_ar_v1.onnx";
  await shared.put(original, new Response("old weights"));
  await previous.put("models/birds_ar.json", new Response("old description"));
  const model = worker.ARGENTINA.find(([path]) => path.endsWith(".onnx"))[0];
  worker.state.fetch = async (path, options) => (path === model ? new Response("truncated") : online(path, options));
  await assert.rejects(worker.saveVersion(), /not the bytes/);
  assert.equal(await current.match("./"), undefined);
  assert.equal(await shared.match(model), undefined);
  assert.equal(await (await previous.match("./")).text(), "previous release");
  assert.equal(await (await previous.match("models/birds_ar.json")).text(), "old description");
  assert.equal(await (await shared.match(original)).text(), "old weights");
  worker.state.fetch = online;
  await worker.saveVersion();
  assert.equal(await (await current.match("./")).text(), index);
  assert.ok(await shared.match(original));
  await worker.activate();
  assert.equal(await shared.match(original), undefined);
  worker.state.fetch = null;
  for (const [path] of worker.ARGENTINA) assert.equal(await (await read(path)).text(), files.get(path));
  assert.ok(!worker.state.requests.some((row) => row.request.includes("bird-species-")));
});

test("an interrupted US update keeps the old list usable until the complete replacement activates", async () => {
  const base = "bird-species-us";
  const prefix = "models/" + base;
  const oldWeights = prefix + "-v4.onnx";
  for (const failed of [".versions.json", ".json", ".onnx"]) {
    const { worker, files, previous, shared, current, online, read, index } = await upgrade();
    const list = worker.REGIONAL.map(([path]) => path).filter((path) => path.startsWith(prefix));
    const weights = list.find((path) => path.endsWith(".onnx"));
    const blocked = failed === ".onnx" ? weights : prefix + failed;
    assert.ok(weights && list.includes(blocked));
    assert.notEqual(weights, oldWeights);
    await shared.put(".selected-species-list", new Response(base));
    await shared.put(oldWeights, new Response("original weights"));
    await previous.put(prefix + ".json", new Response("original labels"));
    await previous.put(prefix + ".versions.json", new Response("original registry"));
    const notice = prefix + ".LICENSE.txt";
    await previous.put(notice, new Response(files.get(notice)));

    worker.state.fetch = async (path, options) => path === blocked ? new Response("incomplete") : online(path, options);
    await assert.rejects(worker.saveVersion(), /not the bytes/);
    assert.equal(await current.match("./"), undefined);
    assert.equal(await (blocked === weights ? shared : current).match(blocked), undefined);
    assert.equal(await (await previous.match("./")).text(), "previous release");
    assert.equal(await (await previous.match(prefix + ".json")).text(), "original labels");
    assert.equal(await (await previous.match(prefix + ".versions.json")).text(), "original registry");
    assert.equal(await (await shared.match(oldWeights)).text(), "original weights");

    worker.state.fetch = online;
    await worker.saveVersion();
    assert.equal(await (await current.match("./")).text(), index);
    assert.ok(await shared.match(oldWeights));
    assert.ok(await shared.match(weights));
    await worker.activate();
    assert.equal(await shared.match(oldWeights), undefined);
    worker.state.fetch = null;
    for (const path of list) assert.equal(await (await read(path)).text(), files.get(path));
    const downloads = worker.state.requests.map(({ request }) => request).filter((path) => path !== "index.html");
    assert.deepEqual(new Set(downloads), new Set(list.filter((path) => path !== notice)));
  }
});

test("an update reuses an unchanged Japanese package without downloading another list", async () => {
  const { worker, files, previous, shared, read } = await upgrade();
  const base = "bird-species-jp";
  const list = worker.REGIONAL.map(([path]) => path).filter((path) => path.startsWith("models/" + base));
  assert.equal(list.length, 4);
  await shared.put(".selected-species-list", new Response(base));
  for (const path of list) {
    const cache = path.endsWith(".onnx") ? shared : previous;
    await cache.put(path, new Response(files.get(path)));
  }
  await worker.saveVersion();
  await worker.activate();
  worker.state.fetch = null;
  for (const path of list) assert.equal(await (await read(path)).text(), files.get(path));
  assert.deepEqual(worker.state.requests.map(({ request }) => request), ["index.html"]);
});

test("upgrading without a choice record preserves the lists of a legacy phone", async () => {
  const { worker, previous, shared, current, files, read } = await upgrade();
  const dormant = await worker.caches.open("pajaritos-v110");
  const expected = [];
  for (const [path] of worker.REGIONAL) {
    if (path.includes("-us")) continue;
    const cache = path.endsWith(".onnx") ? shared : path.includes("-jp") ? dormant : previous;
    await cache.put(path, new Response(files.get(path)));
    expected.push(path);
  }
  await previous.put("models/aves.json", new Response(files.get("models/aves.json")));
  const previousScripts = ["lib/tf-tflite.min.js", "lib/tf-tflite-single.min.js",
    "lib/tflite_web_api_cc.js", "lib/tflite_web_api_cc_simd.js"];
  const globalFiles = worker.WORLD.map(([path]) => path).filter((path) => !previousScripts.includes(path));
  await worker.saveVersion();
  const paths = worker.state.requests.map((row) => row.request);
  assert.ok(
    !paths.some(
      (path) => path.includes("bird-species-") || path.includes("birds_ar") || previousScripts.includes(path),
    ),
  );
  assert.ok(await current.match("models/bird-species-jp.json"));
  assert.ok(await current.match("models/bird-species-uk.json"));
  await worker.activate();
  assert.ok(!(await worker.caches.keys()).includes("pajaritos-v110"));
  worker.state.fetch = null;
  worker.state.requests.length = 0;
  for (const path of [...expected, ...globalFiles]) assert.equal(await (await read(path)).text(), files.get(path));
  assert.equal(worker.state.requests.length, 0);
});

test("a late licence alone leaves the list usable and the next online pass retrieves it", async () => {
  const { worker, files, select, fetch, read } = fixture();
  await worker.complete();
  const license = "models/bird-species-us.LICENSE.txt";
  worker.state.fetch = (path, options) => (path === license ? new Response("", { status: 503 }) : fetch(path, options));
  assert.equal(await select("bird-species-us"), true);
  for (const [path] of worker.REGIONAL)
    if (path.includes("-us") && path !== license) assert.equal(await (await read(path)).text(), files.get(path));
  worker.state.fetch = fetch;
  worker.state.requests.length = 0;
  assert.equal(await select("bird-species-us"), true);
  assert.deepEqual(
    worker.state.requests.map((row) => row.request),
    [license],
  );
});

test("only a complete current world list reports success without borrowing regional files", async () => {
  const { worker, select, fetch } = fixture();
  await worker.complete();
  worker.state.fetch = (path, options) =>
    path === "models/aves.tflite" ? new Response("", { status: 404 }) : fetch(path, options);
  assert.equal(await select("world"), false);
  worker.state.fetch = fetch;
  assert.equal(await select("world"), true);
  assert.ok(worker.state.requests.every((row) => worker.WORLD.some(([path]) => path === row.request)));
  assert.ok(!worker.state.requests.some((row) => row.request === "lib/tf-tflite.min.js"));
});

test("the latest request wins over stale national, regional and world descriptions on later updates", async () => {
  for (const active of ["bird-species-jp", "bird-species-uk", "bird-species-us", "world", "birds_ar"]) {
    const { worker, previous, current, shared, online, select } = await upgrade();
    const description = (base) => (base === "world" ? "models/aves.json" : "models/" + base + ".json");
    for (const base of ["birds_ar", "bird-species-uk", "bird-species-jp", "bird-species-us", "world"])
      await previous.put(description(base), new Response("a previous description"));
    const earlier = active === "bird-species-us" ? "birds_ar" : "bird-species-us";
    assert.equal(await select(earlier), true);
    assert.equal(await select(active), true);
    assert.equal(await select("unlisted"), undefined);
    assert.equal(await select(earlier, SCOPE + "multivista/"), undefined);
    const group = active === "world" ? worker.WORLD : [...worker.ARGENTINA, ...worker.REGIONAL];
    const weight = group.find(([path]) =>
      active === "world" ? path.endsWith(".tflite") : path.startsWith("models/" + active) && path.endsWith(".onnx"),
    )[0];
    const missing = description(active);
    await shared.delete(weight);
    await current.delete(missing);
    worker.state.requests.length = 0;
    worker.state.fetch = async (path, options) => {
      assert.ok(["index.html", weight, missing].includes(path), path);
      return online(path, options);
    };
    await worker.saveVersion();
    assert.deepEqual(
      worker.state.requests.map(({ request }) => request).sort(),
      ["index.html", weight, missing].sort(),
    );
    await worker.activate();
    assert.ok(await current.match("./"));
    // Keep the choice when the worker restarts without another page visit.
    await shared.delete(weight);
    worker.state.requests.length = 0;
    await worker.saveVersion();
    assert.deepEqual(
      worker.state.requests.map(({ request }) => request),
      [weight],
    );
  }
});

test("a slower first transfer cannot change the most recent requested list", async () => {
  const { worker, previous, shared, online, select } = await upgrade();
  let finishFirst;
  const stalled = new Promise((resolve) => {
    finishFirst = resolve;
  });
  await previous.put("models/birds_ar.json", new Response("earlier national list"));
  worker.state.fetch = async (path, options) => {
    if (path.startsWith("models/birds_ar")) await stalled;
    return online(path, options);
  };
  const first = select("birds_ar");
  assert.equal(await select("bird-species-jp"), true);
  finishFirst();
  assert.equal(await first, true);
  const japan = worker.REGIONAL.find(([path]) => path.includes("-jp-") && path.endsWith(".onnx"))[0];
  await shared.delete(japan);
  await shared.delete(worker.ARGENTINA.find(([path]) => path.endsWith(".onnx"))[0]);
  worker.state.requests.length = 0;
  await worker.saveVersion();
  assert.deepEqual(worker.state.requests.map(({ request }) => request).sort(), ["index.html", japan].sort());
});

test("disabling names prevents all list updates, including on a phone with a legacy Argentine description", async () => {
  for (const active of [null, "world", "bird-species-jp"]) {
    const { worker, previous, shared, select } = await upgrade();
    await previous.put("models/birds_ar.json", new Response("old national list"));
    await previous.put("models/aves.json", new Response("old world list"));
    if (active) await select(active);
    worker.state.requests.length = 0;
    await select("none", SCOPE + "multivista/");
    const record = () => shared.match(".selected-species-list").then((response) => response?.text());
    assert.equal(await record(), active || undefined);
    await select("none");
    assert.equal(await record(), "none");
    await worker.saveVersion();
    await worker.activate();
    await worker.saveVersion();
    assert.deepEqual(
      worker.state.requests.map(({ request }) => request),
      ["index.html"],
    );
    assert.equal(await record(), "none");
    assert.equal(await select("bird-species-uk"), true);
    assert.equal(await record(), "bird-species-uk");
  }
});
