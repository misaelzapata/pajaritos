// Run both sides of the finder protocol with real ArrayBuffer transfer semantics.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { serviceWorker, digest } from './service_worker_fixture.mjs';

const source = file => readFileSync(new URL('../../app/' + file, import.meta.url), 'utf8');
const client = source('js/finder/onnx-finder.js').replace(/^import .*$/gm, '').replace('export ', '');
const workerSource = source('finder-worker.js');

function harness({ isolated = true, shared = true, workerIsolated = isolated, chromium = true,
                   fail = '', legacy = false, log } = {}) {
  const workers = [], scripts = [], models = [], calls = [], timers = new Map(), recoveries = [], monitored = new Set();
  let serial = 0;
  class Worker {
    constructor() {
      workers.push(this);
      const self = {
        crossOriginIsolated: workerIsolated,
        location: { href: 'https://example.test/app/finder-worker.js' },
        postMessage: data => {
          if (legacy) delete data.threads;
          this.onmessage({ data });
        },
      };
      const wasm = {};
      let warm = true;
      const session = {
        inputNames: ['images', 'size'],
        async run({ images }) {
          const pixel = images.data[0];
          const dual = wasm.numThreads === 2;
          if (!warm) calls.push([wasm.numThreads, pixel]);
          if (dual && fail === 'warmup' && warm) throw Error('warmup');
          if (!warm && dual && fail === 'hang') return new Promise(() => {});
          if (!warm && (fail === 'both' || dual && ['run', 'reload'].includes(fail))) throw Error('inference failed');
          const bad = !warm && dual && fail === 'invalid';
          warm = false;
          return {
            labels: {data: BigInt64Array.of(0n, 14n, 16n)},
            scores: {data: bad ? [0, 0, 0] : [.96, .91, .73]},
            boxes: {data: [0,0,1,1, 0,0,1,1, 0,0,1,1]},
          };
        },
      };
      const ort = {
        env: {wasm},
        Tensor: class { constructor(type, data) { this.data = data; } },
        InferenceSession: { async create(bytes) {
          models.push([wasm.numThreads, ...bytes]);
          if (wasm.numThreads === 2) {
            const file = fail === 'downgrade' ? 'ort-wasm-simd.wasm' : 'ort-wasm-simd-threaded.wasm';
            void wasm.wasmPaths[file];
          }
          if (wasm.numThreads === 2 && fail === 'load') throw Error('load');
          if (wasm.numThreads === 1 && fail === 'reload') throw Error('replacement failed');
          if (wasm.numThreads === 2 && fail === 'loadHang') return new Promise(() => {});
          return session;
        }},
      };
      vm.runInNewContext(workerSource, {
        self, ort, URL, performance, importScripts(url) {
          scripts.push(url);
          if (fail === 'glue' && url.endsWith('ort.wasm.min.js')) throw Error('glue');
        },
      });
      this.postMessage = (message, transfer) => {
        const data = structuredClone(message, {transfer});
        if (fail === 'crash' && data.type === 'detect' && wasm.numThreads === 2)
          return this.onerror({message: 'crashed'});
        self.onmessage({data});
      };
    }
    terminate() { this.stopped = true; }
  }
  const page = vm.createContext({
    Worker, performance, takeModelTurn: async () => () => {}, debugEnabled: true, IS_MOBILE: false, IS_MULTIVISTA: Boolean(log), log, noteLookMs() {}, localizedError: key => new Error(key),
    cameraLoadForLook: () => 'standby 2, visit 0, live 0', lookCanvas: {},
    monitorPage(worker) {
      monitored.add(worker);
      return () => monitored.delete(worker);
    },
    recoverStalledFinder: (finder, reason) => recoveries.push([finder, reason]),
    crossOriginIsolated: isolated, SharedArrayBuffer: shared ? SharedArrayBuffer : undefined,
    navigator: chromium ? {userAgentData: {brands: []}} : {},
    setTimeout(fn, delay) { timers.set(++serial, {fn, delay}); return serial; },
    clearTimeout(id) { timers.delete(id); },
    document: {createElement: () => ({getContext: () => ({})})},
  });
  vm.runInContext(client, page);
  const open = (watching = true, signal = null) =>
    page.createOnnxFinder({id: 'tuned', inputSize: 1}, Uint8Array.of(4, 5, 6).buffer, watching, signal);
  return {open, workers, scripts, models, timers, calls, recoveries, monitored};
}

function frame(intensity) {
  let read = false;
  return {width: 1, height: 1, getContext: () => ({getImageData() {
    assert.equal(read, false, 'never reread a changing camera frame');
    read = true;
    return {data: Uint8ClampedArray.of(intensity, 0, 0, 255)};
  }})};
}

test('only the active Multivista watch worker owns the heartbeat, including after a one-thread retry', async () => {
  const ordinary = harness();
  const finder = await ordinary.open();
  assert.equal(ordinary.monitored.size, 0);
  finder.release();
  const h = harness({ fail: 'run', log() {} });
  const other = await h.open(false);
  assert.equal(h.monitored.size, 0);
  other.release();
  const active = await h.open();
  assert.deepEqual([...h.monitored], [h.workers.at(-1)]);
  await active.detect(frame(255));
  assert.equal(active.threads, 1);
  assert.deepEqual([...h.monitored], [h.workers.at(-1)]);
  active.release();
  assert.equal(h.monitored.size, 0);
});

for (const [options, threads] of [[{}, 2], [{isolated:false}, 1], [{shared:false}, 1], [{workerIsolated:false}, 1], [{chromium:false}, 1]]) {
  test('select the runtime after checking page and worker isolation ' + JSON.stringify(options), async () => {
    const h = harness(options);
    const finder = await h.open();
    assert.equal(finder.threads, threads);
    assert.deepEqual(h.scripts, ['lib/ort/' + (threads === 2 ? 'ort.wasm.min.js' : 'ort.wasm-core.min.js')]);
    assert.deepEqual(h.models, [[threads, 4, 5, 6]]);
    assert.deepEqual(Array.from(await finder.detect(frame(255)), box => box.class), ['person', 'bird', 'dog']);
    finder.release();
    assert.equal(h.timers.size, 0);
  });
}

for (const [scenario, options, attempts, suffix] of [
  ['two threads', {}, [2], ', threads 2'],
  ['single-thread retry', { fail: 'run' }, [2, 1], ', threads 1'],
  ['older worker without a thread count', { isolated: false, legacy: true }, [1], ''],
]) {
  test('log only the successful finder reply for ' + scenario, async () => {
    const logs = [];
    const h = harness({ ...options, log: line => logs.push(line) });
    const finder = await h.open();
    await finder.detect(frame(255));
    finder.release();
    assert.deepEqual(h.calls.map(([threads]) => threads), attempts);
    assert.equal(logs.length, 1);
    assert.match(logs[0], new RegExp('^finder tuned look: inference [0-9]+ ms, queue [0-9]+ ms' + suffix +
      ', input other, prep [0-9]+ ms, standby 2, visit 0, live 0$'));
  });
}

// A load opens its worker once its model turn is given, a few microtasks after the call.
const modelTurn = () => new Promise(resolve => setImmediate(resolve));

for (const fail of ['glue', 'load', 'downgrade', 'warmup', 'run', 'crash', 'invalid', 'loadHang', 'hang']) {
  test('fresh one-thread worker preserves model and detections after ' + fail, async () => {
    const h = harness({fail});
    const opening = h.open();
    await modelTurn();
    if (fail === 'loadHang') [...h.timers.values()][0].fn();
    const finder = await opening;
    const result = finder.detect(frame(255));
    if (fail === 'hang') {
      await new Promise(resolve => setImmediate(resolve));
      [...h.timers.values()][0].fn();
    }
    assert.deepEqual(Array.from(await result, box => box.class), ['person', 'bird', 'dog']);
    assert.equal(finder.threads, 1);
    assert.equal(h.workers.length, 2);
    assert.equal(h.workers[0].stopped, true);
    assert.deepEqual(h.models.at(-1), [1, 4, 5, 6]);
    assert.deepEqual(h.calls.at(-1), [1, 1]);
    await finder.detect(frame(0));
    assert.deepEqual(h.calls.at(-1), [1, 0]);
    finder.release();
    assert.equal(h.timers.size, 0);
  });
}

test('simultaneous retries share one replacement and preserve their own frames', async () => {
  const h = harness({fail:'run'});
  const finder = await h.open();
  await Promise.all([finder.detect(frame(255)), finder.detect(frame(0))]);
  assert.deepEqual(h.calls.filter(([threads]) => threads === 1), [[1,1], [1,0]]);
  assert.equal(h.workers.length, 2);
  finder.release();
});

test('a rejected replacement load stops both workers and recovers the watching finder once', async () => {
  const h = harness({fail:'reload'});
  const finder = await h.open();
  const results = await Promise.allSettled([finder.detect(frame(255)), finder.detect(frame(0))]);
  assert.ok(results.every(result => result.status === 'rejected'));
  assert.ok(h.workers.every(worker => worker.stopped));
  assert.equal(h.workers.length, 2);
  assert.deepEqual(h.recoveries, [[finder, 'worker-stopped']]);
  await assert.rejects(finder.detect(frame(255)), /finderChanged/);
  assert.equal(h.timers.size, 0);
});

test('an aborted load stops its worker at once and starts no one-thread replacement', async () => {
  const h = harness({fail: 'loadHang'});
  const loadAbort = new AbortController();
  const loading = h.open(false, loadAbort.signal);
  await modelTurn();
  assert.equal(h.workers.length, 1);
  assert.equal(h.timers.size, 1, 'the load waits with its time limit');
  loadAbort.abort();
  await assert.rejects(loading, {name: 'AbortError'});
  assert.equal(h.workers.length, 1, 'no replacement worker');
  assert.equal(h.workers[0].stopped, true);
  assert.equal(h.timers.size, 0);
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(h.open(false, aborted.signal), {name: 'AbortError'});
  assert.equal(h.workers.length, 1, 'an aborted signal opens no worker');
  const finished = new AbortController();
  const finder = await harness().open(false, finished.signal);
  finished.abort();
  assert.deepEqual(Array.from(await finder.detect(frame(255)), box => box.class), ['person', 'bird', 'dog'],
    'an abort after the load leaves the finder alone');
});

test('release stops a pending look without starting a replacement', async () => {
  const h = harness({fail:'hang'});
  const finder = await h.open();
  const pending = finder.detect(frame(255));
  await new Promise(resolve => setImmediate(resolve));
  finder.release();
  await assert.rejects(pending, /finderChanged/);
  assert.equal(h.workers.length, 1);
  assert.equal(h.timers.size, 0);
});

test('failure of both runtimes rejects the look instead of silently clearing the guard', async () => {
  const h = harness({fail:'both'});
  const finder = await h.open();
  await assert.rejects(finder.detect(frame(255)), /inference failed/);
  assert.equal(h.workers.length, 2);
  finder.release();
});

test('refresh identical pre-isolation workers and reuse the new headers offline', async () => {
  const sw = serviceWorker(), name = 'motion-worker.js', script = 'self.onmessage = () => {}';
  const old = await sw.caches.open('pajaritos-v138'), current = await sw.caches.open(sw.VERSION);
  await old.put(name, new Response(script));
  const key = 'Cross-Origin-Embedder-Policy';
  sw.state.fetch = () => new Response(script, {headers: {[key]: 'require-corp'}});
  await sw.saveOwn(current, [old], name, digest(script));
  assert.equal((await current.match(name)).headers.get(key), 'require-corp');
  sw.state.fetch = null;
  await sw.saveOwn(current, [current], name, digest(script));
  assert.equal(sw.state.requests.length, 1);
});

for (const [engine, chromium, threads] of [["WebKit",false,1], ["isolated Chromium",true,2]]) {
  test("photo confirmation under " + engine + " uses an independent verifier and no watch heartbeat", async () => {
    const h = harness({chromium, log() {}});
    const verifier = await h.open(false);
    assert.equal(verifier.threads, threads);
    assert.equal(h.monitored.size,0);
    const boxes = await verifier.detect(frame(255));
    assert.ok(boxes.some(box => box.class === "bird"));
    assert.equal(h.calls.length,1);
    assert.equal(h.monitored.size,0);
    verifier.release();
    assert.equal(h.timers.size,0);
  });
}
