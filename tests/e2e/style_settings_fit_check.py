"""Exercise the real public Settings screen with a local, read-only copy of the app.

Run on the Linux browser computer. The synthetic origin never reaches a network.
The test checks layouts without opening devices or activating destructive controls.
"""
import argparse
import json
import re
from pathlib import Path
import sys

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests/lib"))
from guarded_browser import BROWSERS, browser
from local_public_app import ORIGIN, local_copy

PANES = {
    "camera": "setting-camera-id setting-max-visit-seconds setting-record-sound setting-sharp-photos "
              "setting-slow-motion device-test-start setting-auto-save pick-folder",
    "species": "setting-name-species setting-argentina-only setting-species-model-id setting-finder-id finder-list "
               "finder-device finder-advice",
    "privacy": "setting-skip-pets setting-check-at-end ignored-spots-forget setting-keep-metadata",
    "appearance": "setting-theme setting-language look-calm look-glass setting-appearance setting-transparency setting-logo setting-footer "
                  "logo-classic logo-pixel logo-pole-1 logo-pole-2 logo-pole-3 logo-pole-4 setting-tall-pole footer-hills footer-plateau footer-auto footer-simple",
    "connection": "scan-computer-code phone-tools phone-computer-name disconnect-phone disconnect-error",
    "advanced": "setting-min-score setting-motion-sensitivity setting-start-delay-seconds setting-postroll-seconds "
                "setting-full-screen-while-watching setting-show-boxes setting-zone-only setting-near-miss-check "
                "clean-update delete-saved delete-all",
}
# Some controls only appear on supported phones, after choosing a folder, or after marking an area.
ALWAYS = {
    "appearance": "setting-theme look-calm look-glass logo-classic logo-pixel logo-pole-1 logo-pole-2 logo-pole-3 logo-pole-4 setting-tall-pole footer-hills footer-plateau footer-auto footer-simple",
    "camera": "setting-max-visit-seconds setting-record-sound device-test-start setting-auto-save",
    "species": "setting-name-species finder-list finder-device finder-advice",
    "privacy": "setting-skip-pets setting-check-at-end setting-keep-metadata",
    "connection": "scan-computer-code",
    "advanced": "setting-min-score setting-motion-sensitivity setting-postroll-seconds setting-start-delay-seconds "
                "setting-show-boxes setting-zone-only setting-near-miss-check clean-update delete-all",
}
SIZES = [(320, 568), (390, 844), (820, 1180), (1024, 768), (1376, 950)]


def check_styles(page):
    # A label tap, keyboard move and setting value must always select the same picture.
    page.locator("#settings-tab-appearance").click()
    for group, target, following in [("appearance", "calm", "glass"), ("logo", "pole-2", "pole-3"),
                                     ("footer", "hills", "plateau")]:
        name = f'input[name="camera-{group}"]'
        choice = page.locator(name + f'[value="{target}"]')
        choice.locator("..").locator(".look-sample, .brand-sample").click()
        expect(choice).to_be_checked()
        expect(page.locator("#setting-" + group)).to_have_value(target)
        choice.press("ArrowRight")
        expect(page.locator(name + ":checked")).to_have_count(1)
        expect(page.locator(name + ":checked")).to_have_value(following)
        expect(page.locator("#setting-" + group)).to_have_value(following)
        expect(page.locator("html")).to_have_attribute("data-" + group, following)
    tall = page.locator("#setting-tall-pole")
    initial = tall.is_checked()
    for value in [not initial, initial]:
        page.locator('label[for="setting-tall-pole"]').click()
        expect(tall).to_be_checked(checked=value)
        expect(page.locator("html")).to_have_attribute("data-pole-height", "tall" if value else "short")
        expect(page.locator("#logo-pole-3")).to_be_checked()


def check_transparency(page):
    """Only the material changes. The range stays usable and retains its value across appearance switches."""
    page.locator("#settings-tab-appearance").click()
    slider = page.locator("#setting-transparency")
    page.locator("#look-glass").check()
    expect(slider).to_be_visible()
    expect(slider).to_have_value("35")
    for key, percent in [("Home", 0), ("End", 50), ("ArrowLeft", 45)]:
        slider.press(key)
        expect(slider).to_have_value(str(percent))
        expect(slider).to_have_attribute("aria-valuetext", f"{percent}%")
        expect(page.locator("#transparency-value")).to_have_text(f"{percent}%")
        alpha = page.locator("#options-appearance").evaluate("""el => {
            const ctx = document.createElement("canvas").getContext("2d");
            ctx.fillStyle = getComputedStyle(el).backgroundColor;
            ctx.fillRect(0, 0, 1, 1);
            return ctx.getImageData(0, 0, 1, 1).data[3] / 255;
        }""")
        assert abs(alpha - (1 - percent / 100)) < .01, (key, percent, alpha)
        assert page.locator("#camera-view").evaluate('el => getComputedStyle(el).opacity === "1"')
    page.locator("#look-calm").check()
    expect(slider).to_be_hidden()
    page.locator("#look-glass").check()
    expect(slider).to_have_value("45")


def check_choices(pane, size):
    issues = pane.locator('input[type="radio"]').evaluate_all("""inputs => {
      const problems = [];
      for (const [name, count] of [["appearance",2],["logo",6],["footer",4]]) {
        const members = inputs.filter(input => input.name === "camera-" + name);
        if (members.length !== count || members.filter(item => item.checked).length !== 1) problems.push(name);
        for (const input of members) {
          const label = input.closest("label"), rect = label.getBoundingClientRect();
          if (!label.closest("fieldset")?.querySelector("legend") || rect.width < 44 || rect.height < 44)
            problems.push(input.id + " label");
          if (matchMedia("(forced-colors: none)").matches) {
            const ring = getComputedStyle(input, "::before"), target = input.getBoundingClientRect();
            if (target.width < 44 || target.height < 44 || getComputedStyle(input).boxShadow !== "none" ||
                ring.borderRadius !== "50%" || ring.width !== "20px" || ring.height !== "20px" ||
                ring.boxShadow.includes("inset") !== input.checked) problems.push(input.id + " ring");
          }
        }
      }
      return problems;
    }""")
    assert not issues, (size, issues)


def check_viewport(page, group, fit, size):
    pane = page.locator("#options-" + group)
    expect(pane).to_be_visible()
    expect(page.locator("#public-settings [role=tabpanel]:visible")).to_have_count(1)
    for name in PANES[group].split():
        expect(pane.locator("#" + name)).to_have_count(1)
    for name in ALWAYS[group].split():
        expect(pane.locator("#" + name)).to_be_visible()
    if group == "connection":
        assert pane.locator("#scan-computer-code").evaluate("""button => {
            const text = document.createRange();
            text.selectNodeContents(button);
            const label = text.getBoundingClientRect(), bounds = button.getBoundingClientRect();
            return label.left >= bounds.left + 4 && label.right <= bounds.right - 4;
        }"""), size
    if group == "appearance":
        check_choices(pane, size)
        if page.locator("#look-glass").is_checked():
            slider = pane.locator("#setting-transparency")
            expect(slider).to_be_visible()
            box = slider.bounding_box()
            assert box["height"] >= 44 and box["width"] >= 100, (size, box)
    issues = page.evaluate(fit)
    assert not issues, (group, size, issues)
    small = page.locator("#panel-settings button:visible").evaluate_all(
        """buttons => buttons.filter(button => {
          const rect = button.getBoundingClientRect();
          return rect.width < 43.9 || rect.height < 43.9;
        }).map(button => button.id || button.textContent.trim())"""
    )
    assert not small, (group, size, small)


def check_landscape_tabs(page):
    # Only emulate the space reserved for the camera. No capture or recording is requested.
    original = page.viewport_size
    camera = page.locator("#camera-view")
    tabs = page.locator("#settings-tabs")
    try:
        for width, height in [(568, 320), (680, 375), (744, 390), (844, 390), (915, 412)]:
            page.set_viewport_size({"width": width, "height": height})
            expect(tabs).to_have_attribute("aria-orientation", "horizontal")
            for watching in [False, True]:
                camera.evaluate("(el, on) => el.classList.toggle('is-watching', on)", watching)
                result = tabs.evaluate("""list => {
                  const buttons = [...list.querySelectorAll('[role=tab]')];
                  const rows = new Set(buttons.map(b => Math.round(b.getBoundingClientRect().top)));
                  const overflow = buttons.filter(b => {
                    const label = b.querySelector("span").getBoundingClientRect();
                    const box = b.getBoundingClientRect();
                    return label.left < box.left || label.right > box.right || b.scrollWidth > b.clientWidth + 1;
                  });
                  return {rows: rows.size, clipped: overflow.map(b => b.id)};
                }""")
                assert not result["clipped"], (width, watching, result)
                if width == 568 or width == 680 or (width == 844 and watching):
                    assert result["rows"] == 2, (width, watching, result)
                if width >= 844 and not watching:
                    assert result["rows"] == 1, (width, watching, result)
    finally:
        camera.evaluate("el => el.classList.remove('is-watching')")
        page.set_viewport_size(original)


def check_detectors(page, language):
    """Device advice must never switch the user's actual detector, start the camera or download a model."""
    page.locator("#settings-tab-species").click()
    choices = page.locator("#finder-list .finder-option")
    expect(choices).to_have_count(5)
    # Wait for the real automatic download before simulating a second pending request.
    page.wait_for_selector('#finder-others [data-id="tuned"] [data-action="delete"]',
                           state="attached", timeout=120000)
    first = choices.first
    fast, balanced = ("Rápido", "Equilibrado") if language.startswith("es") else ("Fast", "Balanced")
    expect(first).to_have_attribute("data-id", "basic")
    expect(first.locator("b")).to_have_text(fast)
    expect(first.locator("input")).to_be_checked()
    expect(page.locator("#finder-advice")).to_contain_text(fast)
    expect(page.locator("#finder-advice")).to_contain_text(balanced)
    expect(first.locator(".finder-pick")).to_be_visible()
    expect(page.locator("#finder-list .finder-pick")).to_have_count(1)
    first.locator("summary").click()
    expect(first.locator("details p")).to_contain_text("COCO-SSD")
    # The published page puts scripts in its own release directory.
    main = page.locator('script[type="module"][src$="js/main.js"]').evaluate("entry => entry.src")
    # A pending download must not let a second button start a device test.
    expect(page.locator("#finder-others")).to_be_hidden()
    page.evaluate("""async entry => {
        const {downloadProgress} = await import(new URL("./finder/catalog.js", entry).href);
        downloadProgress.tuned = 0.1;
    }""", main)
    page.locator("#finder-device").click()
    expect(page.locator("#finder-result")).not_to_be_empty()
    expect(page.locator("#options-species")).to_be_visible()
    page.evaluate("""async entry => {
        const {downloadProgress} = await import(new URL("./finder/catalog.js", entry).href);
        delete downloadProgress.tuned;
    }""", main)
    page.locator("#finder-advanced > summary").click()
    expect(page.locator("#finder-others")).to_be_visible()
    tuned = page.locator('#finder-others .finder-option[data-id="tuned"]')
    expect(tuned.locator("b")).to_have_text(balanced)
    tuned.locator("summary").click()
    expect(tuned.locator("details p")).to_contain_text("DEIM-N 480")
    expect(tuned.locator("details p")).to_contain_text("MB")
    assert page.evaluate("window.cameraRequests") == 0
    selected = page.locator("#setting-finder-id").input_value()
    page.evaluate("""async entry => {
        const {finderSpeeds} = await import(new URL("./finder/catalog.js", entry).href);
        const {renderFinderList} = await import(new URL("./screens/finder-list.js", entry).href);
        finderSpeeds.tuned = 1700;
        await renderFinderList();
    }""", main)
    page.locator("#settings-tab-species").click()
    expect(first).to_have_attribute("data-id", "basic")
    expect(first.locator(".finder-pick")).to_be_visible()
    expect(page.locator('[data-id="tuned"] .finder-pace')).to_be_visible()
    expect(page.locator("#setting-finder-id")).to_have_value(selected)
    page.evaluate("""async entry => {
        const {finderSpeeds} = await import(new URL("./finder/catalog.js", entry).href);
        const {renderFinderList} = await import(new URL("./screens/finder-list.js", entry).href);
        delete finderSpeeds.tuned;
        await renderFinderList();
    }""", main)
    expect(first).to_have_attribute("data-id", "basic")
    expect(first.locator("input")).to_be_checked()
    expect(page.locator("#setting-finder-id")).to_have_value(selected)
    expect(tuned.locator(".finder-pace")).to_have_count(0)
    tuned.locator("summary").click()
    first.locator("summary").click()
    page.locator("#finder-advanced > summary").click()


def check_other_screens(page, fit, sizes, engine, shots):
    def inspect_screen(screen):
        for width, height in sizes:
            page.set_viewport_size({"width": width, "height": height})
            issues = page.evaluate(fit)
            assert not issues, (screen, width, issues)
            if shots:
                page.screenshot(path=shots / f"{engine}-{width}x{height}-{screen}.png", full_page=True)

    page.locator("#show-stats").click()
    expect(page.locator("#stats-quiet")).to_be_visible()
    expect(page.locator("#show-stats")).to_have_attribute("aria-pressed", "true")
    page.locator("#show-settings").click()
    page.evaluate("""() => {
        const noon = new Date();
        noon.setHours(12, 0, 0, 0);
        const visits = Array.from({length: 12}, (_, index) =>
            [noon.getTime() - index * 3600000, 15, ["Hornero"], null, 1]);
        noon.setDate(noon.getDate() - 7);
        visits.unshift([noon.getTime(), 8, ["Hornero"], null, 1]);
        localStorage.setItem("pajaritos-history", JSON.stringify(visits));
    }""")
    page.locator("#show-stats").click()
    expect(page.locator("#stats-count")).to_have_text("13")
    expect(page.locator("#stats-distinct")).to_have_text("1")
    expect(page.locator("#stats-ranking button")).to_have_count(0)
    expect(page.locator("#stats-columns > div")).to_have_count(24)
    page.locator('#stats-shortcuts [data-period="week"]').click()
    expect(page.locator("#stats-count")).to_have_text("12")
    page.locator("#stats-earlier").click()
    expect(page.locator("#stats-count")).to_have_text("1")
    expect(page.locator("#stats-period")).to_be_visible()
    expect(page.locator("#stats-period")).to_have_text(re.compile(r"\d{4}"))
    expect(page.locator("#stats-earlier")).to_be_disabled()
    page.locator("#stats-later").click()
    expect(page.locator("#stats-count")).to_have_text("12")
    expect(page.locator("#stats-period")).to_be_hidden()
    expect(page.locator("#stats-later")).to_be_disabled()
    inspect_screen("statistics")
    page.locator("#stats-weekdays").click()
    expect(page.locator("#stats-columns > div")).to_have_count(7)
    page.locator("#stats-archive > summary").click()
    expect(page.locator("#stats-history .stats-totals")).to_be_visible()
    page.locator("#show-settings").click()
    expect(page.locator("#options-privacy")).to_be_visible()
    page.locator("#about-open").click()
    expect(page.locator("#about-dialog")).to_be_visible()
    inspect_screen("about")
    page.keyboard.press("Escape")
    expect(page.locator("#about-open")).to_be_focused()
    page.locator("#settings-tab-appearance").click()
    page.locator("#country-find").click()
    search = page.locator("#country-search")
    expect(search).to_be_focused()
    expect(page.locator("#country-results [role=option]")).to_have_count(251)
    expect(page.locator("#country-results [role=option]").first).to_have_id("country-option-auto")
    inspect_screen("country-picker")
    search.fill("canada")
    expect(page.locator("#country-results [role=option]")).to_have_id("country-option-CA")
    search.press("Escape")
    expect(page.locator("#country-find")).to_be_focused()
    page.locator("#tab-more").click()
    expect(page.locator("#more-scan")).to_be_visible()
    inspect_screen("more")
    for button in ("about", "credits", "privacy"):
        opener = page.locator("#more-" + button)
        opener.click()
        dialog = "about" if button == "about" else "about-" + button
        expect(page.locator("#" + dialog + "-dialog")).to_be_visible()
        page.keyboard.press("Escape")
        expect(opener).to_be_focused()
    expect(page.locator("#panel-more form, #panel-more #more-info, #panel-more #more-signup")).to_have_count(0)
    # Saved scripts can unhide individual nodes. The parent must keep them invisible and non-interactive.
    saved = page.locator("div[hidden][inert] > span[id^=more-], div[hidden][inert] > #public-signup-privacy")
    expect(saved).to_have_count(8)
    saved.evaluate_all("nodes => nodes.forEach(node => node.hidden = false)")
    assert all(not node.is_visible() for node in saved.all())
    page.route("https://pajaritos.test/downloads/available.json",
               lambda route: route.fulfill(json={"files": [{"platform": "mac", "name": "sample.dmg"}]}))
    page.locator("#more-app-tab").press("ArrowRight")
    expect(page.locator("#more-downloads-tab")).to_be_focused()
    expect(page.locator("#more-downloads")).to_be_visible()
    expect(page.locator("#more-downloads a[data-platform]")).to_have_count(3)
    page.wait_for_function("""() => document.querySelector('[data-platform=mac] span').textContent !==
                             document.querySelector('[data-platform=linux] span').textContent""")
    inspect_screen("downloads")
    page.context.set_offline(True)
    expect(page.locator("#more-downloads-offline")).to_be_visible()
    page.context.set_offline(False)
    expect(page.locator("#more-downloads-offline")).to_be_hidden()
    page.locator("#more-app-tab").click()


def inspect(started, engine, app, language, shots, sizes):
    context = started.new_context(locale=language, service_workers="block", reduced_motion="reduce",
                                  viewport={"width": 390, "height": 844})
    blocked, errors = [], []
    context.route("**/*", local_copy(app, blocked))
    context.add_init_script("""
        localStorage.setItem("pajaritos-tour", "1");
        window.cameraRequests = 0;
        Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {value: async () => {
          window.cameraRequests++;
          throw new DOMException('No device in this fixture', 'NotAllowedError');
        }});
    """)
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    fit = (ROOT / "tests/lib/fit_probe.js").read_text()
    try:
        page.goto(ORIGIN)
        page.locator("#tab-settings").click()
        tabs = page.locator("#settings-tabs")
        spanish = language.startswith("es")
        labels = ["Cámara", "Detector", "Privacidad", "Estilo", "Multivista", "Avanzado"] if spanish else [
            "Camera", "Detector", "Privacy", "Appearance", "Multivista", "Advanced"]
        expect(tabs.locator("[role=tab]")).to_have_text(labels)
        expect(tabs.locator("[aria-selected=true]")).to_have_id("settings-tab-camera")
        expect(page.locator("#options-camera")).to_be_visible()
        modes = ["Ajustes", "Estadísticas"] if spanish else ["Settings", "Statistics"]
        expect(page.locator("#settings-mode button")).to_have_text(modes)
        expect(page.locator("#phone-tools")).to_be_hidden()
        expect(page.locator("#about-open")).to_be_visible()
        expect(page.locator("#setting-skip-pets")).to_be_checked()
        expect(page.locator("#setting-keep-metadata")).not_to_be_checked()
        expect(page.locator("#setting-record-sound")).not_to_be_checked()
        check_detectors(page, language)
        check_styles(page)
        check_transparency(page)
        page.locator("#settings-tab-advanced").click()
        show = page.locator("#setting-show-boxes")
        initial = show.is_checked()
        for value in [not initial, initial]:
            page.locator('label[for="setting-show-boxes"]').click()
            expect(show).to_be_checked(checked=value)
            expect(page.locator("#setting-skip-pets")).to_be_checked()
        for name in ("min-score", "motion-sensitivity", "start-delay-seconds", "postroll-seconds"):
            slider = page.locator("#setting-" + name)
            slider.press("End")
            expect(slider).to_have_value(slider.get_attribute("max"))
            assert slider.get_attribute("aria-valuetext")
            assert page.locator("#" + name + "-reference").inner_text()
        expect(page.locator("#motion-value")).to_have_text("100 / 100")
        page.locator("#reset-ranges").click()
        expect(page.locator("#motion-value")).to_have_text("60 / 100")
        expect(page.locator("#postroll-value")).to_have_text("4 s")
        expect(page.locator("#start-delay-value")).to_have_text("10 s")
        expect(page.locator("#setting-min-score")).to_have_value("50")
        for style, color in [("calm", "light"), ("glass", "dark")]:
            page.locator("#settings-tab-appearance").click()
            page.locator("#setting-theme").select_option(color)
            page.locator("#look-" + style).check()
            expect(page.locator("html")).to_have_attribute("data-appearance", style)
            for logo, footer in [("pixel", "simple"), ("classic", "hills"), ("pole-2", "auto"), ("pole-3", "plateau")]:
                page.locator("#logo-" + logo).check()
                page.locator("#footer-" + footer).check()
                expect(page.locator("html")).to_have_attribute("data-logo", logo)
                expect(page.locator("html")).to_have_attribute("data-footer", footer)
                expect(page.locator(".app-header .logo-" + ("pole" if logo.startswith("pole-") else logo))).to_be_visible()
            check_landscape_tabs(page)
            for width, height in sizes:
                page.set_viewport_size({"width": width, "height": height})
                vertical = width >= 900 and height >= 601
                expect(tabs).to_have_attribute("aria-orientation", "vertical" if vertical else "horizontal")
                page.locator("#settings-tab-camera").press("ArrowUp" if vertical else "ArrowLeft")
                expect(page.locator("#settings-tab-advanced")).to_be_focused()
                expect(page.locator("#setting-min-score")).to_be_visible()
                for group in PANES:
                    page.locator("#settings-tab-" + group).click()
                    expect(page.locator("#settings-tab-" + group)).to_have_attribute("aria-selected", "true")
                    check_viewport(page, group, fit, (width, height))
                    if shots and language.startswith("es") and style == "glass":
                        path = f"{engine}-{language}-{style}-{width}x{height}-{group}.png"
                        page.screenshot(path=shots / path, full_page=True)
                page.locator("#settings-tab-advanced").press("Home")
                expect(page.locator("#settings-tab-camera")).to_be_focused()
                expect(page.locator("#delete-all")).to_be_hidden()
        page.locator("#settings-tab-privacy").click()
        control = page.locator("#setting-check-at-end")
        original = control.is_checked()
        page.locator('label[for="setting-check-at-end"]').click()
        expect(control).to_be_checked(checked=not original)
        page.reload()
        page.locator("#tab-settings").click()
        page.locator("#settings-tab-privacy").click()
        expect(control).to_be_checked(checked=not original)
        expect(page.locator("html")).to_have_attribute("data-appearance", "glass")
        expect(page.locator("#setting-transparency")).to_have_value("45")
        expect(page.locator("html")).to_have_attribute("data-logo", "pole-3")
        expect(page.locator("html")).to_have_attribute("data-footer", "plateau")
        page.locator("#show-stats").click()
        expect(page.locator("#stats-view")).to_be_visible()
        page.locator("#show-settings").click()
        expect(page.locator("#options-privacy")).to_be_visible()
        assert page.evaluate("window.cameraRequests") == 0
        # A chosen detector unavailable on a fresh start must keep its selection and offer the bundled fallback.
        page.route(ORIGIN + "models/buscador/**", lambda route: route.fulfill(status=404, body=""))
        page.evaluate("""async () => {
            // The automatic review download already populated this isolated test origin.
            const entry = document.querySelector('script[type="module"][src$="js/main.js"]').src;
            const {finderCatalog} = await import(new URL("./finder/catalog.js", entry).href);
            const {deleteFinderCopies} = await import(new URL("./storage/finder-cache.js", entry).href);
            await deleteFinderCopies(finderCatalog.find(item => item.id === "tuned"));
            const settings = JSON.parse(localStorage.getItem("pajaritos-settings") || "{}");
            settings.finderId = "tuned";
            localStorage.setItem("pajaritos-settings", JSON.stringify(settings));
        }""")
        page.reload()
        page.locator("#tab-settings").click()
        page.locator("#settings-tab-species").click()
        expect(page.locator('#finder-list [data-id="tuned"] [role="alert"]')).to_have_count(1)
        expect(page.locator("#finder-primary .finder-option")).to_have_attribute("data-id", "basic")
        expect(page.locator("#setting-finder-id")).to_have_value("tuned")
        expect(page.locator('#finder-list [data-id="tuned"] [role="alert"]')).to_be_visible()
        page.locator("#settings-tab-privacy").click()
        check_other_screens(page, fit, sizes, engine, shots if spanish else None)
        assert page.evaluate("window.cameraRequests") == 0
        assert not blocked and not errors, (blocked, errors)
    except Exception:
        if shots:
            page.screenshot(path=shots / f"{engine}-{language}-failure.png")
        raise
    finally:
        context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", type=Path, default=ROOT / "app")
    parser.add_argument("--browser", choices=BROWSERS, default="chrome")
    parser.add_argument("--shots", type=Path)
    parser.add_argument("--quick", action="store_true")
    args = parser.parse_args()
    if args.shots:
        args.shots.mkdir(exist_ok=True, parents=True)
    sizes = [SIZES[0], (1376, 950)] if args.quick else SIZES
    with sync_playwright() as runtime, browser(runtime, args.browser) as started:
        for language in ["es-AR", "en-US"]:
            inspect(started, args.browser, args.app.resolve(), language, args.shots, sizes)
            print(json.dumps({"language": language, "sizes": len(sizes), "looks": 2, "panes": len(PANES)}))
    print("RESULT: PASS", flush=True)


if __name__ == "__main__":
    main()
