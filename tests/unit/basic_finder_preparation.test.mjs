// A paired iPhone prepares the basic finder on the page: after its files, in its own model turn, with the GPU
// programs compiled in steps so the page keeps answering taps.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../../app/js/finder/built-in-finder.js", import.meta.url), "utf8")
  .replace(/^import [^;]+;/gm, "")
  .replace(/^export /gm, "");

function fixture({ watching = false, loadFails = false } = {}) {
  const events = [];
  const progress = () => {};
  const model = {
    async detect(picture) {
      events.push(`look ${picture.width}x${picture.height}`);
      return [];
    },
  };
  const context = vm.createContext({
    IS_IOS: true,
    IS_MULTIVISTA: true,
    BUILT_IN_ON_PAGE: false,
    DISPATCH_DELAY_MS: 0,
    WebGL2RenderingContext: class {},
    yieldToPage: async () => {},
    sleep: async () => {},
    watching,
    window: {},
    tf: { io: { http: () => "model files" } },
    document: { baseURI: "https://app.test/", createElement: () => ({ getContext: () => ({ drawImage() {} }) }) },
    lookCanvas: { width: 64, height: 64 },
    resizeLookCanvasHeight: () => 64,
    resizeLookCanvasWidth() {},
    withTimeout: (operation) => operation,
    configureFinderDetect: (target, detect) => (target.detect = detect),
    noteFinderId: (target) => (target.id = "basic"),
    noteFinderName() {},
    async takeModelTurn() {
      events.push("turn");
      return () => events.push("turn released");
    },
    async loadTf() {
      events.push("script");
    },
    async loadScript() {},
    async prepareTf() {
      events.push("backend");
    },
    cocoSsd: {
      async load() {
        events.push("load");
        if (loadFails) throw new Error("no WebGL");
        return model;
      },
    },
    async compileInSteps(tf, runs, options) {
      events.push("steps begin");
      assert.equal(options.onProgress, progress);
      assert.equal(options.expectedCount, 265);
      const loaded = await runs();
      events.push("steps end");
      return loaded;
    },
  });
  vm.runInContext(source, context);
  context.initBuiltInWorkerState();
  context.downloadBuiltInModel = async () => {
    events.push("download");
    return {};
  };
  return { events, load: () => context.loadBuiltInFinder(null, null, progress) };
}

test("the page path compiles in steps, in its turn, after the files have come", async () => {
  const { events, load } = fixture();
  const finder = await load();
  assert.equal(finder.id, "basic");
  assert.deepEqual(events, [
    "download",
    "turn",
    "script",
    "backend",
    "steps begin",
    "load",
    "look 480x480",
    "steps end",
    "look 480x480",
    "turn released",
  ]);
});

test("a finder prepared again while watching loads the way it did before", async () => {
  const { events, load } = fixture({ watching: true });
  await load();
  assert.deepEqual(events, ["download", "turn", "script", "backend", "load", "look 480x480", "turn released"]);
});

test("a page load that fails gives the model turn back", async () => {
  const { events, load } = fixture({ loadFails: true });
  await assert.rejects(load(), /no WebGL/);
  assert.equal(events.at(-1), "turn released");
});
