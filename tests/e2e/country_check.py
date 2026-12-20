"""Check the two flag menus, local and world lists offline, country changes and the saved visit filters."""

import argparse
import json
import pathlib
import re
import sys
import time
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))
from watch_boot_profile import open_context


def wait_for_control(page):
    # Playwright's string predicate uses eval, which the release site's policy blocks.
    deadline = time.monotonic() + 120
    while not page.evaluate("!!navigator.serviceWorker.controller"):
        assert time.monotonic() < deadline, "the installed app never took control"
        page.wait_for_timeout(100)


def wait_for_package(page, app, base):
    metadata = json.loads((app / f"models/{base}.json").read_text())
    files = [f"models/{base}" + suffix for suffix in [".versions.json", ".json", ".LICENSE.txt"]]
    files.append("models/" + metadata["file"])
    deadline = time.monotonic() + 120
    # wait_for_function accepts the Promise itself as truthy. Poll the resolved cache entries before going offline.
    while True:
        missing = page.evaluate("""async paths => {
          const entries = await Promise.all(paths.map(path => caches.match(path)));
          return paths.filter((_, index) => !entries[index]);
        }""", files)
        if not missing:
            return metadata
        assert time.monotonic() < deadline, missing
        page.wait_for_timeout(100)


def check_device(browser, url, zone, locale, country, package, *, entry):
    # A clean document lets the browser supply both real Intl values without a second app installation.
    with browser.new_context(locale=locale, timezone_id=zone) as context:
        page = context.new_page()
        page.route(url, lambda route: route.fulfill(content_type="text/html", body="<!doctype html>"))
        page.goto(url)
        actual = page.evaluate("""async entry => {
          const base = new URL(entry, location.href);
          const {deviceCountry} = await import(new URL("country/detection.js", base).href);
          const {regionForCountry} = await import(new URL("species/regions.js", base).href);
          const code = deviceCountry();
          return [code, regionForCountry(code)?.id || null];
        }""", entry)
        assert actual == [country, package], (zone, locale, actual)


def open_appearance(page):
    page.locator("#tab-settings").tap()
    tab = page.locator("#settings-tab-appearance")
    if tab.get_attribute("aria-selected") != "true":
        tab.tap()


# A previous release may still use these URLs. Fresh phones must not download them.
LEGACY_WORLD_SCRIPTS = (
    "lib/tf-tflite.min.js", "lib/tf-tflite-single.min.js",
    "lib/tflite_web_api_cc.js", "lib/tflite_web_api_cc_simd.js",
)


def wait_for_world(page, app):
    manifest = (app / "sw.js").read_text().split("const WORLD = [", 1)[1].split("];", 1)[0]
    files = [path for path in re.findall(r'\[\s*"([^"]+)"', manifest) if path not in LEGACY_WORLD_SCRIPTS]
    assert "models/aves.tflite" in files
    deadline = time.monotonic() + 120
    while True:
        missing = page.evaluate("""async paths => {
          const saved = await Promise.all(paths.map(path => caches.match(path)));
          return paths.filter((_, i) => !saved[i]);
        }""", files)
        if not missing:
            return
        assert time.monotonic() < deadline, missing
        page.wait_for_timeout(100)


def check_world(context, app, url):
    # A fresh installation in Brazil must find the fixture bird without borrowing another country's model.
    requests, errors = [], []
    context.on("request", lambda request: requests.append(urlsplit(request.url).path))
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url, wait_until="domcontentloaded")
    page.wait_for_selector("html[data-started]", state="attached")
    wait_for_control(page)
    wait_for_world(page, app)
    for offline in (False, True):
        if offline:
            context.set_offline(True)
            page.reload(wait_until="domcontentloaded")
            page.wait_for_selector("html[data-started]", state="attached")
        page.locator("#watch-toggle").tap()
        expect(page.locator("#finder-status")).to_contain_text("lista mundial", timeout=90_000)
        classification = page.evaluate("""async () => {
          const {speciesModel} = await watchBoot.importModule('species/species-model.js');
          const probabilities = await speciesModel.probs();
          return [speciesModel.kind, probabilities.length === speciesModel.labels.length,
            probabilities.some(value => value > 0)];
        }""")
        assert classification == ["tflite", True, True], classification
        # Ask the active finder for a real detection, independently of the status message.
        result = page.evaluate("""async () => {
          const {finder} = await watchBoot.importModule('finder/finder.js');
          const image = new Image();
          image.src = 'img/examples/rufous-hornero-573966082.webp';
          await image.decode();
          const boxes = await finder.detect(image, 10, 0.3);
          return [finder.id, boxes.some(box => box.class === 'bird')];
        }""")
        assert result == ["basic", True], result
        page.locator("#watch-toggle").tap()
    assert any(path.endswith("/models/aves.tflite") for path in requests)
    assert not [path for path in requests if re.search(r"/models/(birds_ar|bird-species-)", path)]
    assert not errors, errors


def check_controls(page, selector, language, out, view):
    picker = page.locator(selector)
    picker.evaluate("el => el.scrollIntoView({block: 'center', behavior: 'instant'})")
    expect(picker.locator("button")).to_have_text(["Español", "English", "日本語"])
    expect(picker.locator("button[aria-pressed=true]")).to_have_attribute("lang", language)
    expect(picker.locator(".country-picker svg")).to_be_visible()
    expect(picker.locator("select")).to_have_accessible_name(re.compile("日本" if language == "ja" else "Jap"))
    # Let the tour move to its final position after the viewport or language changes.
    picker.evaluate("async el => { await Promise.all(el.getAnimations({subtree:true}).filter(a => "
                    "a.effect.getTiming().iterations === 1).map(a => a.finished.catch(() => {}))) }")
    rects = picker.evaluate("""picker => [...picker.querySelectorAll('button, select')].map(control => {
      const {top, left, right, width, height} = control.getBoundingClientRect();
      const clipped = control.tagName === 'BUTTON' &&
        (control.scrollWidth > control.clientWidth + 1 || control.scrollHeight > control.clientHeight + 1);
      return {top, left, right, width, height, clipped};
    })""")
    assert len(rects) == 4, rects
    assert all(r["width"] >= 44 and r["height"] >= 44 and not r["clipped"] for r in rects), rects
    assert all(0 <= r["left"] < r["right"] <= page.viewport_size["width"] for r in rects), rects
    assert all(abs(r["top"] - rects[0]["top"]) < 4 for r in rects), rects
    assert all(left["right"] < right["left"] for left, right in zip(rects, rects[1:])), rects
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    # A mobile viewport rotation can update layout before Chrome has painted the new surface.
    page.evaluate("""async () => {
      await document.fonts.ready;
      for (let paint = 0; paint < 4; paint++) await new Promise(requestAnimationFrame);
    }""")
    page.screenshot(path=out / f"{view}-{language}.png", animations="disabled")


def check_pending(page):
    # A first visit may have no species or no confirmation. Only the confirmed list offers species filters.
    page.evaluate("""async () => {
      const {visits, visitsLoadPromise} = await watchBoot.importModule('storage/visit-store.js');
      await visitsLoadPromise;
      if (visits.length) throw Error('Expected an empty profile');
      const now = Date.now();
      const first = {id: now, recordedAt: now, durationSeconds: 4, maxBirds: 1, unconfirmed: true,
                     thumb: 'img/empty-visits.webp'};
      visits.push(first, {...first, id: now-5000, recordedAt: now-5000, species: {es: 'Benteveo', sure: true}});
    }""")
    page.locator("#tab-visits").tap()
    cards = page.locator("#visit-list .visit-card:visible")
    review = page.locator("#filter-unconfirmed")
    expect(review).to_have_attribute("aria-pressed", "true")
    expect(cards).to_have_count(2)
    expect(cards.filter(has_text="Benteveo")).to_have_count(1)
    # Keep both pending rows around a confirmed bird whose name is different.
    page.evaluate("""async () => {
      const {visits} = await watchBoot.importModule('storage/visit-store.js');
      const {renderVisitsNow} = await watchBoot.importModule('screens/visits-list.js');
      const now = Date.now();
      visits.push({id: now, recordedAt: now, durationSeconds: 4, maxBirds: 1, countedAt: now, saved: true,
                   thumb: 'img/empty-visits.webp', species: {es: 'Chingolo', sure: true}});
      renderVisitsNow();
    }""")
    for pending in (False, True):
        page.locator("#visit-filters").tap()
        review.tap()
        expect(review).to_have_attribute("aria-pressed", str(pending).lower())
        expect(cards).to_have_count(2 if pending else 1)
        expect(cards.filter(has_text="Benteveo" if pending else "Chingolo")).to_have_count(1)
    page.evaluate("""async () => {
      const {visits} = await watchBoot.importModule('storage/visit-store.js');
      const {renderVisitsNow} = await watchBoot.importModule('screens/visits-list.js');
      visits.length = 0;
      renderVisitsNow();
    }""")


def check_guide(page, out):
    # Two regional lists share a Spanish name for different owls. Keep synthetic visits in this page's memory.
    page.evaluate("""async () => {
      const {visits, visitsLoadPromise} = await watchBoot.importModule('storage/visit-store.js');
      await visitsLoadPromise;
      const rows = [['Tyto furcata', 'American Barn Owl'], ['Tyto alba', 'Western Barn Owl']];
      rows.forEach(([sci, en], index) => {
        const recordedAt = Date.now() - (index + 1) * 90000;
        visits.push({id: recordedAt, recordedAt, durationSeconds: 4, maxBirds: 1, countedAt: Date.now(),
          thumb: 'img/empty-visits.webp', species: {sci, en, es: 'Lechuza de campanario', sure: true}, saved: true});
      });
    }""")
    page.locator("#tab-species").tap()
    seen = page.locator("#guide-seen .guide-tile")
    expect(seen).to_have_count(2, timeout=15000)
    page.screenshot(path=out / "owls.png", animations="disabled")
    for scientific in ["Tyto furcata", "Tyto alba"]:
        seen.filter(has_text=scientific).tap()
        cards = page.locator("#visit-list .visit-card")
        expect(cards).to_have_count(1)
        expect(cards.locator(".species-name i")).to_have_text(scientific)
        expect(page.locator("#species-chips .is-on")).to_contain_text(" · 1")
        page.locator("#tab-species").tap()
    expect(page.locator("#guide-missing-count")).not_to_have_text(re.compile(r".*[0-9].*"))
    page.locator("#tab-visits").tap()
    page.locator("#visit-filters").tap()
    page.locator("#species-chips [data-species=all]").tap()
    search = page.locator("#species-filter-search")
    matches = page.locator("#species-chips button:not([data-species=all]):visible")
    search.fill("lechUza")
    expect(matches).to_have_count(2)
    search.fill("tyto alba")
    expect(matches).to_have_count(1)
    search.fill("")
    for scientific in ("Tyto alba", "Tyto furcata"):
        chip = page.locator("#species-chips button").filter(has_text=scientific)
        expect(chip).to_have_text(f"Lechuza de campanario · {scientific} · 1")
        assert chip.evaluate("""b => b.scrollWidth <= b.clientWidth + 1 && b.scrollHeight <= b.clientHeight + 1
          && b.getBoundingClientRect().right <= innerWidth && b.getBoundingClientRect().left >= 0""")
        chip.tap()
        page.locator("#filter-apply").tap()
        expect(page.locator("#visit-list .visit-card .species-name i")).to_have_text(scientific)
        page.locator("#visit-filters").tap()
    page.screenshot(path=out / "owl-chips.png", animations="disabled")
    page.locator("#filter-apply").tap()
    page.locator("#tab-settings").tap()
    page.locator("#show-stats").tap()
    ranking = page.locator("#stats-ranking .stats-bird")
    expect(ranking).to_have_count(2)
    ranking.first.scroll_into_view_if_needed()
    assert ranking.evaluate_all("""rows => rows.every(row => {
      const [, name, count] = row.children;
      return name.scrollWidth <= name.clientWidth + 1 && row.scrollWidth <= row.clientWidth + 1 &&
        name.getBoundingClientRect().right <= count.getBoundingClientRect().left &&
        row.getBoundingClientRect().right <= innerWidth;
    })""")
    expect(ranking.first).to_have_accessible_name(re.compile(r"Lechuza de campanario · Tyto"))
    page.screenshot(path=out / "owl-stats.png", animations="disabled")
    for scientific in ("Tyto alba", "Tyto furcata"):
        ranking.filter(has_text=scientific).tap()
        expect(page.locator("#visit-list .visit-card .species-name i")).to_have_text(scientific)
        page.locator("#tab-settings").tap()
        page.locator("#show-stats").tap()
    page.locator("#show-settings").tap()
    open_appearance(page)
    menu = page.locator("#language-card select")
    for code in ("BR", "AR"):
        menu.select_option(code)
        page.locator("#tab-species").tap()
        expect(seen).to_have_count(2)
        expect(page.locator("#guide-explore")).to_be_visible()
        expect(page.locator("#guide-missing-count")).not_to_have_text(re.compile(r".*[0-9].*"))
        for scientific in ("Tyto furcata", "Tyto alba"):
            seen.filter(has_text=scientific).tap()
            expect(page.locator("#visit-list .visit-card .species-name i")).to_have_text(scientific)
            page.locator("#tab-species").tap()
        open_appearance(page)
    page.evaluate("""async () => {
      const {visits} = await watchBoot.importModule('storage/visit-store.js');
      const rows = [['Daptrius chimango', 'Chimango Caracara', 'Chimango'],
        ['Columba livia domestica', 'Feral Pigeon', 'Paloma doméstica']];
      for (const [i,[sci,en,es]] of rows.entries()) {
        const recordedAt=Date.now() - (3+i)*90000;
        visits.push({id:recordedAt,recordedAt,durationSeconds:5,maxBirds:1,saved:true,thumb:'img/empty-visits.webp',species:{sci,en,es,sure:true}});
      }
    }""")
    page.locator("#tab-species").tap()
    expect(seen).to_have_count(4)
    for canonical, saved in [("Milvago chimango", "Daptrius chimango"), ("Columba livia", "Columba livia domestica")]:
        seen.filter(has_text=canonical).tap()
        expect(page.locator("#visit-list .visit-card")).to_have_count(1)
        expect(page.locator("#visit-list .visit-card .species-name i")).to_have_text(saved)
        page.screenshot(path=out / ("visit-" + canonical.split()[0].lower() + ".png"), animations="disabled")
        page.locator("#tab-species").tap()

    # In Argentina, a switch of classifier does not replace the national album.
    page.locator("#tab-settings").tap()
    page.locator("#settings-tab-species").tap()
    page.locator("#setting-species-model-id").select_option("aiy")
    expect(page.locator("#country-notice")).to_contain_text("Argentina · usa la lista mundial")
    page.locator("#tab-species").tap()
    expect(seen.filter(has_text="Milvago chimango")).to_have_count(1)
    check_synonyms(page, out)


def check_synonyms(page, out):
    # Simulate a family with older history and both scientific names of a bird in their saved clips.
    page.evaluate("""async () => {
      const {visits} = await watchBoot.importModule('storage/visit-store.js');
      const {HISTORY_KEY} = await watchBoot.importModule('storage/local-storage.js');
      const {historyRow} = await watchBoot.importModule('visits/history.js');
      const rows = [['Columba livia','Rock Pigeon','Paloma Doméstica'],
        ['Nannopterum brasilianum','Neotropic Cormorant','Biguá'],
        ['Phalacrocorax brasilianus','Neotropic Cormorant','Biguá']];
      rows.forEach(([sci,en,es],i) => {
        const recordedAt=Date.now() - (5+i)*90000;
        visits.push({id:recordedAt,recordedAt,durationSeconds:5,maxBirds:1,saved:true,
          thumb:'img/empty-visits.webp',species:{sci,en,es,sure:true}});
      });
      const previous=[Date.now()-900000,2,['Paloma doméstica'],null,1];
      localStorage.setItem(HISTORY_KEY,JSON.stringify([...visits.map(historyRow),previous]));
    }""")
    page.locator("#tab-visits").tap()
    page.locator("#visit-filters").tap()
    page.locator("#species-chips [data-species=all]").tap()
    for name in ("Biguá", "Paloma doméstica"):
        chip = page.locator("#species-chips button").filter(has_text=name)
        expect(chip).to_have_count(1)
        expect(chip).to_have_text(re.compile(f"^{name} · 2$", re.I))
        chip.tap()
        page.locator("#filter-apply").tap()
        expect(page.locator("#visit-list .visit-card")).to_have_count(2)
        page.locator("#visit-filters").tap()
    page.locator("#filter-apply").tap()
    page.locator("#tab-settings").tap()
    page.locator("#show-stats").tap()
    ranking = page.locator("#stats-ranking .stats-bird")
    expect(ranking).to_have_count(5)
    for name, total in (("Paloma doméstica", 3), ("Biguá", 2)):
        row = ranking.filter(has_text=name)
        expect(row).to_have_count(1)
        expect(row.locator("b")).to_have_text(str(total))
        row.tap()
        expect(page.locator("#visit-list .visit-card")).to_have_count(2)
        page.locator("#tab-settings").tap()
        page.locator("#show-stats").tap()
    ranking.first.evaluate("el => el.parentElement.scrollIntoView({block:'center',behavior:'instant'})")
    page.screenshot(path=out / "synonym-stats.png", animations="disabled")


def run(context, app, url, out):
    requests, errors = [], []
    context.on("request", lambda request: requests.append(urlsplit(request.url).path))
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_viewport_size({"width": 320, "height": 568})
    page.goto(url, wait_until="domcontentloaded")
    page.wait_for_selector("html[data-started]", state="attached")
    wait_for_control(page)
    page.locator("#help").tap()
    menu = page.locator("#tour-languages select")
    expect(menu).to_have_value("")
    expect(menu.locator("option:checked")).to_contain_text("Japón")
    check_controls(page, "#tour-languages", "es", out, "tour")
    page.locator("#tour-languages [data-language=ja]").tap()
    check_controls(page, "#tour-languages", "ja", out, "tour")
    expect(menu).to_have_value("")
    expect(menu.locator("option:checked")).to_contain_text("日本")
    page.locator("#tour-languages [data-language=en]").tap()
    check_controls(page, "#tour-languages", "en", out, "tour")
    menu.select_option("JP")
    page.locator("#tour-skip").tap()
    open_appearance(page)
    menu = page.locator("#language-card select")
    expect(menu).to_have_value("JP")
    expect(page.locator("#argentina-filter-row")).to_be_hidden()
    expect(page.locator("#species-model-row")).to_have_js_property("hidden", False)
    page.emulate_media(color_scheme="dark")
    page.locator("#setting-theme").select_option("dark")
    check_controls(page, "#language-card .language-picker", "en", out, "settings-dark")
    page.locator("#language-card [data-language=ja]").tap()
    check_controls(page, "#language-card .language-picker", "ja", out, "settings-dark")
    expect(menu).to_have_value("JP")
    page.locator("#language-card [data-language=es]").tap()
    page.set_viewport_size({"width": 568, "height": 320})
    check_controls(page, "#language-card .language-picker", "es", out, "settings-wide")
    page.set_viewport_size({"width": 320, "height": 568})
    page.emulate_media(color_scheme="light")
    page.locator("#setting-theme").select_option("light")
    check_controls(page, "#language-card .language-picker", "es", out, "settings-light")

    metadata = wait_for_package(page, app, "bird-species-jp")
    assert any(path.endswith("/models/" + metadata["file"]) for path in requests), requests
    foreign = re.compile(r"/models/(birds_ar|bird-species-(us|uk)|aves\.)")
    assert not [path for path in requests if foreign.search(path)]
    context.set_offline(True)
    page.reload(wait_until="domcontentloaded")
    page.wait_for_selector("html[data-started]", state="attached")
    open_appearance(page)
    expect(menu).to_have_value("JP")
    expect(page.locator("#country-notice")).to_contain_text("Japón")
    result = page.evaluate("""async () => {
      const {loadSpeciesModel} = await watchBoot.importModule('species/species-model.js');
      const model = await loadSpeciesModel();
      const probs = await model.probs();
      return [model.region.id, model.file, model.labels.length, model.obs.length,
              probs.length, probs.reduce((sum, value) => sum + value, 0)];
    }""")
    count = len(metadata["labels"])
    assert result[:-1] == ["bird-species-jp", metadata["file"], count, count, count], result
    assert abs(result[-1] - 1) < 0.001, result
    page.locator("#language-card [data-language=ja]").tap()
    page.reload(wait_until="domcontentloaded")
    page.wait_for_selector("html[data-started]", state="attached")
    expect(page.locator("html")).to_have_attribute("lang", "ja-JP")
    open_appearance(page)
    expect(menu).to_have_value("JP")
    check_controls(page, "#language-card .language-picker", "ja", out, "settings-offline")
    page.locator("#language-card [data-language=es]").tap()
    menu.select_option("BR")
    expect(page.locator("#country-notice")).to_contain_text("Brasil · usa la lista mundial")
    page.locator("#language-card [data-language=en]").tap()
    expect(page.locator("#country-notice")).to_contain_text("Brazil")
    page.locator("#language-card [data-language=es]").tap()
    expect(page.locator("#country-retry")).to_be_visible(timeout=15_000)
    page.locator("#language-card").evaluate("el => el.scrollIntoView({block: 'center', behavior: 'instant'})")
    page.screenshot(path=out / "settings-brazil-offline.png", animations="disabled")
    assert page.evaluate("""async () => !(await watchBoot.importModule('species/species-model.js')).speciesModel""")
    menu.select_option("US")
    expect(page.locator("#country-retry")).to_be_visible(timeout=15_000)
    menu.select_option("")
    expect(page.locator("#country-retry")).to_be_hidden()
    expect(page.locator("#country-notice")).to_contain_text("Japón")
    assert page.evaluate("JSON.parse(localStorage.getItem('pajaritos-settings')).country") == ""
    context.set_offline(False)
    for code, label, package in [("IE", "Irlanda", "bird-species-uk"), ("GB", "Reino Unido", "bird-species-uk"),
                                 ("US", "Estados Unidos", "bird-species-us"), ("AR", "Argentina", "birds_ar")]:
        menu.select_option(code)
        expect(page.locator("#country-notice")).to_contain_text(label)
        expect(page.locator("#argentina-filter-row")).to_have_js_property("hidden", code != "AR")
        expect(page.locator("#species-model-row")).to_have_js_property("hidden", False)
        wait_for_package(page, app, package)
        page.locator("#language-card").evaluate("el => el.scrollIntoView({block: 'center', behavior: 'instant'})")
        page.screenshot(path=out / f"settings-{code.lower()}.png", animations="disabled")
    uk = [path for path in requests if path.endswith(".onnx") and "/bird-species-uk-" in path]
    assert len(uk) == 1, uk
    for code, country, source, package in [
            ("UY", "Uruguay", "Argentina", "birds_ar"), ("PY", "Paraguay", "Argentina", "birds_ar"),
            ("CL", "Chile", "Argentina", "birds_ar"), ("CA", "Canadá", "Estados Unidos", "bird-species-us")]:
        menu.select_option(code)
        expect(page.locator("#country-notice")).to_contain_text(f"{country} · usa la lista de {source}")
        expect(page.locator("#regional-list-option")).to_have_text(f"Lista de {source}")
        wait_for_package(page, app, package)
        page.screenshot(path=out / f"settings-{code.lower()}.png", animations="disabled")
    menu.select_option("BR")
    wait_for_world(page, app)
    expect(page.locator("#country-problem")).to_be_hidden()
    page.locator("#language-card").evaluate("el => el.scrollIntoView({block: 'center', behavior: 'instant'})")
    page.screenshot(path=out / "settings-brazil.png", animations="disabled")
    context.set_offline(True)
    menu.select_option("IE")
    check_pending(page)
    check_guide(page, out)
    assert not errors, errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", required=True)
    parser.add_argument("--app", type=pathlib.Path, required=True)
    parser.add_argument("--out", type=pathlib.Path, required=True)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    photo = args.app / "img/examples/rufous-hornero-573966082.webp"
    entry = re.search(r'src="((?:v\d+(?:\.\d+)?/)?js/main\.js)"', (args.app / "index.html").read_text())[1]
    with sync_playwright() as playwright:
        with playwright.chromium.launch(channel="chrome", args=["--enable-gpu"]) as browser:
            for case in [
                ("America/Los_Angeles", "es-AR", "US", "bird-species-us"),
                ("Europe/London", "en-US", "GB", "bird-species-uk"),
                ("Asia/Tokyo", "ja-JP", "JP", "bird-species-jp"),
                ("Europe/London", "ja-JP", "GB", "bird-species-uk"),
                ("UTC", "en-IE", "IE", "bird-species-uk"),
                ("UTC", "es", "AR", "bird-species-ar"),
                ("America/Sao_Paulo", "en-US", "BR", None),
                ("America/Montevideo", "en-US", "UY", "bird-species-ar"),
                ("America/Santiago", "en-US", "CL", "bird-species-ar"),
                ("America/Asuncion", "en-US", "PY", "bird-species-ar"),
                ("America/Toronto", "es-AR", "CA", "bird-species-us"),
            ]:
                check_device(browser, args.url, *case, entry=entry)
            with open_context(browser, photo, timezone_id="Asia/Tokyo") as context:
                run(context, args.app, args.url, args.out)
            with open_context(browser, photo, timezone_id="America/Sao_Paulo") as context:
                check_world(context, args.app, args.url)
    print("RESULT: PASS")


if __name__ == "__main__":
    main()
