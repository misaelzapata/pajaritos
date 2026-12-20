"""A phone being handled: the sensor swings between landscape and portrait every 0.6 s for 6 s, then settles portrait.
The picture must not flip at all (no «giró» line) while it swings.
usage: rotation_swing_check.py --url <the app>"""
import argparse
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))
from ci_finder import install_finder
from playwright.sync_api import sync_playwright
ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", required=True)
A = ap.parse_args()
lines = []
with sync_playwright() as p:
    b = p.chromium.launch(headless=True, channel="chrome")
    ctx = b.new_context(viewport={"width": 393, "height": 852}, is_mobile=True, has_touch=True, permissions=["camera", "accelerometer", "gyroscope", "magnetometer"])
    # WebKit may drop navigator.mediaDevices, and the stand-in with it, while nothing holds it
    install_finder(ctx)
    ctx.add_init_script("""window.__heldMediaDevices = navigator.mediaDevices; navigator.mediaDevices.getUserMedia = async () => { const c = document.createElement('canvas'); c.width = 720; c.height = 1280;
      const g = c.getContext('2d'); (function d(){ g.fillStyle = '#789'; g.fillRect(0, 0, 720, 1280); requestAnimationFrame(d); })(); return c.captureStream(15); };
      localStorage.setItem('pajaritos-tour', '1'); localStorage.setItem('pajaritos-settings', JSON.stringify({startDelaySeconds: '0', finderId: 'basic'}));""")
    pg = ctx.new_page()
    pg.route("**/_*", lambda r: (lines.append(r.request.post_data or "") if "/_diag" in r.request.url else None, r.fulfill(status=204, body=""))[1])
    pg.goto(A.url + "?diag", wait_until="load"); pg.wait_for_timeout(1200); pg.click("#watch-toggle"); pg.wait_for_timeout(3000)
    pg.locator("#watch-toggle.is-on").wait_for()
    pg.wait_for_function("document.querySelector('#camera-video').readyState >= 2")
    move = lambda x, y: pg.evaluate(f"window.dispatchEvent(new DeviceMotionEvent('devicemotion', {{accelerationIncludingGravity: {{x: {x}, y: {y}, z: 2}}, interval: 16}}))")
    for _ in range(6): move(0.5, -9.5); pg.wait_for_timeout(100)          # upright portrait (iOS sign)
    for k in range(10):                                                      # handled: swings every 0.6 s
        for _ in range(6): move(-9.0 if k % 2 == 0 else 0.5, -0.8 if k % 2 == 0 else -9.5); pg.wait_for_timeout(100)
    for _ in range(30): move(0.5, -9.5); pg.wait_for_timeout(100)         # set down upright
    flips = [line for line in lines if "giró" in line or "derecha" in line]
    print("calibrated:", [line[9:90] for line in lines if "sensor:" in line][:1], "· flips while handled:", len(flips), flips[:3])
    b.close()
