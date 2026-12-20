"""«Foto» names a bird in a yard photo and links its species: the result's links (iNaturalist among them), their
text, address, rel and height.
usage: photo_links_check.py --url <the app> --photo <the yard with a sparrow>"""
import argparse, os, tempfile
from playwright.sync_api import sync_playwright
ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", required=True)
ap.add_argument("--photo", required=True)
A = ap.parse_args()
with sync_playwright() as p:
    b = p.chromium.launch(headless=True, channel="chrome")
    pg = b.new_context(viewport={"width": 360, "height": 800}, device_scale_factor=2).new_page()
    pg.add_init_script("localStorage.setItem('pajaritos-tour','1')")
    pg.goto(A.url, wait_until="load"); pg.wait_for_timeout(1000)
    pg.click("#tab-settings")
    pg.click("#settings-tab-species")
    pg.click('.finder-option[data-id="medium"] [data-action=download]'); pg.wait_for_selector('.finder-option[data-id="medium"] [data-action=delete]', timeout=120000)
    pg.click("#tab-identify"); pg.set_input_files("#identify-file", A.photo)
    pg.wait_for_selector("#identify-results .result-links a", timeout=120000); pg.wait_for_timeout(500)
    print(pg.evaluate("document.querySelector('#identify-results .identify-result').innerText.replace(/\\n+/g, ' | ')"))
    print(pg.evaluate("[...document.querySelectorAll('#identify-results .result-links a')].map(a => [a.textContent, a.href, a.rel, Math.round(a.getBoundingClientRect().height)])"))
    pg.evaluate("document.getElementById('identify-results').scrollIntoView()"); pg.wait_for_timeout(300); pg.screenshot(path=os.path.join(tempfile.gettempdir(), "photo_links.png"))
    b.close()
