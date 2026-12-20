"""A finder look that never ends must not stop observing.

Observes the empty yard (--photo, sparrow covered) with the basic finder (COCO-SSD on tf.js WebGL). Then:
  hang: the next detect() call never settles (as tf.js waiting forever on a lost GPU fence);
  lose: tf.js's WebGL context is lost (WEBGL_lose_context), as iOS does to a page in the background.
Counts the finder's finished looks in the --after seconds after that, shows the sparrow, and says whether a visit
started. A stuck look must not keep the loop's guard set: that would mean no more looks, no visit, the badge
«Observando» for good.
usage: stuck_look_check.py --url <the app> --photo <the yard with a sparrow> [--mode hang|lose] [--after 25]
"""
import argparse, base64, json, time
from playwright.sync_api import sync_playwright

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", required=True)
ap.add_argument("--photo", required=True, help="the yard with a sparrow, 1280x720")
ap.add_argument("--mode", choices=["hang", "lose"], default="hang")
ap.add_argument("--after", type=int, default=25, help="the seconds counted after the look hangs or the context is lost")
a = ap.parse_args()
b64 = base64.b64encode(open(a.photo, "rb").read()).decode()
CAMERA = """
(() => {
  // WebKit may drop navigator.mediaDevices, and the stand-in with it, while nothing holds it
  window.__heldMediaDevices = navigator.mediaDevices;
  navigator.mediaDevices.getUserMedia = async () => {
    const im = new Image(); im.src = 'data:image/jpeg;base64,%s'; await im.decode();
    const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const g = c.getContext('2d');
    let k = 0; (function d() { g.drawImage(im, 0, 0, 1280, 720); if (!window.__bird) g.drawImage(im, 430, 295, 120, 100, 290, 295, 120, 100);
      g.fillStyle = 'rgba(0,0,0,0.02)'; g.fillRect(k++ %% 9, 0, 3, 3); requestAnimationFrame(d); })();
    return c.captureStream(15);
  };
  // the basic finder's detect(): counted, and the next call hangs forever when window.__hang is set
  window.__looks = 0;
  const wrap = d0 => function(...x) {
    if (window.__hang) { window.__hang = false; window.__hungLooks = (window.__hungLooks || 0) + 1; return new Promise(() => {}); }
    return d0.apply(this, x).then(r => { window.__looks++; return r; });
  };
  let coco;
  Object.defineProperty(window, 'cocoSsd', {configurable: true, get: () => coco, set(v) {
    coco = v; let OD;
    Object.defineProperty(v, 'ObjectDetection', {configurable: true, enumerable: true, get: () => OD,
      set(c) { OD = c; c.prototype.detect = wrap(c.prototype.detect); }});
  }});
  window.__loseGL = () => { const gl = tf.backend().gpgpu.gl; gl.getExtension('WEBGL_lose_context').loseContext(); return gl.isContextLost(); };
  localStorage.setItem('pajaritos-tour', '1');
  localStorage.setItem('pajaritos-settings', JSON.stringify({startDelaySeconds: '0', finderId: 'basic', postrollSeconds: '2', minScore: '30'}));
})();
""" % b64
with sync_playwright() as p:
    b = p.chromium.launch(headless=True, channel="chrome", args=["--use-angle=gl-egl", "--enable-gpu", "--ignore-gpu-blocklist"])
    ctx = b.new_context(viewport={"width": 393, "height": 852}, permissions=["camera"])
    ctx.add_init_script(CAMERA); pg = ctx.new_page(); errors, diag = [], []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    t_event = [0.0]
    def answer(r):
        if "/_diag" in r.request.url and r.request.post_data: diag.append((time.time() - t_event[0] if t_event[0] else -1, r.request.post_data[9:]))
        r.fulfill(status=204, body="")
    pg.route("**/_*", answer)
    pg.goto(a.url + "?diag", wait_until="load"); pg.wait_for_timeout(2000)
    pg.click("#watch-toggle"); pg.wait_for_timeout(10000)
    before = pg.evaluate("window.__looks")
    t_event[0] = time.time()
    if a.mode == "hang": pg.evaluate("window.__hang = true")
    else: print("context lost:", pg.evaluate("window.__loseGL()"))
    pg.wait_for_timeout(a.after * 1000)
    after = pg.evaluate("window.__looks")
    pg.evaluate("window.__bird = true"); pg.wait_for_timeout(8000); pg.evaluate("window.__bird = false"); pg.wait_for_timeout(4000)
    badge = pg.inner_text("#camera-badge")
    final = pg.evaluate("window.__looks")
    for t, d in diag:
        if t >= -0.5 and ("finder" in d or "video" in d or "STARTS" in d or "look" in d): print(f"  {t:5.1f}s {d[:150]}")
    r = {"url": a.url, "mode": a.mode, "looks_before": before, "looks_in_the_%d_s_after" % a.after: after - before,
         "looks_while_the_bird_was_there": final - after, "visit_started": any("video starts" in d for t, d in diag if t > 0),
         "badge_at_the_end": badge, "errors": errors[:3]}
    print("SUMMARY", json.dumps(r, ensure_ascii=False)); b.close()
