// Exercise the public iOS capability gate and preserve the page path on failure.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const read = (file) => readFileSync(new URL("../../app/js/" + file + ".js", import.meta.url), "utf8");
const source = read("finder/built-in-finder")
  .replace(/^import [^;]+;/gm, "")
  .replace(/^export /gm, "");
const loop = read("watch/watch-loop");
const multiplier = loop.match(/lookIntervalMultiplier = (.+?);/)[1];

function fixture(opts = {}) {
  const attempts = [];
  const context = vm.createContext({
    navigator: { vendor: "Apple Computer, Inc." },
    IS_IOS: true,
    IS_MULTIVISTA: false,
    BUILT_IN_ON_PAGE: false,
    takeModelTurn: async () => () => {},
    Worker: class {},
    OffscreenCanvas: class {},
    createImageBitmap() {},
    WebGL2RenderingContext: class {},
    log() {},
    async readModel() {
      attempts.push("download");
      return { weights: new Uint8Array([7, 8, 9]) };
    },
    async loadWorker(files) {
      attempts.push("worker");
      if (opts.lost) structuredClone(files.weights, { transfer: [files.weights.buffer] });
      if (opts.unsupported || opts.lost) throw Error("no compatible context");
      return { inWorker: true };
    },
    async loadPage(files) {
      attempts.push("page");
      assert.deepEqual([...files.weights], [7, 8, 9]);
      return { inWorker: false };
    },
    ...opts.env,
  });
  vm.runInContext(
    source +
      `
    downloadBuiltInModel = readModel;
    createBuiltInFinderInWorker = loadWorker;
    createBuiltInFinderOnPage = loadPage;
    initBuiltInWorkerState();
  `,
    context,
  );
  return {
    attempts,
    load: () => context.loadBuiltInFinder(),
    enabled: () => vm.runInContext("builtInWorker.enabled", context),
  };
}

test("public iOS can start basic in its existing worker", async () => {
  const app = fixture();
  assert.equal(app.enabled(), true);
  assert.equal((await app.load()).inWorker, true);
  assert.deepEqual(app.attempts, ["download", "worker"]);
});

for (const [name, env] of Object.entries({
  paired: { IS_MULTIVISTA: true },
  "page override": { BUILT_IN_ON_PAGE: true },
  "Apple desktop": { IS_IOS: false },
  "missing worker": { Worker: undefined },
  "missing offscreen": { OffscreenCanvas: undefined },
  "missing WebGL2": { WebGL2RenderingContext: undefined },
  "missing bitmap": { createImageBitmap: undefined },
}))
  test(name + " retains page inference", async () => {
    const app = fixture({ env });
    assert.equal(app.enabled(), false);
    assert.equal((await app.load()).inWorker, false);
    assert.deepEqual(app.attempts, ["download", "page"]);
  });

test("Android keeps the existing worker test", async () => {
  const app = fixture({ env: { IS_IOS: false, navigator: { vendor: "Google Inc." } } });
  assert.equal((await app.load()).inWorker, true);
});

for (const lost of [false, true])
  test("unusable worker falls back once and preserves model bytes, transferred " + lost, async () => {
    const app = fixture({ unsupported: true, lost });
    assert.equal((await app.load()).inWorker, false);
    assert.equal(app.enabled(), false);
    assert.deepEqual(app.attempts, lost ? ["download", "worker", "download", "page"] : ["download", "worker", "page"]);
    app.attempts.length = 0;
    assert.equal((await app.load()).inWorker, false);
    assert.deepEqual(app.attempts, ["download", "page"]);
  });

test("moving basic off the page preserves the iOS recording interval multiplier", () => {
  for (const IS_IOS of [false, true]) {
    const interval = (finder) => vm.runInNewContext(multiplier, { finder, IS_IOS });
    assert.equal(interval({ inWorker: false }), 6);
    assert.equal(interval({ inWorker: true }), IS_IOS ? 6 : 2);
    assert.equal(interval({ inputSize: 480 }), 2);
    assert.equal(interval(null), 6);
  }
});
