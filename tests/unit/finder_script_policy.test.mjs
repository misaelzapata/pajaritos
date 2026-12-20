// Run the actual bundled TensorFlow bootstrap without allowing string compilation on the page or in the worker.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const read = (path) => readFileSync(new URL("../../app/" + path, import.meta.url), "utf8");
const tf = new vm.Script(read("lib/tf.min.js"), { filename: "tf.min.js" });

function environment() {
  const scope = vm.createContext(
    { TextEncoder, TextDecoder, setTimeout, clearTimeout, performance, URL, fetch },
    { codeGeneration: { strings: false } },
  );
  vm.runInContext("globalThis.self = globalThis", scope);
  return scope;
}

test("the page can start TensorFlow under the site's script policy", async () => {
  const scope = environment();
  scope.window = scope;
  let loads = 0;
  scope.loadScript = (path) => {
    assert.equal(path, "lib/tf.min.js");
    loads++;
    tf.runInContext(scope);
  };
  const backend = read("js/core/tf-backend.js").replace(/^import [^;]+;/gm, "").replace(/^export /gm, "");
  vm.runInContext(backend, scope);
  await scope.loadTf();
  await scope.loadTf();
  assert.equal(loads, 1);
  assert.equal(typeof scope.tf.setBackend, "function");
});

test("the basic finder worker starts its local libraries under the same script policy", () => {
  const scope = environment();
  scope.importScripts = (...paths) => {
    for (const path of paths) {
      if (path === "lib/tf.min.js") tf.runInContext(scope);
      else vm.runInContext(read(path), scope, { filename: path });
    }
  };
  vm.runInContext(read("coco-ssd-worker.js"), scope);
  assert.equal(typeof scope.tf.setBackend, "function");
  assert.equal(typeof scope.cocoSsd.load, "function");
});
