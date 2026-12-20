// Downloaded ONNX bird finders run in this worker to keep inference from blocking the page or recording.
// The page sends the model once, then one image per inference.
//   {id, type:'load', bytes: ArrayBuffer, inputSize: S, threads: 1 | 2}                      -> {id, ok, ms, threads} (ms: one warm-up look)
//   {id, type:'detect', px: RGBA of an SxS picture, width, height, min, max}   -> {id, ok, boxes, inferenceMs, queueMs}
// Boxes use original-image pixels (width x height); inference uses the model's measured SxS input size.
let threads = 0;
let threadedBinarySelected = false;
function initializeRuntime(requested) {
  if (threads) return;
  const useTwo = requested === 2 && self.crossOriginIsolated === true && typeof SharedArrayBuffer === "function";
  if (requested === 2 && !useTwo) throw new Error("Shared memory unavailable in finder worker");
  if (useTwo) importScripts("lib/ort/ort.wasm.min.js");
  else importScripts("lib/ort/ort.wasm-core.min.js");
  const root = new URL("lib/ort/", self.location.href).href;
  // ORT tests shared-memory cloning and atomic instructions after reading numThreads.
  // Its path lookup identifies the binary it actually selected, even after a silent downgrade.
  ort.env.wasm.wasmPaths = useTwo
    ? {
        get "ort-wasm-simd-threaded.wasm"() {
          threadedBinarySelected = true;
          return root + "ort-wasm-simd-threaded.wasm";
        },
      }
    : root;
  threads = ort.env.wasm.numThreads = useTwo ? 2 : 1;
}
// Keep only COCO classes used by bird detection and privacy checks.
const CLASSES = { 0: "person", 14: "bird", 15: "cat", 16: "dog", 17: "horse", 18: "sheep", 19: "cow" };
let session = null,
  S = 480,
  x = null;
// Serializing requests prevents concurrent runs of the same session.
let requestQueue = Promise.resolve();
async function detect(px, width, height, min, max) {
  const n = S * S;
  // Convert RGBA bytes to the model's planar RGB values in [0, 1].
  for (let i = 0, j = 0; j < n; i += 4, j++) {
    x[j] = px[i] / 255;
    x[n + j] = px[i + 1] / 255;
    x[2 * n + j] = px[i + 2] / 255;
  }
  const [img, sizeName] = session.inputNames;
  const feeds = {
    [img]: new ort.Tensor("float32", x, [1, 3, S, S]),
    [sizeName]: new ort.Tensor("int64", BigInt64Array.from([BigInt(width), BigInt(height)]), [1, 2]),
  };
  const startedAt = performance.now();
  const out = await session.run(feeds);
  const inferenceMs = Math.round(performance.now() - startedAt);
  const lb = out.labels.data,
    bx = out.boxes.data,
    sc = out.scores.data,
    boxes = [];
  // Invalid threaded output must trigger a single-thread retry of this frame, including privacy checks.
  if (
    threads === 2 &&
    (!sc.some((score) => score > 0) ||
      lb.length !== sc.length ||
      bx.length !== 4 * sc.length ||
      !bx.every(Number.isFinite))
  )
    throw new Error("Invalid finder output");
  for (let i = 0; i < sc.length; i++) {
    if (threads === 2 && (!(sc[i] >= 0 && sc[i] <= 1) || !(lb[i] >= 0 && lb[i] < 80)))
      throw new Error("Invalid finder prediction");
    if (sc[i] < min) continue;
    const c = CLASSES[Number(lb[i])];
    if (!c) continue;
    const x1 = Math.max(0, bx[4 * i]),
      y1 = Math.max(0, bx[4 * i + 1]);
    const x2 = Math.min(width, bx[4 * i + 2]),
      y2 = Math.min(height, bx[4 * i + 3]);
    if (x2 > x1 && y2 > y1) boxes.push({ bbox: [x1, y1, x2 - x1, y2 - y1], class: c, score: sc[i] });
  }
  boxes.sort((a, b) => b.score - a.score);
  return { boxes: boxes.slice(0, max), inferenceMs, threads };
}
// Run outside the model queue. A long session.run can delay this worker too, so let queued
// heartbeats drain before declaring the page blocked. One report per visible stall.
function watchPage({ port, startedAt, target, version }) {
  let timer,
    lastBeat,
    closed = false;
  async function report(record) {
    // The page's direct data channel cannot run while blocked. Only a same-origin
    // Multivista target supplied by the page can use the existing log route directly.
    if (!closed && target) {
      try {
        const clock = new Date().toTimeString().slice(0, 8);
        const response = await fetch(
          "_diag?version=" + encodeURIComponent(version) + "&deviceName=" + encodeURIComponent(target.deviceName),
          {
            method: "POST",
            mode: "same-origin",
            redirect: "error",
            credentials: "omit",
            headers: target.token ? { Authorization: "Bearer " + target.token } : {},
            body: `${clock} main thread blocked ${(record.ms / 1000).toFixed(2)} s (heartbeat gap), last ${record.last}`,
          },
        );
        if (response.ok) return;
      } catch (error) {}
    }
    if (!closed) port.postMessage(record);
  }
  async function save(record) {
    try {
      const cache = await self.caches.open("pajaritos-page-life");
      await cache.put("_diag-page-blocked", new Response(JSON.stringify(record)));
    } catch (error) {}
  }
  function check(last, next = 2500) {
    const ms = Math.floor(performance.now() - lastBeat);
    if (closed || ms <= 2000) return;
    const record = { startedAt, ms, last: last || "none" };
    // One small local slot. Never persist the route, device name or authorization.
    save(record);
    if (next === 2500) report(record);
    // A kill after a long stall should leave more than the initial two-second lower bound.
    // Extend the local record at increasing intervals, without repeating the request.
    timer = setTimeout(() => check(last, next * 2), next);
  }
  port.onmessage = ({ data }) => {
    clearTimeout(timer);
    if (!data) {
      closed = true;
      target = null;
      port.close();
    } else if (data.visible) {
      lastBeat = performance.now();
      timer = setTimeout(() => {
        timer = setTimeout(() => check(data.last), 50);
      }, 2000);
    }
  };
}
self.onmessage = (e) => {
  const m = e.data;
  if (m.type === "watchPage") return watchPage(m);
  requestQueue = requestQueue.then(async () => {
    try {
      if (m.type === "load") {
        initializeRuntime(m.threads);
        if (session) {
          try {
            await session.release();
          } catch (err) {}
          session = null;
        }
        S = m.inputSize;
        x = new Float32Array(3 * S * S);
        session = await ort.InferenceSession.create(new Uint8Array(m.bytes), { executionProviders: ["wasm"] });
        if (threads === 2 && !threadedBinarySelected) throw new Error("Threaded SIMD unavailable");
        const t0 = performance.now();
        // Warm up the session before timing normal inference.
        await detect(new Uint8ClampedArray(S * S * 4), S, S, 0.5, 1);
        self.postMessage({ id: m.id, ok: true, threads, ms: Math.round(performance.now() - t0) });
      } else if (m.type === "detect") {
        if (!session) throw new Error("the finder is not loaded");
        // A synchronous run can block message delivery too. Compare the page and worker clocks at dequeue.
        const queueMs = Math.max(0, Math.round(performance.timeOrigin + performance.now() - m.queuedAt));
        const result = await detect(new Uint8ClampedArray(m.px), m.width, m.height, m.min, m.max);
        self.postMessage({ id: m.id, ok: true, queueMs, ...result });
      }
    } catch (err) {
      self.postMessage({ id: m.id, ok: false, error: String(err && (err.message || err)).slice(0, 300) });
    }
  });
};
