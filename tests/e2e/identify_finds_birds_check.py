"""«Foto» finds the bird in a photo.

1. Hold the background download of «Afinado» until the first photo's look has started. A new install must keep
   «Rápido» selected. With an explicit «Afinado» preference, the downloaded finder may take over during the look.
   The photo must still be named in either case.
2. With --distances: house sparrows at several distances, with the built-in finder watching and «Afinado» on the
   device. Each photo is a CC0 or CC BY sparrow photo composited small into a 4032x3024 frame
   (tests/fixtures/sparrow_distances.py); the first card must name the sparrow in at least MIN_NAMED of the photos of
   each size band. The built-in finder alone named 2 of 89 photos under 16 % of the width.

Chrome headless. Prints PASS or FAIL per check and a RESULT line (exit status 1 on a failure).
usage: identify_finds_birds_check.py --url <the app> --photo <a photo with one bird> [--distances DIR]
"""
import argparse
import json
import os
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "lib"))
from check_verdicts import check, finish  # noqa: E402

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", required=True)
ap.add_argument("--photo", required=True)
ap.add_argument("--distances", help="the folder tests/fixtures/sparrow_distances.py wrote (its index.json)")
A = ap.parse_args()

TUNED_FILE = "**/models/buscador/deim-n-480-afinado-q150.onnx*"
# The share of each band's photos whose first card must name the sparrow (measured: 51/55 and 33/46).
MIN_NAMED = {"near (7-16 %)": 0.8, "far (3.5-5 %)": 0.6}
SETTLED = """() => { const status = document.getElementById('identify-status').textContent,
  cards = document.querySelectorAll('#identify-results .identify-result').length;
  return /No encontré|No pude/.test(status) || (/Encontré/.test(status) && cards > 0); }"""
RESULT = """() => ({ status: document.getElementById('identify-status').textContent.trim(),
  names: [...document.querySelectorAll('#identify-results .result-scientific')].map(element => element.textContent) })"""


def new_page(browser, settings=None):
    context = browser.new_context(viewport={"width": 390, "height": 844}, locale="es-AR")
    page = context.new_page()
    script = "localStorage.setItem('pajaritos-tour','1');"
    if settings:
        script += f"localStorage.setItem('pajaritos-settings', JSON.stringify({json.dumps(settings)}));"
    page.add_init_script(script)
    return context, page


def identify(page, photo):
    page.set_input_files("#identify-file", photo)
    page.wait_for_timeout(200)
    page.wait_for_function(SETTLED, timeout=180000, polling=100)
    return page.evaluate(RESULT)


def open_downloaded_review(page):
    # Settings builds its detector rows only after its first visit.
    page.click("#tab-settings")
    page.click("#settings-tab-species")
    if not page.locator("#finder-advanced").evaluate("node => node.open"):
        page.click("#finder-advanced > summary")
    page.wait_for_selector('.finder-option[data-id="tuned"] [data-action=delete]', timeout=180000)


def first_photo_during_download(browser, chosen):
    context, page = new_page(browser, {"finderId": chosen} if chosen == "tuned" else None)
    held = []
    context.route(TUNED_FILE, lambda route: held.append(route))
    page.goto(A.url, wait_until="load")
    page.click("#tab-identify")
    page.set_input_files("#identify-file", A.photo)
    page.wait_for_function("() => /Buscando/.test(document.getElementById('identify-status').textContent)", timeout=60000)
    for _ in range(300):
        if held:
            break
        page.wait_for_timeout(100)
    page.wait_for_timeout(400)
    for route in held:
        route.continue_()
    page.wait_for_function(SETTLED, timeout=180000, polling=100)
    result = page.evaluate(RESULT)
    open_downloaded_review(page)
    selected = page.input_value("#setting-finder-id")
    checked = page.locator(f'#finder-list [data-id="{chosen}"] input').is_checked()
    context.close()
    name = "first_photo_during_finder_takeover" if chosen == "tuned" else "first_photo_during_review_download"
    check(name, len(held) == 1 and bool(result["names"]) and checked and selected == chosen,
          f"downloads held: {len(held)} · selection: {selected} · {result['status']} · {result['names']}")


def sparrows_at_distances(browser):
    index = json.loads(Path(A.distances, "index.json").read_text())
    context, page = new_page(browser, {"finderId": "basic"})
    page.goto(A.url, wait_until="load")
    open_downloaded_review(page)
    watching_finder = page.input_value("#setting-finder-id")
    check("built_in_finder_watches", watching_finder == "basic" and page.locator(
        '#finder-list [data-id="basic"] input').is_checked(), f"finder setting {watching_finder}")
    page.click("#tab-identify")
    bands = {band: [0, 0] for band in MIN_NAMED}
    for entry in index:
        band = "near (7-16 %)" if 0.07 <= entry["fraction"] <= 0.16 else "far (3.5-5 %)" if entry["fraction"] < 0.07 else None
        if not band:
            continue
        result = identify(page, os.path.join(A.distances, entry["file"]))
        named = result["names"][:1] == ["Passer domesticus"]
        bands[band][0] += named
        bands[band][1] += 1
        print(f"  {entry['file']} ({entry['fraction'] * 100:.1f} %): {result['status']} {result['names'][:2]}", flush=True)
    context.close()
    for band, (named, total) in bands.items():
        check(f"sparrows_{band.split()[0]}", total and named >= MIN_NAMED[band] * total,
              f"{band}: the sparrow named first in {named}/{total} (needs {MIN_NAMED[band]:.0%})")


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True, channel="chrome", args=["--enable-unsafe-swiftshader"])
    try:
        first_photo_during_download(browser, "basic")
        first_photo_during_download(browser, "tuned")
        if A.distances:
            sparrows_at_distances(browser)
    finally:
        browser.close()
sys.exit(finish())
