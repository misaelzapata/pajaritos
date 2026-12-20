// The regional ONNX species classifier runs in this worker so inference cannot block camera recording.
// The page sends the model once, then square images; species prior weights remain on the page.
//   {id, type:'load', modelUrl: URL, S, inputName: input name, outputName: output name, probs: true if the output is already
//    probabilities, modelBytes: optional model download from the page} -> {id, ok, ms} (ms: one warm-up look)
//   {id, type:'classify', px: ArrayBuffer, RGBA of the SxS square} -> {id, ok, p: Float32Array (transferred)}
importScripts("lib/ort/ort.wasm-core.min.js");
ort.env.wasm.wasmPaths = new URL("lib/ort/", self.location.href).href;
// A single-thread build matches the page and avoids requiring shared WebAssembly memory.
ort.env.wasm.numThreads = 1;
let session = null,
  S = 0,
  x = null,
  inputName = "",
  outputName = "",
  outputIsProbabilities = false;
// Serializing requests prevents concurrent runs of the same session.
let requestQueue = Promise.resolve();
// Match softmax in js/species/species-model.js to preserve identical probabilities.
function softmax(l) {
  let m = -Infinity;
  for (let i = 0; i < l.length; i++) if (l[i] > m) m = l[i];
  const p = new Float32Array(l.length);
  let s = 0;
  for (let i = 0; i < l.length; i++) s += p[i] = Math.exp(l[i] - m);
  for (let i = 0; i < p.length; i++) p[i] /= s;
  return p;
}
// The model expects NHWC RGB values in [0, 255] and normalizes them internally.
async function classify(px) {
  for (let i = 0, j = 0; i < px.length; i += 4) {
    x[j++] = px[i];
    x[j++] = px[i + 1];
    x[j++] = px[i + 2];
  }
  const out = await session.run({ [inputName]: new ort.Tensor("float32", x, [1, S, S, 3]) });
  const d = out[outputName].data;
  return outputIsProbabilities ? Float32Array.from(d) : softmax(d);
}
self.onmessage = (e) => {
  const m = e.data;
  requestQueue = requestQueue.then(async () => {
    try {
      if (m.type === "load") {
        if (session) {
          try {
            await session.release();
          } catch (err) {}
          session = null;
        }
        S = m.S;
        x = new Float32Array(S * S * 3);
        outputIsProbabilities = !!m.probs;
        // Keep the same-origin runtime URL so the offline cache and connect-src policy both apply.
        session = await ort.InferenceSession.create(m.modelBytes || m.modelUrl, { executionProviders: ["wasm"] });
        inputName = m.inputName || session.inputNames[0];
        outputName = m.outputName || session.outputNames[0];
        const t0 = performance.now();
        // Warm up the session before timing normal inference.
        const result = await classify(new Uint8ClampedArray(S * S * 4));
        if (result.length !== m.labelCount || !result.every(Number.isFinite))
          throw new Error("Species output does not match its labels");
        self.postMessage({ id: m.id, ok: true, ms: Math.round(performance.now() - t0) });
      } else if (m.type === "classify") {
        if (!session) throw new Error("the classifier is not loaded");
        const p = await classify(new Uint8ClampedArray(m.px));
        self.postMessage({ id: m.id, ok: true, p }, [p.buffer]);
      }
    } catch (err) {
      self.postMessage({ id: m.id, ok: false, error: String(err && (err.message || err)).slice(0, 300) });
    }
  });
};
