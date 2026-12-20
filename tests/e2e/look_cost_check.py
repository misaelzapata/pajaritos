"""What one look of the basic finder costs, and what v81's changes add to it.

Loads the app's own tf.js, COCO-SSD (--lib) and models/coco from --url and looks, one after another, at a 373x373 part
of a 1920x1080 yard (--photo scaled; the size of one tile of a big zone in Full HD), the ways the app did:
  v80               the part at its own size, tf.js defaults
  v81               the part squeezed into 480x480, textures freed above 128 MB (WEBGL_DELETE_TEXTURE_THRESHOLD)
  v81+frame         the same, plus the copy of the whole 1920x1080 frame that every look kept
  480 no threshold  480x480 without the texture threshold
Each way in a fresh page, --n looks after 3 warm-up looks, with the page's CPU throttled by CDP (--cpu, a stand-in for
a slow phone; the GPU here is SwiftShader on the CPU, not throttled). Prints the median and p90 ms per look (from the
call to the result), the ms of the frame copy, and tf.memory() at the end.
usage: look_cost_check.py --url <the app> --photo <the yard> [--cpu 4] [--n 40] [--lib lib/coco-ssd-async-v2.min.js]
"""
import argparse, base64, json
from playwright.sync_api import sync_playwright

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", required=True)
ap.add_argument("--photo", required=True, help="the yard, 1280x720")
ap.add_argument("--cpu", type=float, default=4)
ap.add_argument("--n", type=int, default=40)
ap.add_argument("--lib", default="lib/coco-ssd-async-v2.min.js")
a = ap.parse_args()
b64 = base64.b64encode(open(a.photo, "rb").read()).decode()
MEASURE = """async ([mode, n, b64, lib]) => {
  const load = s => new Promise((ok, fail) => { const e = document.createElement('script'); e.src = s; e.onload = ok; e.onerror = fail; document.head.appendChild(e); });
  await load('lib/tf.min.js'); await load(lib);
  if (mode === 'v81' || mode === 'v81+frame') tf.env().set('WEBGL_DELETE_TEXTURE_THRESHOLD', 128 * 2 ** 20);
  const m = await cocoSsd.load({base: 'lite_mobilenet_v2', modelUrl: 'models/coco/round34/model.json'});
  const im = new Image(); im.src = 'data:image/jpeg;base64,' + b64; await im.decode();
  const frame = document.createElement('canvas'); frame.width = 1920; frame.height = 1080; frame.getContext('2d').drawImage(im, 0, 0, 1920, 1080);
  const kept = document.createElement('canvas'); kept.width = 1920; kept.height = 1080; const kg = kept.getContext('2d');
  const S = mode === 'v80' ? 373 : 480, crop = document.createElement('canvas'); crop.width = crop.height = S; const cg = crop.getContext('2d');
  const times = [], copies = [];
  for (let i = 0; i < n + 3; i++) {
    const x = 400 + (i % 5) * 120, y = 500 + (i % 3) * 60;
    const t0 = performance.now();
    let src = frame;
    if (mode === 'v81+frame') { kg.drawImage(frame, 0, 0); src = kept; copies.push(performance.now() - t0); }
    cg.drawImage(src, x, y, 373, 373, 0, 0, S, S);
    await m.detect(crop, 10, 0.1);
    if (i >= 3) times.push(performance.now() - t0);
  }
  const q = p => { const s = times.slice().sort((a, b) => a - b); return Math.round(s[Math.floor(p * (s.length - 1))]); };
  const mem = tf.memory();
  return {mode, median_ms: q(0.5), p90_ms: q(0.9), copy_ms: copies.length ? Math.round(copies.slice(3).reduce((s, x) => s + x, 0) / Math.max(1, copies.length - 3) * 10) / 10 : null,
          gpu_mb: Math.round((mem.numBytesInGPUAllocated || mem.numBytesInGPU || 0) / 1e6), backend: tf.getBackend()};
}"""
with sync_playwright() as p:
    b = p.chromium.launch(headless=True, channel="chrome")
    for mode in ["v80", "v81", "v81+frame", "480 no threshold"]:
        pg = b.new_page()
        pg.goto(a.url + "licencias.html", wait_until="load")
        cdp = pg.context.new_cdp_session(pg)
        if a.cpu != 1:
            cdp.send("Emulation.setCPUThrottlingRate", {"rate": a.cpu})
        print(json.dumps(pg.evaluate(MEASURE, [mode, a.n, b64, a.lib])), flush=True)
        pg.close()
    b.close()
