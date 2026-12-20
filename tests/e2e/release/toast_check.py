"""The update notice on iPhone-size screens, in WebKit and Chromium: its button keeps its label on one line, whole.
usage: toast_check.py --url <the app>"""
import argparse, pathlib, tempfile
from playwright.sync_api import sync_playwright
ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", required=True)
A = ap.parse_args()
SHOTS = pathlib.Path(tempfile.gettempdir())
IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_7_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.7 Mobile/15E148 Safari/604.1"
with sync_playwright() as p:
    for kind in ("webkit", "chromium"):
        b = getattr(p, kind).launch(headless=True, **({"channel": "chrome"} if kind == "chromium" else {}))
        for w, h in ((390, 844), (375, 667), (320, 568)):
            pg = b.new_context(viewport={"width": w, "height": h}, user_agent=IPHONE, is_mobile=True, has_touch=True, device_scale_factor=2).new_page()
            pg.add_init_script("localStorage.setItem('pajaritos-tour','1')")
            pg.goto(A.url, wait_until="load"); pg.wait_for_timeout(700)
            # the notice exactly as the app shows it when an update waits while observing
            pg.evaluate("""() => { const t = document.getElementById('toast'); document.getElementById('toast-text').textContent = 'Hay una versión nueva: se instala cuando dejes de observar.';
              const b = document.getElementById('toast-action'); b.textContent = 'Actualizar ya'; b.hidden = false; t.classList.add('is-on'); }""")
            r = pg.evaluate("""() => { const t = document.getElementById('toast').getBoundingClientRect(), b = document.getElementById('toast-action'), q = b.getBoundingClientRect();
              const r = document.createRange(); r.selectNodeContents(b); const lines = new Set([...r.getClientRects()].map(x => Math.round(x.top))).size;
              return {toast: [Math.round(t.width), Math.round(t.height)], button: [Math.round(q.width), Math.round(q.height)], buttonLines: lines, clipped: b.scrollWidth > b.clientWidth + 1}; }""")
            print(kind, f"{w}x{h}", r)
            pg.screenshot(path=str(SHOTS / f"toast_{kind}_{w}.png"))
        b.close()
