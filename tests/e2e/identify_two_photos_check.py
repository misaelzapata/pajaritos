"""«Foto» with two photos chosen back to back, a bird and then the empty yard: only the second one's result shows.
usage: identify_two_photos_check.py --url <the app> --photo <the yard with a sparrow> --empty-photo <the empty yard>
"""
import argparse
from playwright.sync_api import sync_playwright

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", required=True)
ap.add_argument("--photo", required=True)
ap.add_argument("--empty-photo", required=True)
A = ap.parse_args()
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, channel="chrome")
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="es-AR"); pg = ctx.new_page()
    pg.add_init_script("localStorage.setItem('pajaritos-tour','1'); localStorage.setItem('pajaritos-settings', JSON.stringify({finderId:'medium'}))")
    pg.goto(A.url, wait_until="load"); pg.wait_for_timeout(800)
    pg.click("#tab-settings")
    pg.click("#settings-tab-species")
    pg.wait_for_selector('.finder-option[data-id="medium"] [data-action=delete]', timeout=120000)
    pg.click("#tab-identify"); pg.set_input_files("#identify-file", A.photo); pg.wait_for_timeout(150); pg.set_input_files("#identify-file", A.empty_photo)
    pg.wait_for_function("() => /No encontré|Encontré/.test(document.getElementById('identify-status').textContent)", timeout=120000); pg.wait_for_timeout(4000)
    print("two photos (bird, then empty) → final:", pg.evaluate("document.getElementById('identify-status').textContent"), "| results:", pg.evaluate("document.getElementById('identify-results').innerText.replace(/\\s+/g,' ').slice(0,80)"))
    browser.close()
