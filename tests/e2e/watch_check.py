"""Observe with a downloaded finder: a fake camera showing a sparrow; does the app record?
usage: watch_check.py chromium|webkit <finder id> --url <the app> --photo <the yard with a sparrow>
                      [--recording-fixture <fragmented MP4>]"""
import argparse, base64, pathlib, sys, time
from playwright.sync_api import sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))
from fixture_recorder import FIXTURE_RECORDER

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("browser", choices=["chromium", "webkit"])
ap.add_argument("finder", help="the finder's id in the app, e.g. lightweight")
ap.add_argument("--url", required=True)
ap.add_argument("--photo", required=True, help="the yard with a sparrow")
ap.add_argument("--recording-fixture", type=pathlib.Path)
A = ap.parse_args()
kind, bid = A.browser, A.finder
b64 = base64.b64encode(open(A.photo, "rb").read()).decode()
CAMERA = """
// WebKit may drop navigator.mediaDevices, and the stand-in with it, while nothing holds it
window.__heldMediaDevices = navigator.mediaDevices;
navigator.mediaDevices.getUserMedia = async () => {
  const im = new Image(); im.src = 'data:image/jpeg;base64,%s'; await im.decode();
  const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d');
  let k = 0; (function d() { g.drawImage(im, 0, 0); g.fillStyle = 'rgba(0,0,0,0.01)'; g.fillRect(0, 0, 4 + (k++ %% 2), 4); requestAnimationFrame(d); })();
  return c.captureStream(15);
};
localStorage.setItem('pajaritos-tour', '1');
if (!localStorage.getItem('pajaritos-settings')) localStorage.setItem('pajaritos-settings', JSON.stringify({startDelaySeconds: '0', finderId: 'basic'}));
""" % b64
with sync_playwright() as p:
    b = getattr(p, kind).launch(headless=True, **({"channel": "chrome"} if kind == "chromium" else {}))
    ctx = b.new_context(viewport={"width": 393, "height": 852}, locale="es-AR", **({"permissions": ["camera"]} if kind == "chromium" else {}))
    if kind == "webkit":
        video = ("data:video/mp4;base64," + base64.b64encode(A.recording_fixture.read_bytes()).decode()
                 if A.recording_fixture else "test_media/iphone.mp4")
        ctx.add_init_script(f"({FIXTURE_RECORDER})({video!r});")
    ctx.add_init_script(CAMERA); pg = ctx.new_page(); errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(A.url, wait_until="load"); pg.wait_for_timeout(1500)
    pg.click("#tab-settings")
    pg.click("#settings-tab-species")
    pg.wait_for_selector(f'.finder-option[data-id="{bid}"]')
    if pg.query_selector(f'.finder-option[data-id="{bid}"] [data-action=download]'): pg.click(f'.finder-option[data-id="{bid}"] [data-action=download]')
    pg.wait_for_selector(f'.finder-option[data-id="{bid}"] [data-action=delete]', timeout=300000)
    pg.locator(f'.finder-option[data-id="{bid}"] input').check()
    pg.click("#tab-watch"); pg.click("#watch-toggle"); t0 = time.time(); seen = set()
    while time.time() - t0 < 60:
        t = pg.evaluate("() => (document.getElementById('status')||{}).textContent + ' || ' + document.getElementById('camera-view').innerText.replace(/\\s+/g,' ').slice(0,120)")
        if t not in seen: seen.add(t); print(f"{time.time()-t0:5.1f}s {t}", flush=True)
        if 'Grabando' in t and time.time() - t0 > 8: break
        pg.wait_for_timeout(700)
    pg.click("#watch-toggle"); pg.wait_for_timeout(1500)
    print("errors:", errors[:5]); b.close()
