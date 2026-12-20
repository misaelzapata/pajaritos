"""GPU memory and time of the basic finder (COCO-SSD on tf.js WebGL) with inputs of many sizes, and the cost of keeping
each look's frame.

Loads the app's own lib/tf.min.js, lib/coco-ssd-async-v2.min.js and models/coco from --url, then looks at the yard
(--photo) cut to N different sizes, as the app's crops of a bird's box and the idle re-check's photos were:
  before: each picture at its own size, tf.js defaults (what v80 did)
  after:  each picture squeezed into one 480x480 canvas, WEBGL_DELETE_TEXTURE_THRESHOLD 128 MB (what the fix does)
Prints tf.memory() GPU bytes after the looks, ms per look, and the ms to copy a whole 1280x720 and 1920x1080 frame
into a canvas (the kept frame).
usage: finder_gpu_memory_check.py --url <the app> --photo <the yard> [--n 60]
"""
import argparse, base64, json
from playwright.sync_api import sync_playwright

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", required=True)
ap.add_argument("--photo", required=True, help="the yard, 1280x720")
ap.add_argument("--n", type=int, default=60)
a = ap.parse_args()
b64 = base64.b64encode(open(a.photo, "rb").read()).decode()
MEASURE = """async ([mode, n, b64]) => {
  const load = s => new Promise((ok, fail) => { const e = document.createElement('script'); e.src = s; e.onload = ok; e.onerror = fail; document.head.appendChild(e); });
  await load('lib/tf.min.js'); await load('lib/coco-ssd-async-v2.min.js');
  if (mode === 'after') tf.env().set('WEBGL_DELETE_TEXTURE_THRESHOLD', 128 * 2 ** 20);
  const m = await cocoSsd.load({base: 'lite_mobilenet_v2', modelUrl: 'models/coco/round34/model.json'});
  const im = new Image(); im.src = 'data:image/jpeg;base64,' + b64; await im.decode();
  const input = document.createElement('canvas'); input.width = input.height = 480; const ictx = input.getContext('2d');
  const look = async c => { if (mode === 'before') return m.detect(c, 10, 0.1); ictx.drawImage(c, 0, 0, 480, 480); return m.detect(input, 10, 0.1); };
  const w0 = document.createElement('canvas'); w0.width = w0.height = 64; await look(w0);
  const mem0 = tf.memory(), times = []; let birds = 0;
  for (let i = 0; i < n; i++) {
    // a bird's box crop (324-479 px squares) on even turns, a re-checked photo (270-1080 wide, 4:3) on odd ones
    const c = document.createElement('canvas');
    if (i % 2 === 0) c.width = c.height = 324 + (i * 7) % 156; else { c.width = 270 + (i * 37) % 811; c.height = Math.round(c.width * 0.75); }
    c.getContext('2d').drawImage(im, 200, 200, 400, 300, 0, 0, c.width, c.height);
    const t0 = performance.now(); const ps = await look(c); times.push(performance.now() - t0);
    birds += ps.filter(p => p.class === 'bird').length;
  }
  const mem = tf.memory(), med = times.slice().sort((x, y) => x - y)[times.length >> 1];
  // the kept frame: one whole frame copied into a canvas per look
  const copy = {};
  for (const [w, h] of [[1280, 720], [1920, 1080]]) {
    const src = document.createElement('canvas'); src.width = w; src.height = h; src.getContext('2d').drawImage(im, 0, 0, w, h);
    const v = document.createElement('video'); v.muted = true; v.srcObject = src.captureStream(15); await v.play(); await new Promise(ok => setTimeout(ok, 300));
    const k = document.createElement('canvas'); k.width = w; k.height = h; const g = k.getContext('2d'), ts = [];
    for (let j = 0; j < 30; j++) { const t0 = performance.now(); g.drawImage(v, 0, 0, w, h); g.getImageData(0, 0, 1, 1); ts.push(performance.now() - t0); }
    copy[w + 'x' + h] = Math.round(ts.sort((x, y) => x - y)[15] * 100) / 100;
    v.pause(); v.srcObject = null;
  }
  return {mode, backend: tf.getBackend(), looks: n, gpu_mb_before: Math.round((mem0.numBytesInGPU || 0) / 1e5) / 10,
    gpu_mb_after: Math.round((mem.numBytesInGPU || 0) / 1e5) / 10, gpu_allocated_mb: Math.round((mem.numBytesInGPUAllocated || 0) / 1e5) / 10,
    gpu_free_mb: Math.round((mem.numBytesInGPUFree || 0) / 1e5) / 10, ms_per_look_median: Math.round(med), birds_seen: birds, frame_copy_ms_median: copy};
}"""
with sync_playwright() as p:
    for mode in ["before", "after"]:
        b = p.chromium.launch(headless=True, channel="chrome", args=["--use-angle=gl-egl", "--enable-gpu", "--ignore-gpu-blocklist"])
        ctx = b.new_context(service_workers="block"); pg = ctx.new_page()
        pg.goto(a.url + "licencias.html", wait_until="load")
        print(json.dumps(pg.evaluate(MEASURE, [mode, a.n, b64]))); b.close()
