// COCO-SSD runs in this worker when OffscreenCanvas supports WebGL 2, keeping GPU dispatch off the page thread.
// The page transfers a 480x480 ImageBitmap; unsupported browsers use the page-side finder.
// Matching libraries, model files and image size preserve the page-side boxes and scores.
// Prepare request: {id, type: 'prepare'} checks the backend before the page transfers the model.
// Load request: {id, type: 'load', files: {absolute URL: bytes} of the model, downloaded by the page to show the
// download}; reply: {id, ok, ms: warm-up time, backend, gl: 2, fences}.
// Detection request: {id, type: 'detect', bmp: transferred 480x480 ImageBitmap, max, min, delayMs}.
// delayMs simulates slow GPU dispatch for ?diag&dispatchDelayMs=N.
// Detection reply: {id, ok, ps: [{bbox, class, score}] in 480x480 pixels, ms}.
// Errors include {id, ok: false, error} and context-loss status; context loss also sends {type: 'lost'}.
// The bundled TensorFlow runtime assigns this name in strict mode. Its fallback calls Function, blocked by the site.
if (!("regeneratorRuntime" in globalThis)) globalThis.regeneratorRuntime = undefined;
importScripts("lib/tf.min.js", "lib/coco-ssd-async-v2.min.js");
let m = null,
  gp = null,
  gpuLost = false;
// Serializing requests prevents overlapping inference.
let requestQueue = Promise.resolve();
// Context loss leaves readback fences unsignaled. Release pending reads and report the failed inference,
// matching releasePendingReads in js/core/tf-backend.js.
function releasePendingReads() {
  try {
    const xs = gp.itemsToPoll || [];
    gp.itemsToPoll = [];
    xs.forEach((x) => {
      try {
        x.resolveFn();
      } catch (e) {}
    });
  } catch (e) {}
}
const hasLostGpu = () => gpuLost || !!(gp && gp.gl.isContextLost());
// tf.js asks for the model's files by URL and gets the bytes the page sent, matching readFrom in
// js/finder/built-in-finder.js.
function readFrom(files) {
  return async (url, requestInit) => {
    const bytes = files && files[new URL(url, self.location.href).href];
    return bytes ? new Response(bytes) : fetch(url, requestInit);
  };
}
async function prepareBackend() {
  // Match prepareTf in js/core/tf-backend.js: release unused textures above 128 MB.
  tf.env().set("WEBGL_DELETE_TEXTURE_THRESHOLD", 128 * 2 ** 20);
  // Require WebGL: CPU inference is too slow; the page-side fallback may still have GPU access.
  if (!(await tf.setBackend("webgl")) || tf.getBackend() !== "webgl") throw new Error("no WebGL in the worker");
  await tf.ready();
  gp = tf.backend().gpgpu;
  const canvas = gp.gl.canvas;
  if (canvas && canvas.addEventListener)
    canvas.addEventListener("webglcontextlost", () => {
      gpuLost = true;
      releasePendingReads();
      self.postMessage({ type: "lost" });
    });
}
async function loadModel(files) {
  // A page opened before this worker was deployed may send its model without preparing separately.
  if (!gp) await prepareBackend();
  // Phones keep a file of models/coco/ by its name, so new weights take a folder of their own (as on the page).
  m = await cocoSsd.load({
    base: "lite_mobilenet_v2",
    modelUrl: tf.io.http("models/coco/round34/model.json", { fetchFunc: readFrom(files) }),
  });
  // Warm up with the inference image type and size so shaders compile before the first request.
  const bmp = await createImageBitmap(new ImageData(480, 480)),
    t0 = performance.now();
  try {
    await m.detect(bmp);
  } finally {
    bmp.close();
  }
  if (hasLostGpu()) throw new Error("lost the GPU");
  return {
    ms: Math.round(performance.now() - t0),
    backend: tf.getBackend(),
    gl: tf.env().getNumber("WEBGL_VERSION"),
    fences: tf.env().getBool("WEBGL_FENCE_API_ENABLED"),
  };
}
async function detect(bmp, max, min, delayMs) {
  const t0 = performance.now();
  try {
    // Inference uploads the image and dispatches GPU commands before yielding.
    const pr = m.detect(bmp, max, min);
    // ?diag&dispatchDelayMs=N simulates slow GPU dispatch.
    if (delayMs) {
      const t = performance.now();
      while (performance.now() - t < delayMs);
    }
    const ps = await pr;
    if (hasLostGpu()) throw new Error("lost the GPU");
    return { ps, ms: performance.now() - t0 };
  } finally {
    try {
      bmp.close();
    } catch (e) {}
  }
}
self.onmessage = (e) => {
  const q = e.data;
  requestQueue = requestQueue.then(async () => {
    try {
      if (q.type === "prepare") {
        await prepareBackend();
        self.postMessage({ id: q.id, ok: true });
      } else if (q.type === "load") self.postMessage({ id: q.id, ok: true, ...(await loadModel(q.files)) });
      else if (q.type === "detect") {
        if (!m) throw new Error("the finder is not loaded");
        if (hasLostGpu()) throw new Error("lost the GPU");
        self.postMessage({ id: q.id, ok: true, ...(await detect(q.bmp, q.max, q.min, q.delayMs)) });
      }
    } catch (err) {
      if (q.bmp)
        try {
          q.bmp.close();
        } catch (e2) {}
      self.postMessage({
        id: q.id,
        ok: false,
        error: String(err && (err.message || err)).slice(0, 300),
        gpuLost: hasLostGpu(),
      });
    }
  });
};
