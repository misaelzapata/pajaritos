// Run the first species download through the page and worker with a same-origin-only runtime.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const read = file => readFileSync(new URL('../../app/' + file, import.meta.url), 'utf8');

test('the first worker gets only model bytes and uses the cacheable runtime path', async () => {
  const bytes = new Uint8Array([42]), downloads = [], progress = () => {};
  const location = {href: 'https://example.test/app/?diag'};
  const env = {wasm: {}};
  class Worker {
    constructor(file) {
      const self = {location: new URL(file, location.href), postMessage: data => this.onmessage({data})};
      const session = {inputNames: ['image'], outputNames: ['species'], run: async () => ({species: {data: [1]}})};
      vm.runInNewContext(read(file), {
        self, URL, performance, importScripts() {},
        ort: {env, Tensor: class {}, InferenceSession: {create(model) {
          assert.equal(model, bytes);
          assert.equal(env.wasm.wasmPaths, 'https://example.test/app/lib/ort/');
          return session;
        }}},
      });
      this.postMessage = (data, transfers) => {
        assert.equal('wasmBytes' in data, false);
        assert.deepEqual(Array.from(transfers), [bytes.buffer]);
        self.onmessage({data});
      };
    }
    terminate() {}
  }
  const page = vm.createContext({
    location, Worker, URL, setTimeout, clearTimeout, inModelTurn: (prepare) => prepare(),
    document: {baseURI: location.href, addEventListener() {}, removeEventListener() {}},
    log() {}, localizedError: key => new Error(key), declaredClearConfidence() {}, createWorkerRetry: () => ({stop() {}}),
    readWeights(entry, callback) { downloads.push("models/" + entry.file); assert.equal(callback, progress); return bytes; },
  });
  vm.runInContext(read('js/species/species-model.js').replace(/^import .*$/gm, '').replaceAll('export ', ''), page);
  const model = await page.loadRegionalModel({id: 'bird-species-us'}, progress, {file: 'bird.onnx', input: {size: 1}, output: {}, labels: ['bird']}, null, {file: 'bird.onnx'});
  assert.equal(model.inWorker, true);
  assert.deepEqual(downloads, ['models/bird.onnx']);
  model.release();
});
