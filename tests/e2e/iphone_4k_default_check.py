"""v81: an iPhone gets «Fotos más nítidas (4K)» on once (also when its saved settings said no); turning it off is kept.
usage: iphone_4k_default_check.py --url <the app>"""
import argparse, json
from playwright.sync_api import sync_playwright
ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", required=True)
A = ap.parse_args()
UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"
with sync_playwright() as p:
    b = p.chromium.launch(headless=True, channel="chrome")
    for name, ua, stored in [("iPhone with old settings (4K off)", UA, {"sharpPhotos": False, "autoSave": True}), ("Android", None, {"sharpPhotos": False})]:
        ctx = b.new_context(viewport={"width": 390, "height": 844}, locale="es-AR", **({"user_agent": ua} if ua else {}))
        ctx.add_init_script(f"if (!sessionStorage.getItem('seeded')) {{ localStorage.setItem('pajaritos-tour','1'); localStorage.setItem('pajaritos-settings', '{json.dumps(stored)}'); sessionStorage.setItem('seeded','1'); }}")
        pg = ctx.new_page(); errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.goto(A.url, wait_until="load"); pg.wait_for_timeout(1200)
        first = pg.is_checked("#setting-sharp-photos"); saved = pg.evaluate("JSON.parse(localStorage.getItem('pajaritos-settings')).sharpPhotos")
        pg.reload(wait_until="load"); pg.wait_for_timeout(1000); reloaded = pg.is_checked("#setting-sharp-photos")
        pg.evaluate("document.getElementById('setting-sharp-photos').click()"); pg.wait_for_timeout(500)
        pg.reload(wait_until="load"); pg.wait_for_timeout(1000); turned_off = pg.is_checked("#setting-sharp-photos")
        print(f"{name}: on after first load {first} (saved {saved}) · after reload {reloaded} · after turning it off and reloading {turned_off} · errors {errors}")
        ctx.close()
    b.close()
