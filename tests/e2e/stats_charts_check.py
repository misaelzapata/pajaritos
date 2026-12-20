"""Estadísticas' charts on a 320- and a 390-px phone, over seeded visits: per chart (hours, days), how far it scrolls
sideways and how many of its bar counts overlap the one before. Saves a screenshot of the hours chart at each width in
the temporary folder.
usage: stats_charts_check.py --url <the app>
"""
import argparse
import pathlib
import sys
import tempfile

from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))
from stats_visits import SEED_STATS_VISITS  # noqa: E402

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", required=True)
A = ap.parse_args()
with sync_playwright() as p:
    b = p.chromium.launch(headless=True, channel="chrome")
    for w in (320, 390):
        ctx = b.new_context(viewport={"width": w, "height": 844}, locale="es-AR", device_scale_factor=2, is_mobile=True, has_touch=True)
        ctx.add_init_script("localStorage.setItem('pajaritos-tour','1')"); pg = ctx.new_page(); pg.route("**/_*", lambda r: r.fulfill(status=204, body=""))
        pg.goto(A.url, wait_until="load"); pg.wait_for_timeout(800); pg.evaluate(SEED_STATS_VISITS, 60); pg.reload(wait_until="load"); pg.wait_for_timeout(1000)
        pg.click("#tab-settings"); pg.click("#show-stats"); pg.wait_for_timeout(800)
        r = pg.evaluate("""() => [...document.querySelectorAll('.chart-scroll')].map(g => ({scroll: g.scrollWidth - g.clientWidth,
          overlaps: (() => { const cs = [...g.querySelectorAll('.bar-count')].map(e => e.getBoundingClientRect()); let n = 0;
            for (let i = 1; i < cs.length; i++) if (cs[i].left < cs[i-1].right - 0.5 && Math.abs(cs[i].top - cs[i-1].top) < 8) n++; return n; })()}))""")
        print(w, "px · per chart (hours, days): sideways scroll px and overlapping counts →", r)
        pg.evaluate("[...document.querySelectorAll('.card')].find(t => /A qué hora/.test(t.textContent)).scrollIntoView()"); pg.wait_for_timeout(300)
        pg.screenshot(path=str(pathlib.Path(tempfile.gettempdir()) / f"stats_hours_{w}.png")); ctx.close()
    b.close()
