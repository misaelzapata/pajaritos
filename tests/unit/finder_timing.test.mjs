// Page and worker clocks start at different times. Queued work includes a blocked message loop.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const source = name => readFileSync(new URL('../../app/' + name, import.meta.url), 'utf8');

test('each simultaneous finder call gets its own inference and queue time without changing detections', async () => {
  let now = 100;
  const logs = [], session = {
    inputNames: ['pixels', 'size'],
    async run() {
      now += 37;
      return {labels: {data: [14]}, scores: {data: [.95]}, boxes: {data: [0, 0, 1, 1]}};
    },
  };
  class Worker {
    constructor() {
      const self = {location: {href: 'https://example.test/app/finder-worker.js'},
        postMessage: data => this.onmessage({data})};
      vm.runInNewContext(source('finder-worker.js'), {
        self, URL, importScripts() {}, performance: {timeOrigin: 80, now: () => now - 80},
        ort: {env: {wasm: {}}, InferenceSession: {create: async () => session}, Tensor: class {}},
      });
      this.postMessage = data => self.onmessage({data});
    }
  }
  let samples = 0;
  const page = vm.createContext({
    Worker, setTimeout, clearTimeout, takeModelTurn: async () => () => {}, debugEnabled: true, IS_MOBILE: false, IS_MULTIVISTA: true, log: line => logs.push(line), noteLookMs() {},
    cameraLoadForLook: () => ++samples === 1 ? 'standby 2, visit 0, live 1' : 'standby 0, visit 1, live 0',
    lookCanvas: {width: 1, height: 1}, monitorPage() {},
    performance: {timeOrigin: 50, now: () => now - 50},
    document: {createElement: () => ({getContext: () => ({
      drawImage() {}, getImageData() { now += 3; return {data: new Uint8ClampedArray(4)}; },
    })})},
  });
  vm.runInContext(source('js/finder/onnx-finder.js').replace(/^import .*$/gm, '').replace('export ', ''), page);
  const finder = await page.createOnnxFinder({id: 'test', inputSize: 1}, new ArrayBuffer(1));
  const look = () => finder.detect({width: 1, height: 1});
  const both = await Promise.all([finder.detect(page.lookCanvas), look()]);
  assert.equal(samples, 2);
  assert.deepEqual(logs, [
    'finder test look: inference 37 ms, queue 3 ms, threads 1, input watch, prep 3 ms, standby 2, visit 0, live 1',
    'finder test look: inference 37 ms, queue 37 ms, threads 1, input other, prep 3 ms, standby 0, visit 1, live 0',
  ]);
  assert.ok(both.every(boxes => boxes.length === 1 && boxes[0].class === 'bird' && boxes[0].score === .95));
  page.debugEnabled = false;
  page.monitorPage = () => assert.fail('debug off installed a monitor');
  const quiet = await page.createOnnxFinder({id: 'test', inputSize: 1}, new ArrayBuffer(1));
  assert.equal((await quiet.detect(page.lookCanvas)).length, 1);
  assert.equal(samples, 2);
  assert.equal(logs.length, 2);
  page.debugEnabled = true;
  page.IS_MULTIVISTA = false;
  await look();
  assert.equal(samples, 2);
  assert.equal(logs.length, 2);
});

test('full photos scale before reading pixels and watch canvases need no extra draw', async () => {
  const reads = [], draws = [], messages = [];
  class Worker {
    postMessage(message) {
      messages.push(message);
      this.onmessage({data: {id: message.id, ok: true, boxes: []}});
    }
  }
  const context = name => ({
    drawImage(image, ...size) { draws.push([name, ...size]); },
    getImageData(...size) {
      reads.push([name, ...size]);
      return {data: new Uint8ClampedArray(size[2] * size[3] * 4)};
    },
  });
  const page = vm.createContext({
    Worker, setTimeout, clearTimeout, takeModelTurn: async () => () => {}, debugEnabled: true, IS_MOBILE: false, IS_MULTIVISTA: false, noteLookMs() {}, performance,
    document: {createElement: () => ({getContext: () => context('fallback')})},
  });
  vm.runInContext(source('js/finder/onnx-finder.js').replace(/^import .*$/gm, '').replace('export ', ''), page);
  for (const size of [480, 640]) {
    const finder = await page.createOnnxFinder({id: 'test', inputSize: size}, new ArrayBuffer(1));
    await finder.detect({width: 1080, height: 1080, getContext: () => assert.fail('read full frame')});
    await finder.detect({width: size, height: size, getContext: () => context('watch')});
    await finder.detect({videoWidth: 1920, videoHeight: 1080});
    const crop = vm.runInContext('new Uint8ClampedArray(' + size * size * 4 + ')', page);
    await finder.detect({width: size, height: size, data: crop});
    assert.equal(messages.at(-1).px, crop.buffer);
    assert.deepEqual(draws.splice(0), Array(2).fill(['fallback', 0, 0, size, size]));
    assert.deepEqual(reads.splice(0), ['fallback', 'watch', 'fallback'].map(name => [name, 0, 0, size, size]));
    const calls = messages.splice(0).slice(1);
    assert.ok(calls.every(call => call.px.byteLength === size * size * 4));
    assert.deepEqual(calls.map(call => [call.width, call.height]), [[1080, 1080], [size, size], [1920, 1080], [size, size]]);
  }
});
