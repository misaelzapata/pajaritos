"""Name a bird with the world list on a new Brazilian phone and after choosing it in Argentina."""

import argparse
import pathlib
import re
import sys
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))
from watch_boot_profile import SOFTWARE_GL, open_context
from country_check import LEGACY_WORLD_SCRIPTS, wait_for_control, wait_for_package, wait_for_world


def check_headers(response):
    headers = response.headers
    policy = headers["content-security-policy"]
    scripts = next(rule.split() for rule in policy.split(";") if rule.strip().startswith("script-src "))
    assert "'self'" in scripts and "'wasm-unsafe-eval'" in scripts and "'unsafe-eval'" not in scripts, scripts
    assert headers["cross-origin-opener-policy"] == "same-origin"
    assert headers["cross-origin-embedder-policy"] == "require-corp"


def start_watch(page, status, expected):
    page.locator("#tab-watch").tap()
    page.locator("#watch-toggle").tap()
    expect(page.locator("#finder-status")).to_contain_text(status, timeout=90_000)
    name = page.evaluate("""async () => {
      const {speciesModel} = await watchBoot.importModule("species/species-model.js");
      return speciesModel.region?.id || speciesModel.kind;
    }""")
    assert name == expected, name
    page.locator("#watch-toggle").tap()


def name_photo(page, app):
    # Use the ordinary file input. The example gallery already knows its captions.
    tab = page.locator("#tab-identify")
    tab.tap()
    expect(tab).to_have_attribute("aria-selected", "true")
    page.set_input_files("#identify-file", app / "img/examples/great-kiskadee-188781851.webp")
    card = page.locator("#identify-results .identify-result:visible").first
    expect(card.locator(".result-scientific")).to_have_text("Pitangus sulphuratus", timeout=90_000)
    expect(card.locator(".result-name")).to_have_text("Benteveo común")
    expect(card.locator(".result-name")).to_be_visible()
    return card.locator(".result-name").inner_text()


def check_metal(page):
    renderer = page.evaluate("""() => {
      const gl = document.createElement("canvas").getContext("webgl2");
      return gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info").UNMASKED_RENDERER_WEBGL);
    }""")
    assert "Metal" in renderer and page.evaluate("tf.getBackend()") == "webgl", renderer
    print(renderer)


def check_phone(browser, args, country, zone):
    requests, errors = [], []
    with open_context(browser, args.photo, timezone_id=zone) as context:
        context.on("request", lambda request: requests.append(urlsplit(request.url).path))
        # Keep violations from the first page even after the offline reload.
        context.add_init_script("""document.addEventListener('securitypolicyviolation', event => {
          console.error('CSP violation', event.violatedDirective, event.blockedURI, event.sourceFile);
        });""")
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("console", lambda msg: errors.append(msg.text) if msg.text.startswith("CSP violation") else None)
        response = page.goto(args.url, wait_until="domcontentloaded")
        if args.release_headers:
            check_headers(response)
        page.wait_for_selector("html[data-started]", state="attached")
        wait_for_control(page)
        if country == "AR":
            wait_for_package(page, args.app, "birds_ar")
            start_watch(page, "Aves locales · Argentina", "bird-species-ar")
            world = (args.app / "sw.js").read_text().split("const WORLD = [", 1)[1].split("];", 1)[0]
            paths = re.findall(r'\[\s*"([^"]+)"', world)
            assert "models/aves.tflite" in paths
            assert not [path for path in requests if path.endswith(tuple("/" + item for item in paths))]
            assert page.evaluate("""async paths =>
                (await Promise.all(paths.map(path => caches.match(path)))).every(response => !response)""", paths)
            page.locator("#tab-settings").tap()
            page.locator("#settings-tab-species").tap()
            page.locator("#setting-species-model-id").select_option("aiy")
        wait_for_world(page, args.app)

        for state in ("online", "offline"):
            if state == "offline":
                context.set_offline(True)
                page.reload(wait_until="domcontentloaded")
                page.wait_for_selector("html[data-started]", state="attached")
                wait_for_control(page)
                page.locator("#tab-settings").tap()
                page.locator("#show-stats").tap()
                expect(page.locator("#stats-view")).to_be_visible()
            assert page.evaluate("navigator.onLine") == (state == "online")
            if args.release_headers:
                assert page.evaluate("crossOriginIsolated")
            current = page.evaluate("async () => (await watchBoot.importModule('country/selection.js')).currentCountry")
            assert current == country, current
            start_watch(page, "usa la lista mundial", "tflite")
            label = name_photo(page, args.app)
            assert page.evaluate("""async paths =>
                (await Promise.all(paths.map(path => caches.match(path)))).every(response => !response)""",
                                 LEGACY_WORLD_SCRIPTS)
            assert not errors, errors
            if args.metal:
                check_metal(page)
            if args.shots:
                page.screenshot(path=args.shots / f"{country}-{state}.png", animations="disabled")
            print(country, state, label, "Pitangus sulphuratus, zero policy violations", flush=True)

        assert any(path.endswith("/models/aves.tflite") for path in requests)
        assert any(path.endswith("/lib/tflite-v2/tf-tflite-single.min.js") for path in requests)
        legacy = tuple("/" + path for path in LEGACY_WORLD_SCRIPTS)
        assert not [path for path in requests if path.endswith(legacy)]
        if country == "BR":
            assert not [path for path in requests if re.search(r"/models/(birds_ar|bird-species-)", path)]
        assert not errors, errors


def check_upgrade(browser, args, previous):
    # Feed the real shared scripts of a previous installation to the new worker before opening the app.
    scripts = {name: (previous / name).read_text() for name in LEGACY_WORLD_SCRIPTS if (previous / name).is_file()}
    assert all(path in scripts for path in LEGACY_WORLD_SCRIPTS[1:])
    # Older phones retained the world description. The newer profile also remembered an explicit selection.
    recorded = "new Function(" not in scripts["lib/tflite_web_api_cc_simd.js"]
    country, zone = ("AR", "America/Argentina/Cordoba") if recorded else ("BR", "America/Sao_Paulo")
    errors, requests = [], []
    with open_context(browser, args.photo, timezone_id=zone) as context:
        context.add_init_script("""document.addEventListener('securitypolicyviolation', event => {
          console.error('CSP violation', event.violatedDirective, event.blockedURI, event.sourceFile);
        });""")
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("console", lambda msg: errors.append(msg.text) if msg.text.startswith("CSP violation") else None)
        page.route(args.url, lambda route: route.fulfill(content_type="text/html", body="<!doctype html>"), times=1)
        page.goto(args.url)
        empty = page.evaluate("""async ([scripts, recorded]) => {
          const shared = await caches.open("pajaritos-files");
          for (const [path, bytes] of Object.entries(scripts))
            await shared.put(path, new Response(bytes, {headers: {"Content-Type": "application/javascript"}}));
          await shared.addAll(["lib/tflite_web_api_cc.wasm", "lib/tflite_web_api_cc_simd.wasm", "models/aves.tflite"]);
          // Use an older cache number even when checking a candidate before its version bump.
          const old = await caches.open("pajaritos-v111");
          await old.add("models/aves.json");
          if (recorded) await shared.put(".selected-species-list", new Response("world"));
          localStorage.setItem("pajaritos-tour", "1");
          localStorage.setItem("pajaritos-settings", JSON.stringify({language: "es",
            country: recorded ? "AR" : "", speciesModelId: recorded ? "aiy" : "auto"}));
          return !(await caches.match("lib/tflite-v2/tflite_web_api_cc_simd.js"));
        }""", [scripts, recorded])
        assert empty
        context.on("request", lambda request: requests.append(urlsplit(request.url).path))
        page.evaluate("async () => { await navigator.serviceWorker.register('./sw.js'); }")
        wait_for_control(page)
        wait_for_world(page, args.app)
        assert page.evaluate("""async scripts => {
          const shared = await caches.open("pajaritos-files");
          for (const [path, bytes] of Object.entries(scripts))
            if (await (await shared.match(path)).text() !== bytes) return false;
          return true;
        }""", scripts)
        context.set_offline(True)
        response = page.reload(wait_until="domcontentloaded")
        if args.release_headers:
            check_headers(response)
            assert page.evaluate("crossOriginIsolated")
        page.wait_for_selector("html[data-started]", state="attached")
        assert not page.evaluate("navigator.onLine")
        assert page.evaluate("async () => (await watchBoot.importModule('country/selection.js')).currentCountry") == country
        start_watch(page, "usa la lista mundial", "tflite")
        label = name_photo(page, args.app)
        assert not errors, errors
        assert not [path for path in requests if path.endswith(tuple("/" + item for item in LEGACY_WORLD_SCRIPTS))]
        if args.metal:
            check_metal(page)
        if args.shots:
            page.screenshot(path=args.shots / f"{country}-upgraded.png", animations="disabled")
        print(country, "first launch offline after upgrade from", previous, label, "Pitangus sulphuratus", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", required=True)
    parser.add_argument("--app", type=pathlib.Path, required=True)
    parser.add_argument("--photo", type=pathlib.Path, required=True)
    parser.add_argument("--release-headers", action="store_true", help="Require the public script and isolation policies")
    parser.add_argument("--metal", action="store_true", help="Require the real Metal renderer in Chrome on macOS")
    parser.add_argument("--shots", type=pathlib.Path)
    parser.add_argument("--upgrade-from", type=pathlib.Path, action="append", default=[],
                        help="Also test an old app directory's cached world scripts on first offline launch")
    args = parser.parse_args()
    if args.shots:
        args.shots.mkdir(parents=True, exist_ok=True)
    flags = ["--enable-gpu", "--use-angle=metal"] if args.metal else SOFTWARE_GL
    with sync_playwright() as playwright:
        with playwright.chromium.launch(channel="chrome", args=flags) as browser:
            check_phone(browser, args, "BR", "America/Sao_Paulo")
            check_phone(browser, args, "AR", "America/Argentina/Cordoba")
            for previous in args.upgrade_from:
                check_upgrade(browser, args, previous)
    print("RESULT: PASS")


if __name__ == "__main__":
    main()
