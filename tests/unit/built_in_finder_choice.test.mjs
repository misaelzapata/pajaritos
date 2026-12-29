// Let the chosen download supersede a speculative iOS worker up to the ownership transfer.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../../app/js/finder/built-in-finder.js", import.meta.url), "utf8")
  .replace(/^import [^;]+;/gm, "")
  .replace(/^export /gm, "");

async function trial(readyAt, failure) {
  const history = [],
    live = new Set(),
    bytes = new Uint8Array(11);
  let stage = "files";
  const doc = { createElement: () => ({ getContext: () => ({}) }) };
  const context = vm.createContext({
    IS_IOS: true,
    IS_MULTIVISTA: false,
    BUILT_IN_ON_PAGE: false,
    takeModelTurn: async () => () => {},
    OffscreenCanvas: class {},
    WebGL2RenderingContext: class {},
    document: doc,
    createImageBitmap: async () => ({}),
    lookCanvas: { width: 480, height: 480 },
    Worker: class {
      postMessage(msg, transfer) {
        const { type, id } = msg;
        history.push(type);
        if (type === "load") {
          assert.equal(transfer.length, 1);
          assert.equal(transfer[0], bytes.buffer);
          structuredClone(msg, { transfer });
        }
        queueMicrotask(() => {
          stage = type;
          if (failure === "silent-" + type) {
            assert.equal(live.size, 1);
            const [expire] = live;
            expire();
            return;
          }
          this.onmessage({ data: { id, ok: type !== failure, error: "test", ps: [], ms: 5 } });
        });
      }
      terminate() {
        history.push("terminate");
      }
    },
    setTimeout(fn, ms) {
      assert.equal(ms, 3000);
      live.add(fn);
      return fn;
    },
    clearTimeout(fn) {
      live.delete(fn);
    },
    log: () => history.push("fallback"),
    DISPATCH_DELAY_MS: 0,
    localizedError: (k) => new Error(k),
    noteDuration() {},
    withTimeout: (p) => p,
    resizeLookCanvasHeight() {},
    resizeLookCanvasWidth() {},
  });
  vm.runInContext(source, context);
  context.initBuiltInWorkerState();
  context.downloadBuiltInModel = async () => {
    history.push("read");
    return { data: bytes.byteLength ? bytes : new Uint8Array(11) };
  };
  context.createBuiltInFinderOnPage = async ({ data }) => {
    assert.equal(data.byteLength, 11);
    history.push("page");
    return { inWorker: false };
  };
  const selected = readyAt ? () => readyAt === stage : undefined;
  const result = await context.loadBuiltInFinder(null, selected);
  assert.equal(live.size, 0);
  const enabled = vm.runInContext("builtInWorker.enabled", context);
  return { result, enabled, history, remaining: bytes.byteLength };
}
test("the chosen download finishes during the basic download, before creating a worker", async () => {
  const trialResult = await trial("files");
  assert.deepEqual(trialResult, { result: null, enabled: true, history: ["read"], remaining: 11 });
});
test("the chosen model arriving during prepare releases the worker before transfer without marking a failure", async () => {
  const trialResult = await trial("prepare");
  assert.deepEqual(trialResult, {
    result: null,
    enabled: true,
    history: ["read", "prepare", "terminate"],
    remaining: 11,
  });
});
for (const step of [undefined, "load", "detect", "still-downloading"]) {
  test("keep working once the worker takes the bytes: " + String(step), async () => {
    const { result, history, remaining, enabled } = await trial(step);
    assert.equal(result.inWorker, true);
    assert.equal(result.ready, true);
    assert(enabled);
    assert.equal(remaining, 0);
    assert.deepEqual(history, ["read", "prepare", "load", "detect"]);
    result.release();
    assert.equal(history.at(-1), "terminate");
  });
}
test("preparation failure before the choice finishes reuses weights on the page", async () => {
  const { history, remaining, enabled, result } = await trial("still-downloading", "prepare");
  assert.deepEqual(history, ["read", "prepare", "terminate", "fallback", "page"]);
  assert.equal(result.inWorker, false);
  assert.equal(remaining, 11);
  assert(!enabled);
});
test("a failed worker need not trigger page warmup when the choice has arrived", async () => {
  const { history, remaining, result, enabled } = await trial("prepare", "prepare");
  assert.deepEqual(history, ["read", "prepare", "terminate", "fallback"]);
  assert.equal(result, null);
  assert.equal(remaining, 11);
  assert(!enabled);
});
test("a failed load after transfer must not read the model again if the choice is ready", async () => {
  const { history, remaining, result, enabled } = await trial("load", "load");
  assert.deepEqual(history, ["read", "prepare", "load", "terminate", "fallback"]);
  assert.equal(result, null);
  assert.equal(remaining, 0);
  assert(!enabled);
});
test("a failed load after transfer falls back with fresh bytes if the choice is missing", async () => {
  const { history, remaining, result, enabled } = await trial("still-downloading", "load");
  assert.deepEqual(history, ["read", "prepare", "load", "terminate", "fallback", "read", "page"]);
  assert.equal(result.inWorker, false);
  assert.equal(remaining, 0);
  assert(!enabled);
});

for (const phase of ["prepare", "load", "detect"]) {
  test("silent iOS worker at " + phase + " releases resources and falls back once", async () => {
    const { history, remaining, enabled, result } = await trial("still-downloading", "silent-" + phase);
    assert(!enabled);
    assert.equal(result.inWorker, false);
    assert.equal(remaining, phase === "prepare" ? 11 : 0);
    for (const key of ["terminate", "fallback", "page"]) assert.equal(history.filter((k) => k === key).length, 1);
    assert.equal(history.filter((k) => k === "read").length, phase === "prepare" ? 1 : 2);
  });
}
