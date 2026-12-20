"""Check the real Watch, Photo, camera, installation and tour controls on an isolated public origin."""
import argparse
import json
from pathlib import Path
import sys

from playwright.sync_api import expect, sync_playwright

LIB = Path(__file__).resolve().parents[1] / "lib"
sys.path.insert(0, str(LIB))
from guarded_browser import BROWSERS, browser
from local_public_app import ORIGIN, local_copy
from memory_guard import stop_if_memory_is_low
from fit_check import FAKE_CAMERA, FIT_PROBE

SIZES = [(320, 568), (390, 844), (630, 850), (760, 990), (820, 1120), (844, 390), (1024, 768), (1376, 950)]
TABS = ["watch", "identify", "visits", "species", "settings", "more"]
# The shell uses real touch controls, even when the host browser also accepts a mouse.
TARGETS = """() => {
  const issues = [];
  const visible = element => !element.closest('[hidden], [inert]') && element.getClientRects().length;
  for (const button of document.querySelectorAll('button')) {
    if (!visible(button)) continue;
    const box = button.getBoundingClientRect();
    if (box.width < 43.9 || box.height < 43.9)
      issues.push(['small control', button.id || button.className, box.width, box.height]);
  }
  const logo = document.querySelector('.logo');
  const header = [logo, ...document.querySelectorAll('.app-header button')].filter(visible);
  for (const a of header) for (const b of header) {
    if (a === b) continue;
    const x = a.getBoundingClientRect(), y = b.getBoundingClientRect();
    if (x.left < y.right && x.right > y.left && x.top < y.bottom && x.bottom > y.top)
      issues.push(['header overlap', a.id || a.className, b.id || b.className]);
  }
  return issues;
}"""


def select_preset(page, style):
    page.set_viewport_size({"width": 1024, "height": 768})
    page.locator("#appearance-" + style).click()
    expect(page.locator("#look-" + style)).to_be_checked()
    expect(page.locator("html")).to_have_attribute("data-appearance", style)
    expect(page.locator("html")).to_have_attribute("data-theme", "dark" if style == "glass" else "light")
    expect(page.locator("#appearance-switch [aria-pressed=true]")).to_have_count(1)


def short_watch(page, app, locale, style, out, problems):
    """Landscape iPhone with Safari's toolbar, the microphone notice and a pending detector."""
    # Desktop WebKit returns zero for env() even in a mobile context. Preserve the real stylesheet order.
    def safe_area(route):
        name = route.request.url.rsplit("/", 1)[-1]
        css = (app / "css" / name).read_text(encoding="utf-8")
        for side, size in (("left", 47), ("right", 47), ("bottom", 21)):
            css = css.replace(f"env(safe-area-inset-{side})", f"{size}px")
        route.fulfill(content_type="text/css", body=css)

    page.route(ORIGIN + "css/*.css", safe_area)
    page.set_viewport_size({"width": 844, "height": 340})
    page.goto(ORIGIN)
    expect(page.locator("html")).to_have_attribute("data-started", "")
    expect(page.locator("html")).to_have_attribute("data-appearance", style)
    # Exercise the live layout without requesting a stream or loading a detector.
    page.evaluate("""async () => {
      const {t} = await import('./js/i18n/i18n.js');
      const $ = id => document.getElementById(id);
      $('camera-view').classList.add('has-camera', 'is-watching');
      $('camera-video').poster = document.querySelector('link[rel=preload][as=image]').href;
      $('watch-toggle').classList.add('is-on');
      $('watch-toggle').textContent = t('watch.stopWatching');
      $('watch-sound-notice').textContent = t('settings.soundNextStart');
      $('status').textContent = t('status.downloadingTheChosenFinderTheFastOneWatches',
        {b: t('visits.tunedTest'), c: t('settings.fast')});
    }""")
    for state in ("preparing", "denied", "scrolled"):
        if state == "denied":
            # The whole warning must fit, even with a second message and the zone instructions.
            page.evaluate("""async () => {
              const {t} = await import('./js/i18n/i18n.js');
              document.getElementById('watch-sound-notice').textContent = t('settings.soundPermissionDenied');
            }""")
        if state == "scrolled":
            # Force overflow on a smaller viewport and scroll to the end of the notices.
            page.set_viewport_size({"width": 812, "height": 296})
            page.evaluate("""() => {
              const panel = document.querySelector('.watch-controls');
              panel.scrollTop = panel.scrollHeight;
            }""")
        page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))")
        findings = page.evaluate("""state => {
          const issues = [], rect = s => document.querySelector(s).getBoundingClientRect();
          const panel = rect('.watch-controls'), frame = rect('#camera-view'), overlay = rect('#camera-overlay');
          if (Math.abs(innerWidth - 47 - 12 - panel.right) > 1 || Math.abs(rect('#help').right - panel.right) > 1)
            issues.push(['right safe area', panel.right, rect('#help').right]);
          if (panel.bottom > innerHeight - 21 || frame.bottom > innerHeight - 21)
            issues.push(['home indicator', panel.bottom, frame.bottom]);
          if (['x', 'y', 'width', 'height'].some(key => Math.abs(frame[key] - overlay[key]) > 1))
            issues.push(['camera overlay']);
          const targets = ['#watch-toggle', '#watch-sound-toggle'];
          if (state !== 'scrolled') {
            targets.push('#watch-sound-notice', '#status', '#zone-toggle', '#zone-notice');
            if (rect('#watch-sound-notice').top < rect('.watch-actions').bottom - 1)
              issues.push(['watch buttons cover microphone warning']);
          }
          const rail = rect('#tab-more');
          if (rail.bottom > innerHeight - 21 + 1) issues.push(['last tab under home indicator', rail.bottom]);
          for (const s of targets) {
            const el = document.querySelector(s), r = rect(s);
            const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
            if (r.top < panel.top - 1 || r.bottom > panel.bottom + 1 || !el.contains(hit) ||
                (el.matches('button') && Math.min(r.width, r.height) < 44))
              issues.push(['hidden watch control or message', s, r.top, r.bottom]);
          }
          return issues;
        }""", state) + page.evaluate(FIT_PROBE)
        size = page.viewport_size
        label = f"{locale}-{style}-{size['width']}x{size['height']}-{state}"
        if findings:
            problems.append([label, findings])
        if out:
            page.screenshot(path=out / (label + ".png"), animations="disabled")


def exercise(context, options, locale, problems):
    blocked, errors = [], []
    context.route("**/*", local_copy(options.app, blocked))
    context.add_init_script(FAKE_CAMERA + """
        // Leave the header action visible on Safari. The welcome journey covers the installation hint itself.
        localStorage.setItem('pajaritos-install-dismissed', '1');
        window.cameraRequests = 0;
        const openStream = navigator.mediaDevices.getUserMedia;
        navigator.mediaDevices.getUserMedia = async constraints => {
          if (constraints.audio) throw Error('Unexpected microphone request');
          window.cameraRequests++;
          return openStream();
        };
    """)
    page = context.new_page()
    page.set_default_timeout(10000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(ORIGIN)
    expect(page.locator("html")).to_have_attribute("data-started", "")
    assert page.locator("nav.tabs button:visible").evaluate_all("list => list.map(b => b.id)") == [
        "tab-" + tab for tab in TABS]
    page.locator("#tab-watch").press("ArrowRight")
    expect(page.locator("#tab-identify")).to_be_focused()
    expect(page.locator("#tab-watch")).to_have_attribute("aria-selected", "true")
    page.keyboard.press("End")
    expect(page.locator("#tab-more")).to_be_focused()
    page.keyboard.press("Home")
    expect(page.locator("#tab-watch")).to_be_focused()

    def check(screen):
        stop_if_memory_is_low()
        page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))")
        findings = page.evaluate(FIT_PROBE) + page.evaluate(TARGETS)
        label = f"{locale}-{style}-{width}x{height}-{screen}"
        if findings:
            problems.append([label, findings])
        if options.out and (findings or (locale == "es-AR" and width in (320, 390, 820, 1024, 1376))):
            page.screenshot(path=options.out / (label + ".png"), animations="disabled")

    for style in ("calm", "glass"):
        select_preset(page, style)
        page.reload()
        expect(page.locator("html")).to_have_attribute("data-appearance", style)
        for width, height in SIZES:
            page.set_viewport_size({"width": width, "height": height})
            page.evaluate("scrollTo(0,0)")
            expect(page.locator("#watch-example")).to_be_visible()
            check("watch")
            if width == 320:
                more = page.locator("#tab-more")
                expect(more).to_be_in_viewport(ratio=0.99)
                if options.out and locale == "en-US":
                    page.screenshot(path=options.out / f"{locale}-{style}-320-watch.png", animations="disabled")
                more.click()
                expect(more).to_have_attribute("aria-selected", "true")
                expect(page.locator("#panel-more")).to_be_visible()
                page.locator("#tab-watch").click()
            page.locator("#install-open").click()
            expect(page.locator("#install-platform")).to_be_focused()
            check("install")
            page.keyboard.press("Escape")
            expect(page.locator("#install-guide")).to_be_hidden()
            page.locator("#help").click()
            expect(page.locator("#tour")).to_be_visible()
            check("tour")
            page.keyboard.press("Escape")
            page.locator("#tab-identify").click()
            expect(page.locator("#photo-example-image")).to_be_visible()
            check("photo")
            page.locator("#tab-settings").click()
            page.locator("#settings-tab-camera").click()
            expect(page.locator("#options-camera")).to_be_visible()
            check("camera-settings")
            page.locator("#tab-watch").click()
        assert page.evaluate("cameraRequests") == 0, "navigation or examples requested a camera"
        with context.new_page() as phone:
            phone.on("pageerror", lambda error: errors.append(str(error)))
            short_watch(phone, options.app, locale, style, options.out, problems)
            assert phone.evaluate("cameraRequests") == 0, "layout check requested a camera"

    if options.browser == "chrome":
        # A canvas stream stands in for the video source. Neither this check nor its screenshots use a real camera.
        page.locator("#zone-toggle").click()
        page.wait_for_selector("#camera-view.has-camera.is-marking")
        expect(page.locator("#watch-example")).to_be_hidden()
        page.keyboard.press("Escape")
        for width, height in SIZES + [(1376, 1032)]:
            page.set_viewport_size({"width": width, "height": height})
            page.wait_for_function("""() => {
              const el = document.getElementById('camera-overlay');
              return el.width === Math.round(el.clientWidth * devicePixelRatio) &&
                el.height === Math.round(el.clientHeight * devicePixelRatio);
            }""")
            check("camera")
        page.locator("#tab-identify").click()
        page.locator("#identify-shoot").click()
        expect(page.locator("#identify-shutter")).to_be_enabled()
        page.locator("#tab-watch").click()
        assert page.evaluate("""() => cameraRequests === 1 && !document.querySelector('#identify-preview').srcObject &&
          document.querySelector('#camera-video').srcObject.getVideoTracks()[0].readyState === 'live'""")
    assert not errors and not blocked, (errors, blocked)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", type=Path, required=True)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--browser", choices=BROWSERS, default="chrome")
    options = parser.parse_args()
    if options.out:
        options.out.mkdir(parents=True, exist_ok=True)
    problems = []
    with sync_playwright() as playwright, browser(playwright, options.browser, ("--disable-gpu",)) as client:
        for locale in ("es-AR", "en-US"):
            with client.new_context(locale=locale, service_workers="block", reduced_motion="reduce") as context:
                exercise(context, options, locale, problems)
            print(locale, len(problems), "layouts with findings so far", flush=True)
    print(json.dumps(problems, ensure_ascii=False))
    print("RESULT: FAIL" if problems else "RESULT: PASS")
    return int(bool(problems))


if __name__ == "__main__":
    sys.exit(main())
