"""Public camera entry, local welcome, tour, permission refusal and navigation.

Run on the Linux browser test computer:
  nice -n 10 python3 tests/e2e/welcome_journey_check.py --local-public --app APP_FOLDER
  nice -n 10 python3 tests/e2e/welcome_journey_check.py --url URL --app APP_FOLDER
Uses a new browser context for each journey and never opens a physical camera.
"""
import argparse
import json
import pathlib
import re
import sys
import urllib.parse

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))
from guarded_chrome import chrome
from landscape_watch import check_landscape_watch
from app_selectors import TAB_BUTTONS
from local_public_app import ORIGIN, local_copy


def messages(app, language):
    source = (app / "locales" / f"{language}.js").read_text(encoding="utf-8")
    return json.loads(source.split("export default", 1)[1].strip().removesuffix(";"))


def new_page(browser, language, url, folder=None):
    # Welcome navigation needs no worker; blocking it keeps every request behind the context's route guard.
    context = browser.new_context(locale=f"{language}-{'AR' if language == 'es' else 'US'}",
                                  viewport={"width": 390, "height": 844}, reduced_motion="reduce",
                                  service_workers="block")
    allowed_origin = urllib.parse.urlsplit(url)[:2]
    blocked = []

    def guard_request(route):
        request = route.request
        if urllib.parse.urlsplit(request.url)[:2] == allowed_origin and request.method == "GET":
            route.continue_()
        else:
            blocked.append((request.method, request.url))
            route.abort("blockedbyclient")

    context.route("**/*", local_copy(folder, blocked) if folder else guard_request)
    context.add_init_script("""
      window.syntheticCameraRequests = 0;
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {value: async () => {
        window.syntheticCameraRequests++;
        throw new DOMException('Synthetic permission refusal', 'NotAllowedError');
      }});
    """)
    return context, context.new_page(), blocked


def finish_journey(context, blocked):
    context.close()
    assert not blocked, f"Requests blocked before sending: {blocked}"


def is_public(url):
    return urllib.parse.urlsplit(url)[:2] in {
        ("https", host) for host in ("pajaritos.app", "test.pajaritos.app", "preview.pajaritos.app", "pajaritos.test")
    }


def open_entry(page, url, texts):
    page.goto(url, wait_until="load")
    expect(page.locator("html")).to_have_attribute("data-started", "")
    if is_public(url):
        expect(page.locator("#welcome-dialog")).to_be_hidden()
        expect(page.locator("#tab-watch")).to_have_attribute("aria-selected", "true")
        expect(page.locator("#watch-toggle")).to_have_text(texts["watch.startWatching"])
        expect(page.locator("#watch-toggle")).to_be_in_viewport(ratio=0.98)
        expect(page.locator("#watch-example")).to_be_visible()
        expect(page.locator("#example-name")).to_have_text(texts["welcome.rufousHornero"])
        expect(page.locator("#example-pause")).to_be_hidden()
        expect(page.locator("#example-drawing")).to_have_attribute("data-cell", "19")
        expect(page.locator("#tab-species")).to_be_visible()
        expect(page.locator("#example-credit")).to_contain_text("Donald Davesne")
        expect(page.locator("#camera-view")).not_to_have_class(re.compile("has-camera"))
        expect(page.locator("#camera-badge")).to_have_text(texts["watch.ready"])
        expect(page.locator("#tab-more")).to_be_visible()
    else:
        expect(page.locator("#welcome-dialog")).to_have_class(re.compile(r"(?:^|\s)is-on(?:\s|$)"))
        expect(page.locator("#welcome-title")).to_have_text(texts["welcome.whoComesDownWhenYouReNotLooking"])
        expect(page.locator("#welcome-start")).to_have_text(texts["welcome.setUpTheCamera"])
        expect(page.locator("#welcome-skip")).to_have_text(texts["welcome.notNow"])
        expect(page.locator("#watch-example")).to_be_hidden()
    assert page.evaluate("window.syntheticCameraRequests") == 0, "camera requested on page load"


def check_tour_and_tabs(browser, url, texts, language, folder=None):
    context, page, blocked = new_page(browser, language, url, folder)
    try:
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        open_entry(page, url, texts)
        page.locator("#help" if is_public(url) else "#welcome-help").click()
        expect(page.locator("#tour")).to_be_visible()
        expect(page.locator("#tour-text")).to_have_text(texts["welcome.pointTheCameraWhereTheBirdsEatAFeeder"])
        expect(page.locator("#tour-back")).to_be_disabled()
        page.locator("#tour-next").click()
        expect(page.locator("#tour-languages")).to_be_hidden()
        page.locator("#tour-back").click()
        expect(page.locator("#tour-languages")).to_be_visible()
        page.keyboard.press("Escape")
        expect(page.locator("#tour")).to_be_hidden()
        assert page.evaluate("window.syntheticCameraRequests") == 0, "tour requested a physical camera"
        if is_public(url):
            page.locator(TAB_BUTTONS["species"]).click()
            expect(page.locator("#tab-species")).to_have_attribute("aria-selected", "true")
            expect(page.locator("#guide-seen")).to_be_hidden()
            expect(page.locator("#guide-discover button")).to_have_count(12)
            expect(page.locator("#guide-note")).to_have_text(texts["guide.start"])
            field = page.locator("#guide-search")
            field.fill("furnarius RUFUS")
            tile = page.locator("#guide-discover button").filter(has_text="Furnarius rufus")
            tile.click()
            expect(page.locator("#guide-dialog")).to_be_visible()
            expect(page.locator("#guide-content a")).to_have_attribute("href", re.compile(r"^https://www\.inaturalist\.org/"))
            page.keyboard.press("Escape")
            expect(tile).to_be_focused()
            field.fill("zzzzzzz")
            expect(page.locator("#guide-note")).to_have_text(texts["guide.empty"])
            field.clear()
            page.locator("#guide-credits").click()
            expect(page.locator("#guide-content a")).to_have_count(115)
            page.locator("#guide-close").click()
            assert page.evaluate("window.syntheticCameraRequests") == 0
        else:
            expect(page.locator("#tab-species")).to_be_visible()
            expect(page.locator("#tab-more")).to_be_hidden()
        for tab, panel, key in [
            ("photo", "identify", "watch.photo"), ("visits", "visits", "watch.visits"),
            ("settings", "settings", "watch.settings"), ("watch", "watch", "watch.watch"),
        ]:
            control = page.locator(TAB_BUTTONS[tab])
            expect(control).to_contain_text(texts[key])
            control.click()
            expect(control).to_have_attribute("aria-selected", "true")
            expect(page.locator(f"#panel-{panel}")).to_have_class("panel is-active")
            assert page.locator('nav.tabs [role="tab"][aria-selected="true"]').count() == 1
            if tab == "photo":
                expect(page.locator("#photo-choices button")).to_have_count(6)
                page.locator("#photo-choices button").nth(1).click()
                expect(page.locator("#photo-example-name")).to_have_text(texts["welcome.greatKiskadee"])
                assert page.evaluate("window.syntheticCameraRequests") == 0
            if tab == "visits":
                expect(page.locator("#visits-empty")).to_have_text(texts["visits.noBirdsYetWhenOneComesItsVideoAnd"])
        page.reload(wait_until="load")
        expect(page.locator("html")).to_have_attribute("data-started", "")
        expect(page.locator("#welcome-dialog")).not_to_have_class(re.compile(r"(?:^|\s)is-on(?:\s|$)"))
        assert page.evaluate("localStorage.getItem('pajaritos-tour')") == "1"
        assert not errors, errors
    finally:
        finish_journey(context, blocked)


def check_permission_refusal(browser, url, texts, language, folder=None):
    context, page, blocked = new_page(browser, language, url, folder)
    try:
        open_entry(page, url, texts)
        page.locator("#watch-toggle" if is_public(url) else "#welcome-start").click()
        expect(page.locator("#welcome-dialog")).not_to_have_class(re.compile(r"(?:^|\s)is-on(?:\s|$)"))
        expect(page.locator("#panel-watch")).to_have_class("panel is-active")
        expect(page.locator("#status")).to_have_text(texts["cameraError.cameraPermissionIsBlockedAllowAccessInThisSite"])
        if is_public(url):
            expect(page.locator("#watch-example")).to_be_visible()
        assert page.evaluate("window.syntheticCameraRequests") == 1
        expect(page.locator("#watch-toggle")).not_to_have_class(re.compile(r"(?:^|\s)is-on(?:\s|$)"))
    finally:
        finish_journey(context, blocked)


def check_skip(browser, url, texts, language, folder=None):
    context, page, blocked = new_page(browser, language, url, folder)
    try:
        requests = []
        page.on("request", lambda request: requests.append((request.url, request.method)))
        open_entry(page, url, texts)
        page.locator("#tab-visits" if is_public(url) else "#welcome-skip").click()
        expect(page.locator("#welcome-dialog")).not_to_have_class(re.compile(r"(?:^|\s)is-on(?:\s|$)"))
        assert page.evaluate("window.syntheticCameraRequests") == 0
        origin = urllib.parse.urlsplit(url)[:2]
        assert all(urllib.parse.urlsplit(address)[:2] == origin and method == "GET"
                   for address, method in requests), requests
    finally:
        finish_journey(context, blocked)


def check_settings_entry(browser, url, texts, language, folder=None):
    context, page, blocked = new_page(browser, language, url, folder)
    try:
        open_entry(page, url, texts)
        if not is_public(url):
            page.locator("#welcome-skip").click()
        page.locator(TAB_BUTTONS["settings"]).click()
        expect(page.locator("#tab-settings")).to_have_attribute("aria-selected", "true")
        expect(page.locator("#settings-tab-camera")).to_have_attribute("aria-selected", "true")
        expect(page.locator("#options-camera")).to_be_visible()
        expect(page.locator("#options-appearance")).to_be_hidden()
        page.locator("#settings-tab-appearance").click()
        expect(page.locator("#setting-theme")).to_be_visible()
        expect(page.locator("#appearance-setting")).to_be_visible()
        for style in ("glass", "calm", "glass"):
            page.locator("#look-" + style).check()
            expect(page.locator("#look-" + style)).to_be_checked()
            expect(page.locator("html")).to_have_attribute("data-appearance", style)
        for theme in ("dark", "auto", "light"):
            page.locator("#setting-theme").select_option(theme)
            expect(page.locator("html")).to_have_attribute("data-theme", theme)
            expect(page.locator("html")).to_have_attribute("data-appearance", "glass")
        expect(page.locator("#settings-tabs [role=tab]")).to_have_count(6)
        page.locator("#show-stats").click()
        expect(page.locator("#show-stats")).to_have_attribute("aria-pressed", "true")
        expect(page.locator("#stats-view")).to_be_visible()
        expect(page.locator("#settings-view")).to_be_hidden()
        page.locator("#show-settings").click()
        expect(page.locator("#show-settings")).to_have_attribute("aria-pressed", "true")
        expect(page.locator("#show-stats")).to_have_attribute("aria-pressed", "false")
        expect(page.locator("#settings-view")).to_be_visible()
        expect(page.locator("#delete-all")).to_be_hidden()
        expect(page.locator("#settings-tabs")).to_have_attribute("aria-orientation", "horizontal")
        page.locator("#settings-tab-privacy").press("ArrowRight")
        expect(page.locator("#settings-tab-appearance")).to_be_focused()
        expect(page.locator("#options-appearance")).to_be_visible()
        for group, field in [
            ("species", "setting-name-species"), ("privacy", "setting-skip-pets"),
            ("privacy", "setting-check-at-end"), ("appearance", "setting-theme"),
            ("connection", "scan-computer-code"),
            ("advanced", "clean-update"), ("advanced", "delete-all"),
        ]:
            tab = page.locator(f"#settings-tab-{group}")
            tab.press("Enter")
            expect(tab).to_have_attribute("aria-selected", "true")
            expect(page.locator("#public-settings [role=tabpanel]:visible")).to_have_count(1)
            expect(page.locator("#" + field)).to_be_visible()
            tab.press("Home")
            expect(page.locator("#" + field)).to_be_hidden()
            expect(page.locator("#settings-tab-camera")).to_be_focused()
            expect(page.locator("#setting-record-sound")).to_be_visible()
        page.set_viewport_size({"width": 1369, "height": 900})
        expect(page.locator("#settings-tabs")).to_have_attribute("aria-orientation", "vertical")
        page.locator("#settings-tab-camera").press("ArrowUp")
        expect(page.locator("#settings-tab-advanced")).to_be_focused()
        page.locator("#settings-tab-privacy").click()
        expect(page.locator("#setting-skip-pets")).to_be_checked()
        expect(page.locator("#setting-keep-metadata")).not_to_be_checked()
        expect(page.locator("#setting-skip-pets")).to_have_accessible_name(texts["settings.donTRecordPets"])
        page.reload(wait_until="load")
        expect(page.locator("html")).to_have_attribute("data-appearance", "glass")
        expect(page.locator("html")).to_have_attribute("data-theme", "light")
        expect(page.locator("#watch-example")).to_be_visible()
        assert page.evaluate("window.syntheticCameraRequests") == 0
    finally:
        finish_journey(context, blocked)


def check_install(browser, url, texts, language, folder=None):
    if not folder or not is_public(url):
        return
    context, page, blocked = new_page(browser, language, url, folder)
    try:
        open_entry(page, url, texts)
        entry = page.locator("#install-open")
        guide = page.locator("#install-guide")
        expect(entry).to_have_accessible_name(texts["watch.install"])
        entry.click()
        expect(guide).to_be_visible()
        expect(page.locator("#install-platform")).to_be_focused()
        for choice in ("apple", "android", "mac", "computer"):
            page.locator("#install-platform").select_option(choice)
            active = page.locator("#install-steps > :visible")
            expect(active).to_have_count(1)
            expect(active).to_have_attribute("data-device", choice)
            expect(active.locator("li")).to_have_count(2)
        page.keyboard.press("Escape")
        expect(guide).to_be_hidden()
        expect(entry).to_be_focused()
        # A synthetic event tests the hand-off. It cannot install an app or open a system prompt.
        page.evaluate("""() => {
          window.promptCalls = 0;
          window.offer = (outcome) => {
            const event = new Event("beforeinstallprompt", {cancelable: true});
            event.prompt = () => {
              window.promptCalls++;
              if (outcome === "error") throw new Error("test-only failed prompt");
            };
            event.userChoice = Promise.resolve({outcome});
            window.dispatchEvent(event);
            return event.defaultPrevented;
          };
        }""")
        assert page.evaluate("offer('dismissed')")
        expect(page.locator("#install-hint")).to_be_visible()
        page.locator("#install-button").focus()
        page.keyboard.press("Enter")
        expect(page.locator("#install-hint")).to_be_hidden()
        expect(entry).to_be_focused()
        assert page.evaluate("promptCalls") == 1
        entry.click()
        expect(guide).to_be_visible()
        page.locator("#install-finish").click()
        assert page.evaluate("offer('error')")
        page.locator("#install-dismiss").click()
        expect(entry).to_be_visible()
        page.locator("#tab-more").click()
        page.locator("#more-install").click()
        expect(guide).to_be_visible()
        expect(page.locator("#install-title")).to_have_text(texts["install.title"])
        page.locator("#install-finish").click()
        expect(page.locator("#more-install")).to_be_focused()
        assert page.evaluate("offer('accepted')")
        expect(page.locator("#install-hint")).to_be_hidden()
        page.locator("#more-install").click()
        assert page.evaluate("promptCalls") == 3
        expect(entry).to_be_hidden()
        expect(page.locator("#more-install")).to_be_hidden()
        expect(page.locator("#more-multivista")).to_be_focused()
        assert not page.evaluate("offer('dismissed')")
        page.locator("#more-credits").click()
        expect(page.locator("#about-credits-dialog")).to_contain_text("AGPL")
        page.locator("#about-credits-close").click()
        expect(page.locator("#more-credits")).to_be_focused()
        page.reload(wait_until="load")
        expect(entry).to_be_visible()
        page.evaluate("""() => {
          const event = new Event("beforeinstallprompt", {cancelable: true});
          event.prompt = async () => ({outcome: 'accepted'});
          window.dispatchEvent(event);
        }""")
        entry.focus()
        page.keyboard.press("Enter")
        expect(entry).to_be_hidden()
        expect(page.locator("#help")).to_be_focused()
        page.reload(wait_until="load")
        expect(entry).to_be_visible()
        page.evaluate("dispatchEvent(new Event('appinstalled'))")
        expect(entry).to_be_hidden()
        assert page.evaluate("window.syntheticCameraRequests") == 0
    finally:
        finish_journey(context, blocked)


def check_tablet_rotation(browser, url, texts, language, folder=None):
    if not folder or not is_public(url):
        return
    context, page, blocked = new_page(browser, language, url, folder)
    try:
        open_entry(page, url, texts)
        for style in ("calm", "glass"):
            page.locator("#tab-settings").click()
            page.locator("#settings-tab-appearance").click()
            page.locator("#look-" + style).check()
            page.locator("#tab-watch").click()
            expect(page.locator("html")).to_have_attribute("data-appearance", style)
            for width, height in ((1032, 1294), (1376, 950), (1376, 1032), (1366, 940)):
                page.set_viewport_size({"width": width, "height": height})
                if width < height:
                    expect(page.locator("#watch-toggle")).to_be_in_viewport(ratio=0.98)
                else:
                    check_landscape_watch(page)
        page.evaluate("dispatchEvent(new Event('beforeinstallprompt', {cancelable: true}))")
        expect(page.locator("#install-hint")).to_be_visible()
        check_landscape_watch(page)
        page.locator("#install-dismiss").click()
        check_landscape_watch(page)
        assert page.evaluate("window.syntheticCameraRequests") == 0
    finally:
        finish_journey(context, blocked)


def check_installed_window(browser, url, texts, language, folder=None):
    if not folder or not is_public(url):
        return
    for mode in ("standalone", "minimal-ui"):
        context, page, blocked = new_page(browser, language, url, folder)
        try:
            page.add_init_script("""
              const mediaQuery = window.matchMedia.bind(window);
              window.matchMedia = query => {
                if (query.split(",").some(part => part.trim() === "(display-mode: MODE)")) {
                  return mediaQuery("all");
                }
                return mediaQuery(query);
              };
            """.replace("MODE", mode))
            open_entry(page, url, texts)
            expect(page.locator("#install-open")).to_be_hidden()
            expect(page.locator("#install-hint")).to_be_hidden()
            page.locator("#tab-more").click()
            expect(page.locator("#more-install")).to_be_hidden()
            assert page.evaluate("""() => window.dispatchEvent(
              new Event("beforeinstallprompt", {cancelable:true})
            )""")
            expect(page.locator("#install-hint")).to_be_hidden()
            assert page.evaluate("window.syntheticCameraRequests") == 0
        finally:
            finish_journey(context, blocked)


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--url")
    source.add_argument("--local-public", action="store_true", help="Use a read-only public origin mapped to --app")
    parser.add_argument("--app", type=pathlib.Path, required=True)
    arguments = parser.parse_args()
    folder = arguments.app if arguments.local_public else None
    url = ORIGIN if folder else arguments.url
    try:
        with sync_playwright() as playwright, chrome(playwright, ("--disable-gpu",)) as browser:
            for language in ("es", "en"):
                texts = messages(arguments.app, language)
                for check in (check_tour_and_tabs, check_permission_refusal, check_skip, check_settings_entry,
                              check_install, check_installed_window, check_tablet_rotation):
                    check(browser, url, texts, language, folder)
                    print(f"ok {check.__name__} ({language})", flush=True)
    except Exception as error:
        print(f"RESULT: FAIL {error}", flush=True)
        return 1
    print("RESULT: PASS", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
