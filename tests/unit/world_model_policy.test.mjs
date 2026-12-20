// Run the shipped WASM bindings with string compilation disabled. A loader probe alone never calls Embind.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const bytes = (path) => readFileSync(new URL("../../app/" + path, import.meta.url));
const model = bytes("models/aves.tflite");
const labels = JSON.parse(bytes("models/aves.json"));

for (const suffix of ["", "_simd"]) {
  const stem = "tflite_web_api_cc" + suffix;
  const base = "lib/tflite-v2/" + stem;
  test(base + " runs the world model without compiling JavaScript from strings", async () => {
    const context = vm.createContext(
      {
        TextDecoder,
        TextEncoder,
        setTimeout,
        clearTimeout,
        performance,
        document: { currentScript: { src: "https://example.test/app/" + base + ".js" } },
      },
      { codeGeneration: { strings: false, wasm: true } },
    );
    context.self = context.window = context;
    vm.runInContext(bytes(base + ".js").toString(), context, { filename: base + ".js" });
    const api = await context.tflite_web_api_ModuleFactory({ wasmBinary: bytes("lib/" + stem + ".wasm") });
    const address = api._malloc(model.length);
    api.HEAPU8.set(model, address);
    const result = api.TFLiteWebModelRunner.CreateFromBufferAndOptions(address, model.length, {
      numThreads: 1,
      enableProfiling: false,
      maxProfilingBufferEntries: 1024,
    });
    assert.ok(result.ok());
    const runner = result.value();
    const inputs = runner.GetInputs();
    const outputs = runner.GetOutputs();
    const input = inputs.get(0);
    const output = outputs.get(0);
    try {
      // A constant frame exercises tensor access and the real invocation. The browser test names a bird.
      input.data().fill(127);
      assert.equal(runner.Infer(), true);
      assert.equal(output.data().length, labels.length);
      assert.ok(output.data().some((value) => value > 0));
    } finally {
      for (const handle of [input, output, inputs, outputs, runner, result]) handle.delete();
      api._free(address);
    }
  });
}
