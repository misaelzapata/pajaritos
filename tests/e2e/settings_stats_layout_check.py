"""Ajustes and Estadísticas over seeded visits, at phone sizes: in landscape, dark, and on a 320-px phone, in Chrome,
and Estadísticas in landscape in WebKit. Prints, per screen, where the Multivista strip sits, the overlapping cells of
the species table, the numbers in the charts, the page's sideways overflow and the most overflowing button, the theme
and the background; saves a screenshot of each in the temporary folder.
usage: settings_stats_layout_check.py --url <the app>
"""
import argparse
import json
import pathlib
import sys
import tempfile

from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))
from stats_visits import SEED_STATS_VISITS  # noqa: E402

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", required=True)
A = ap.parse_args()
SHOTS = pathlib.Path(tempfile.gettempdir())


def shot(b, w, h, name, theme=None, stats=False, diag=True, mobile=True):
    ctx = b.new_context(viewport={"width": w, "height": h}, locale="es-AR", device_scale_factor=2,
                        is_mobile=mobile, has_touch=mobile, color_scheme=theme or "light")
    # «tema» is the settings field older versions stored: the app reads it as its theme
    ctx.add_init_script("localStorage.setItem('pajaritos-tour','1')" + (f"; localStorage.setItem('pajaritos-settings', JSON.stringify({{tema: '{theme}'}}))" if theme else ""))
    pg = ctx.new_page(); pg.route("**/_*", lambda r: r.fulfill(status=204, body=""))
    pg.goto(A.url + ("?diag" if diag else ""), wait_until="load")
    pg.locator("html[data-started]").wait_for(state="attached")
    pg.evaluate(SEED_STATS_VISITS, 60); pg.reload(wait_until="load")
    pg.locator("html[data-started]").wait_for(state="attached")
    pg.click("#tab-settings"); pg.wait_for_timeout(400)
    if stats: pg.click("#show-stats"); pg.wait_for_timeout(800)
    info = pg.evaluate("""() => { const strip = [...document.querySelectorAll('body *')].find(e => /Multivista/.test(e.textContent) && getComputedStyle(e).position === 'fixed');
      const r = strip ? strip.getBoundingClientRect() : null;
      const overlaps = [...document.querySelectorAll('.stats-species td')].filter(td => { const hs = [...td.children]; for (let i = 0; i < hs.length; i++) for (let j = i + 1; j < hs.length; j++) {
        const a = hs[i].getBoundingClientRect(), c = hs[j].getBoundingClientRect(); if (a.width && c.width && a.left < c.right && c.left < a.right && a.top < c.bottom && c.top < a.bottom) return true; } return false; }).length;
      const numbers = [...document.querySelectorAll('.card')].filter(t => /A qué hora|14 días/.test(t.textContent)).map(t => [...t.querySelectorAll('*')].filter(e => !e.children.length && /^\\d+$/.test(e.textContent.trim())).length);
      const widest = Math.max(...[...document.querySelectorAll('button, select')].filter(e => e.getClientRects().length).map(e => e.scrollWidth - e.clientWidth));
      return {strip: r && [Math.round(r.top), Math.round(r.bottom), getComputedStyle(strip).backgroundColor], tableOverlaps: overlaps, chartNumbers: numbers,
        sidewaysOverflow: document.documentElement.scrollWidth - innerWidth, mostOverflowingButton: widest, theme: document.documentElement.dataset.theme || '(auto)',
        background: getComputedStyle(document.body).backgroundColor}; }""")
    print(name, json.dumps(info, ensure_ascii=False))
    assert info["tableOverlaps"] == 0 and info["sidewaysOverflow"] <= 1, (name, info)
    if stats: pg.evaluate("[...document.querySelectorAll('.card')].find(t => /Especies/.test(t.textContent))?.scrollIntoView()"); pg.evaluate("scrollBy(0, -60)"); pg.wait_for_timeout(300)
    pg.screenshot(path=str(SHOTS / f"settings_stats_{name}.png")); ctx.close()


with sync_playwright() as p:
    for kind in ("chromium", "webkit"):
        b = getattr(p, kind).launch(headless=True, **({"channel": "chrome"} if kind == "chromium" else {}))
        if kind == "webkit":
            shot(b, 844, 390, "wk_land_stats", stats=True); b.close(); continue
        shot(b, 844, 390, "land_settings")
        shot(b, 844, 390, "land_stats", stats=True)
        shot(b, 390, 844, "dark_stats", theme="dark", stats=True)
        shot(b, 320, 640, "n320_stats", stats=True)
        b.close()
