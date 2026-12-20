"""Check the built pages locally and save the narrow and desktop views for review."""

import argparse
import functools
import json
import pathlib
import subprocess
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import expect, sync_playwright

from metadata_check import Head, app_locales, check as check_metadata, check_app_head


class LocalFiles(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_):
        pass


class PreviewServer(ThreadingHTTPServer):
    request_queue_size = 64


def check_fit(page):
    page.wait_for_load_state("load")
    # The site's policy blocks string-based wait predicates. A load event includes all linked stylesheets.
    assert page.evaluate("Array.from(document.querySelectorAll('link[rel=stylesheet]')).every(link => link.sheet)")
    problems = page.evaluate("""() => {
      const issues = [];
      if (document.documentElement.scrollWidth > innerWidth) issues.push('horizontal scroll');
      for (const control of document.querySelectorAll('a,button,summary')) {
        if (!control.getClientRects().length || control.closest('details:not([open]) p')) continue;
        const {left, right, width, height} = control.getBoundingClientRect();
        if (height < 44 || width < 44 || left < -1 || right > innerWidth + 1 ||
            control.scrollWidth > control.clientWidth + 1 || control.scrollHeight > control.clientHeight + 1)
          issues.push([control.textContent.trim(), left, right, width, height]);
      }
      return issues;
    }""")
    assert not problems, (page.url, page.viewport_size, problems)


def release_config():
    script = "import {release} from './site/js/release-config.js'; console.log(JSON.stringify(release))"
    landing = pathlib.Path(__file__).resolve().parents[1]
    return json.loads(subprocess.check_output(["node", "--input-type=module", "-e", script], cwd=landing))


def check_source_links(page, release):
    if not release["published"]:
        expect(page.locator(".fork-link,.source-link")).to_have_count(0)
        return
    for selector, suffix in [(".source-link", ""), (".fork-link", "/fork")]:
        link = page.locator(selector)
        expect(link).to_be_visible()
        expect(link).to_have_attribute("href", release["source"] + suffix)
        expect(link).to_have_attribute("rel", "noreferrer")


def run(browser, origin, out, release):
    with browser.new_context(device_scale_factor=2) as context:
        # Keep this local review out of the site's analytics.
        context.route("**/*", lambda route: route.continue_() if route.request.url.startswith(origin + "/")
                      else route.abort())
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        locales = pathlib.Path(__file__).resolve().parents[1] / "locales"
        paths = {file.stem: "/info/" if file.stem == "es" else f"/{file.stem}/info/" for file in locales.glob("*.json")}
        views = [(320, 568, "light"), (568, 320, "dark")]
        views.extend((w, h, scheme) for w, h in [(390, 844), (820, 1180), (1440, 900)] for scheme in ["light", "dark"])
        for width, height, theme in views:
            page.set_viewport_size({"width": width, "height": height})
            page.emulate_media(color_scheme=theme)
            for lang, path in paths.items():
                other_code = "en" if lang == "es" else "es"
                other = paths[other_code]
                language_link = page.locator(f'[data-language][lang="{other_code}"]')
                prefix = f"{lang}-{theme}-{width}"
                page.goto(origin + path)
                expect(page.locator("#tab-browser")).to_have_attribute("aria-selected", "true")
                expect(page.locator(".brand-logo img.full-logo")).to_be_visible()
                expect(page.locator(".watch-action")).to_have_attribute("href", "/")
                check_source_links(page, release)
                page.locator(".phone-screen").evaluate("image => {image.loading = 'eager'; return image.decode()}")
                check_fit(page)
                def capture(section):
                    if width in (390, 820, 1440):
                        page.locator(".made-in img").evaluate("image => {image.loading = 'eager'; return image.decode()}")
                        page.locator(".brand-logo .full-logo").evaluate("image => image.decode()")
                        page.screenshot(path=out / f"{prefix}-{section}.png", full_page=True,
                                        scale="css", animations="disabled")

                capture("home")
                page.locator("#tab-browser").focus()
                page.keyboard.press("End")
                expect(page.locator("#modelos")).to_be_visible()
                expect(page.locator(".country-list li")).to_have_count(5)
                expect(language_link).to_have_js_property("href", origin + other + "#modelos")
                check_fit(page)
                expect(page.locator("#tab-models")).to_be_focused()
                page.locator("#tab-models").blur()
                capture("countries")
                page.locator("#tab-models").focus()
                page.keyboard.press("ArrowLeft")
                expect(page.locator("#multivista")).to_be_visible()
                page.go_back()
                expect(page.locator("#modelos")).to_be_visible()
                language_link.click()
                expect(page.locator("#modelos")).to_be_visible()
                page.locator(f'[data-language][lang="{lang}"]').click()
                expect(page.locator("#tab-desktop")).to_have_attribute("role", "tab")
                page.locator("#tab-desktop").click()
                expect(page.locator("#escritorio")).to_be_visible()
                check_fit(page)
                if not release["downloads"]:
                    expect(page.locator('a[href$="downloads/"]')).to_have_count(0)
                    continue
                page.locator('#escritorio a[href$="downloads/"]').click()
                expect(page).to_have_url(origin + path.removesuffix("info/") + "downloads/")
                expect(language_link).to_have_attribute("href", other.removesuffix("info/") + "downloads/")
                expect(page.locator(".watch-action")).to_have_attribute("href", "/")
                expect(page.locator('a[href$="SHA256SUMS"]')).to_have_count(0)
                check_source_links(page, release)
                check_fit(page)
                capture("downloads")
        assert not errors, errors


def check_app_languages(browser, origin, site):
    languages = app_locales(site)
    if not languages:
        return
    # Exercise the release's language controls without installing the app during a site preview.
    with browser.new_context(service_workers="block", color_scheme="light") as context:
        context.route("**/*", lambda route: route.continue_() if route.request.url.startswith(origin + "/app/")
                      else route.abort())
        page = context.new_page()
        page.goto(origin + "/app/", wait_until="domcontentloaded")
        page.locator("html[data-started]").wait_for(state="attached")
        for locale in languages:
            page.locator(f'[data-language="{locale.stem}"]').first.evaluate("button => button.click()")
            head = Head(page.locator("head").evaluate("head => head.outerHTML"))
            dark = page.locator("html").get_attribute("data-theme") == "dark"
            assert head.meta["theme-color"] == ["#0d0d0d" if dark else "#fff8ec"]
            check_app_head(site, head, locale.stem)
            print("PASS /app/", locale.stem)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=pathlib.Path, required=True)
    parser.add_argument("--site", type=pathlib.Path, default=pathlib.Path(__file__).resolve().parents[1] / "dist")
    parser.add_argument("--browser", choices=["chrome", "webkit", "firefox"], default="chrome")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    assert (args.site / "en/info/index.html").is_file(), "Build the landing first"
    check_metadata(args.site)
    release = release_config()
    for path in ["downloads/index.html", "en/downloads/index.html"]:
        assert (args.site / path).is_file() == release["downloads"], path
    with PreviewServer(("127.0.0.1", 0), functools.partial(LocalFiles, directory=args.site)) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as playwright:
                engine = playwright.chromium if args.browser == "chrome" else getattr(playwright, args.browser)
                with engine.launch(channel="chrome" if args.browser == "chrome" else None) as browser:
                    origin = f"http://127.0.0.1:{server.server_port}"
                    run(browser, origin, args.out, release)
                    check_app_languages(browser, origin, args.site)
        finally:
            server.shutdown()
    print("RESULT: PASS")


if __name__ == "__main__":
    main()
