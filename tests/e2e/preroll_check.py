"""Pre-roll check: a fake camera shows an empty yard, a sparrow appears for only 1.5 s, then leaves.
The visit's video must start BEFORE the sparrow (the standby recorder).
usage: preroll_check.py chromium|webkit --url <the app> --photo <the yard with a sparrow> [--bird-ms 1500]"""
import argparse, base64, pathlib, sys, time
from playwright.sync_api import sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))
from canvas_video import CANVAS_VIDEO

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("browser", choices=["chromium", "webkit"])
ap.add_argument("--url", required=True)
ap.add_argument("--photo", required=True, help="the yard with a sparrow, 1280x720")
ap.add_argument("--bird-ms", type=int, default=1500, help="how long the sparrow shows")
A = ap.parse_args()
kind = A.browser
b64 = base64.b64encode(open(A.photo, "rb").read()).decode()
CAMERA = """
// WebKit may drop navigator.mediaDevices, and the stand-in with it, while nothing holds it
window.__heldMediaDevices = navigator.mediaDevices;
let cameraCanvas;
if (%s) (%s)(() => cameraCanvas);
navigator.mediaDevices.getUserMedia = async () => {
  const im = new Image(); im.src = 'data:image/jpeg;base64,%s'; await im.decode();
  const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const g = c.getContext('2d');
  cameraCanvas = c;
  // the yard photo; without the bird, the sparrow (~x 300-390, y 310-380) is covered with the floor beside it
  let k = 0; (function d() { g.drawImage(im, 0, 0, 1280, 720);
    if (!window.__bird) g.drawImage(im, 430, 295, 120, 100, 290, 295, 120, 100);
    g.fillStyle = 'rgba(0,0,0,0.02)'; g.fillRect(k++ %% 9, 0, 3, 3); requestAnimationFrame(d); })();
  return c.captureStream(15);
};
localStorage.setItem('pajaritos-tour', '1');
localStorage.setItem('pajaritos-settings', JSON.stringify({startDelaySeconds: '0', finderId: 'basic', postrollSeconds: '2'}));
""" % ("true" if kind == "webkit" else "false", CANVAS_VIDEO, b64)
with sync_playwright() as p:
    b = getattr(p, kind).launch(headless=True, **({"channel": "chrome"} if kind == "chromium" else {}))
    ctx = b.new_context(viewport={"width": 393, "height": 852}, **({"permissions": ["camera"]} if kind == "chromium" else {}))
    ctx.add_init_script(CAMERA); pg = ctx.new_page(); errors, diag = [], []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    def answer(r):
        if "/_diag" in r.request.url and r.request.post_data: diag.append(r.request.post_data[9:])
        r.fulfill(status=204, body="")
    pg.route("**/_*", answer)
    pg.goto(A.url + "?diag", wait_until="load"); pg.wait_for_timeout(2500)
    pg.click("#tab-settings")
    pg.click("#settings-tab-species")
    pg.wait_for_selector('.finder-option[data-id="lightweight"]')  # the finder that sees this sparrow
    if pg.query_selector('.finder-option[data-id="lightweight"] [data-action=download]'): pg.click('.finder-option[data-id="lightweight"] [data-action=download]')
    pg.wait_for_selector('.finder-option[data-id="lightweight"] [data-action=delete]', timeout=120000)
    pg.locator('.finder-option[data-id="lightweight"] input').check()
    pg.click("#tab-watch"); pg.wait_for_timeout(500)
    pg.click("#watch-toggle"); pg.locator("#watch-toggle.is-on").wait_for(timeout=120000)
    pg.wait_for_timeout(3000)
    pg.evaluate("window.__bird = true"); pg.wait_for_timeout(A.bird_ms); pg.evaluate("window.__bird = false")
    t0 = time.time()
    while time.time() - t0 < 25:
        if any("video ends" in d for d in diag): break
        pg.wait_for_timeout(500)
    pg.wait_for_timeout(3000)
    for d in diag:
        print("  diag:", d[:150])
    c = pg.evaluate("""async () => { const d = await new Promise(ok => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => ok(r.result); });
      const all = await new Promise(ok => { const q = d.transaction('clips').objectStore('clips').getAll(); q.onsuccess = () => ok(q.result); });
      const c = all.sort((a, b) => b.id - a.id)[0]; if (!c) return null;
      const v = document.createElement('video'); v.muted = true; v.src = URL.createObjectURL(c.blob);
      await new Promise(ok => { v.onloadeddata = ok; v.onerror = ok; setTimeout(ok, 5000); });
      // sparrow patch vs floor patch: small = no bird there (the video starts before the bird), big = the bird
      const cv = document.createElement('canvas'); cv.width = 64; cv.height = 36; const g = cv.getContext('2d');
      const rel = t => new Promise(ok => { v.onseeked = () => { cv.width = 1280; cv.height = 720; g.drawImage(v, 0, 0, 1280, 720);
        const a = g.getImageData(300, 310, 90, 70).data, f = g.getImageData(440, 310, 90, 70).data; let dif = 0;
        for (let i = 0; i < a.length; i += 4) dif += Math.abs(a[i] - f[i]) + Math.abs(a[i + 1] - f[i + 1]) + Math.abs(a[i + 2] - f[i + 2]);
        ok(Math.round(dif / (a.length / 4))); }; v.currentTime = t; });
      const firstFrame = await rel(0.05), later = []; for (let t = 0.5; t < 7; t += 0.5) later.push(await rel(t));
      return {durationSeconds: c.durationSeconds, mb: Math.round(c.blob.size / 1e4) / 100, type: c.blob.type, firstFrameDifference: firstFrame, differenceEvery05s: later}; }""")
    print("saved visit:", c)
    print("errors:", errors[:5]); b.close()
