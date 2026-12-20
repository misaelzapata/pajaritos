"""A reviewer's walk through every screen of the web app at the given sizes, with a screenshot and the page measures
of each screen.

The camera is a canvas of sky over grass (tests/lib/photo_camera.py); a photo of a bird is put in front of it while
the app watches, so the live overlay shows what the app draws around a bird. The visits are a seeded day
(tests/lib/seeded_day_of_visits.js). Nothing is saved, shared or downloaded, and nothing reports to a home computer.

usage: app_walk.py --url URL --media DIR --out DIR [--sizes 360x780@3,1280x800@1] [--browser chrome|webkit]
                   [--skip-watching]
  --url    the app (a plain server: the public site's mode)
  --media  a folder with clip.mp4 (the seeded visits' video) and bird.png (the bird the camera and «Foto» get)
  --out    where the screenshots (<size>_<nn>_<screen>.png) and measures.json go
Prints one line per screen with the problems the measures found, and «walk done» at the end.
"""
import argparse
import base64
import json
import pathlib
import sys

from playwright.sync_api import sync_playwright

HERE = pathlib.Path(__file__).resolve().parent
LIB = HERE.parents[1] / "lib"
sys.path.insert(0, str(LIB))
from photo_camera import PHOTO_CAMERA, data_url  # noqa: E402

MEASURES = (HERE / "page_measures.js").read_text(encoding="utf-8")
SEEDED_DAY = (LIB / "seeded_day_of_visits.js").read_text(encoding="utf-8")
TIME_ZONE = "America/Argentina/Cordoba"
ANDROID = ("Mozilla/5.0 (Linux; Android 15; SM-A175M) AppleWebKit/537.36 (KHTML, like Gecko) "
           "Chrome/131.0.0.0 Mobile Safari/537.36")
IPHONE = ("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) "
          "Version/18.1 Mobile/15E148 Safari/604.1")
CPU_ONLY = ["--disable-gpu", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
FINDER_PATIENCE_MS = 240000
# the ten seconds the app counts down before it looks, the first looks, and a recording that starts
WATCHING_SETTLES_MS = 22000
VISIT_WITH_TWO_SPECIES = 3
# Whether the visit's video shows the browser's own controls (a play button over the picture on phones) or the app's.
PLAYER_STATE = """() => { const video = document.getElementById('visit-video'), play = document.getElementById('video-play');
  return {nativeControls: !!(video && video.controls), appPlayButton: !!(play && play.getBoundingClientRect().width > 0
    && !play.closest('[hidden]'))}; }"""


def parse_size(text):
    dimensions, _, scale = text.partition("@")
    width, height = (int(part) for part in dimensions.split("x"))
    return width, height, float(scale or 1)


class Walk:
    """One size's walk: numbered screenshots and the measures of each screen."""

    def __init__(self, page, out, size_name):
        self.page, self.out, self.size_name, self.count, self.screens = page, out, size_name, 0, []

    def shot(self, name, full_page=False):
        self.count += 1
        path = self.out / f"{self.size_name}_{self.count:02d}_{name}.png"
        self.page.wait_for_timeout(400)
        measures = self.page.evaluate(MEASURES)
        self.page.screenshot(path=str(path), full_page=full_page)
        measures.update(screen=name, file=path.name)
        self.screens.append(measures)
        problems = "; ".join(f"{kind} {where} ({measure})" for kind, where, measure in measures["problems"][:8])
        print(f"  [{self.size_name}] {name}: {len(measures['problems'])} problems {problems}", flush=True)

    def click(self, selector, nth=0, timeout=8000):
        self.page.locator(selector).nth(nth).click(timeout=timeout)
        self.page.wait_for_timeout(500)

    def close_dialog(self):
        self.page.keyboard.press("Escape")
        self.page.wait_for_timeout(500)

    def try_step(self, name, step):
        try:
            step()
        except Exception as error:  # a missing screen is a finding, not the end of the walk
            print(f"  [{self.size_name}] {name}: STEP FAILED {str(error).splitlines()[0]}", flush=True)
            self.screens.append({"screen": name, "error": str(error).splitlines()[0]})
            self.page.keyboard.press("Escape")


def seed_visits(page, media):
    clip = base64.b64encode((media / "clip.mp4").read_bytes()).decode("ascii")
    thumbnail = "data:image/png;base64," + base64.b64encode((media / "bird.png").read_bytes()).decode("ascii")
    return page.evaluate(SEEDED_DAY, {"video": clip, "thumbnail": thumbnail})


def walk_size(browser, arguments, size_text, media, out):
    width, height, scale = parse_size(size_text)
    phone = width < 1000
    options = dict(viewport={"width": width, "height": height}, device_scale_factor=scale, locale="es-AR",
                   timezone_id=TIME_ZONE, color_scheme="light")
    if arguments.browser == "chrome":
        options["permissions"] = ["camera"]
    if phone:
        options.update(is_mobile=True, has_touch=True, user_agent=IPHONE if arguments.browser == "webkit" else ANDROID)
    context = browser.new_context(**options)
    context.add_init_script(PHOTO_CAMERA)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    walk = Walk(page, out, f"{arguments.browser}_{width}x{height}")
    url = arguments.url

    page.goto(url, wait_until="load")
    page.wait_for_selector("#app-version", state="attached")
    page.wait_for_timeout(2500)
    walk.shot("welcome")

    def tour():
        walk.click("#welcome-help")
        for step in range(1, 7):
            walk.shot(f"tour_{step}")
            walk.click("#tour-next")
    walk.try_step("tour", tour)
    walk.shot("watch_empty")

    seed_visits(page, media)
    page.goto(url, wait_until="load")
    page.wait_for_selector("#app-version", state="attached")
    page.wait_for_timeout(2500)
    page.keyboard.press("Escape")
    walk.shot("watch_seeded")

    def header_scroll():
        page.evaluate("window.scrollTo(0, 600)")
        page.wait_for_timeout(400)
        walk.shot("watch_scrolled")
        page.evaluate("window.scrollTo(0, 0)")
    walk.try_step("watch scrolled", header_scroll)

    def watching():
        walk.click("#watch-toggle")
        page.wait_for_function(
            "() => /Lista|Ready|Error/.test(document.getElementById('finder-status').textContent)",
            timeout=FINDER_PATIENCE_MS)
        page.evaluate("src => window.__show(src)", data_url(media / "bird.png"))
        page.wait_for_timeout(WATCHING_SETTLES_MS)
        walk.shot("watching_bird")
        page.wait_for_timeout(6000)
        walk.shot("watching_bird_later")
        page.evaluate("() => window.__show(null)")
        walk.click("#watch-toggle")
        page.wait_for_timeout(800)
        walk.shot("watch_stopped")
    if not arguments.skip_watching:
        walk.try_step("watching", watching)

    def zone():
        walk.click("#tab-watch")
        walk.click("#zone-toggle")
        walk.shot("zone_marking")
        box = page.locator("#camera-view").bounding_box()
        if box:
            page.mouse.move(box["x"] + box["width"] * 0.3, box["y"] + box["height"] * 0.3)
            page.mouse.down()
            page.mouse.move(box["x"] + box["width"] * 0.7, box["y"] + box["height"] * 0.7, steps=8)
            page.mouse.up()
            page.wait_for_timeout(600)
            walk.shot("zone_marked")
        walk.click("#zone-toggle")
    walk.try_step("zone", zone)

    def photo():
        walk.click("#tab-identify")
        walk.shot("photo")
        page.set_input_files("#identify-file", str(media / "bird.png"))
        page.wait_for_selector("#identify-results .identify-result, #identify-results button", timeout=FINDER_PATIENCE_MS)
        page.wait_for_timeout(1500)
        walk.shot("photo_named")
        walk.shot("photo_named_full", full_page=True)
        for extra in sorted((media / "species").glob("*.jpg")):
            page.set_input_files("#identify-file", str(extra))
            page.wait_for_timeout(1500)
            page.wait_for_selector("#identify-results .identify-result, #identify-results button",
                                   timeout=FINDER_PATIENCE_MS)
            page.wait_for_timeout(2500)
            walk.shot(f"photo_named_{extra.stem}_full", full_page=True)
    walk.try_step("photo", photo)

    def visits():
        walk.click("#tab-visits")
        page.wait_for_selector("#visit-list .visit-card")
        walk.shot("visits")
        walk.shot("visits_full", full_page=True)
        page.evaluate("window.scrollTo(0, 900)")
        page.wait_for_timeout(500)
        walk.shot("visits_scrolled")
        page.evaluate("window.scrollTo(0, 0)")
        walk.click("#show-photos")
        walk.shot("visits_photos")
        page.evaluate("window.scrollTo(0, 900)")
        page.wait_for_timeout(800)
        walk.shot("visits_photos_scrolled")
        page.evaluate("window.scrollTo(0, 0)")
        walk.click("#show-videos")
    walk.try_step("visits", visits)

    def visit_dialog():
        walk.click(".visit-card .actions button", 0)
        page.wait_for_selector("#visit-dialog.is-on")
        page.wait_for_timeout(1200)
        walk.shot("visit_video")
        walk.screens[-1]["player"] = page.evaluate(PLAYER_STATE)
        if page.locator("#video-play").is_visible():
            walk.click("#video-play")
        else:
            page.evaluate("() => document.getElementById('visit-video').play()")
        page.wait_for_timeout(1500)
        walk.shot("visit_video_playing")
        walk.close_dialog()
    walk.try_step("visit dialog", visit_dialog)

    def two_species_visit():
        walk.click(".visit-card .actions button", VISIT_WITH_TWO_SPECIES)
        page.wait_for_timeout(1200)
        walk.shot("visit_two_species")
        walk.close_dialog()
    walk.try_step("visit with two species", two_species_visit)

    def photo_dialog():
        walk.click(".visit-card .thumbnail-button", VISIT_WITH_TWO_SPECIES)
        page.wait_for_timeout(1000)
        walk.shot("photo_dialog")
        walk.close_dialog()
    walk.try_step("photo dialog", photo_dialog)

    def summary():
        walk.click("#reel-open")
        walk.shot("summary_dialog")
        walk.close_dialog()
    walk.try_step("summary", summary)

    def settings():
        walk.click("#tab-settings")
        if page.locator("#settings-tabs").count():
            for group in ("camera", "species", "privacy", "appearance", "connection", "advanced"):
                walk.click("#settings-tab-" + group)
                walk.shot("settings_" + group)
            walk.click("#settings-tab-camera")
        else:
            page.evaluate("() => document.querySelectorAll('#settings-view details').forEach(d => { d.open = true; })")
        walk.shot("settings")
        walk.shot("settings_full", full_page=True)
        finder = page.locator("#finder-card")
        if finder.count():
            if page.locator("#settings-tab-species").count():
                walk.click("#settings-tab-species")
            finder.scroll_into_view_if_needed()
            walk.shot("settings_finders")
        language = page.locator("#language-card")
        if language.count():
            if page.locator("#settings-tab-appearance").count():
                walk.click("#settings-tab-appearance")
            language.scroll_into_view_if_needed()
            walk.shot("settings_language")
        page.evaluate("window.scrollTo(0, 0)")
    walk.try_step("settings", settings)

    def stats():
        walk.click("#show-stats")
        page.wait_for_timeout(1500)
        walk.shot("stats")
        page.evaluate("() => document.querySelectorAll('#stats-view details').forEach(d => { d.open = true; })")
        walk.shot("stats_full", full_page=True)
        walk.click("#show-settings")
    walk.try_step("stats", stats)

    def about():
        page.locator("#about-open").scroll_into_view_if_needed()
        walk.click("#about-open")
        walk.shot("about")
        walk.click("#whats-new-open")
        walk.shot("whats_new")
        walk.close_dialog()
        walk.close_dialog()
    walk.try_step("about", about)

    def english():
        page.locator("#language-card").scroll_into_view_if_needed()
        walk.click("#language-card [data-language='en']")
        page.wait_for_timeout(1500)
        page.evaluate("window.scrollTo(0, 0)")
        walk.shot("settings_english")
        walk.click("#tab-visits")
        walk.shot("visits_english")
        walk.click("#tab-watch")
        walk.shot("watch_english")
    walk.try_step("english", english)

    help_by_tab = {}
    for tab in ("#tab-watch", "#tab-identify", "#tab-visits", "#tab-settings"):
        try:
            walk.click(tab)
            help_by_tab[tab] = page.evaluate(
                "() => { const h = document.getElementById('help'); if (!h) return null;"
                " const r = h.getBoundingClientRect(); return {text: h.textContent.trim(),"
                " visible: r.width > 0 && !h.closest('[hidden]') && getComputedStyle(h).visibility !== 'hidden'}; }")
        except Exception as error:
            help_by_tab[tab] = str(error).splitlines()[0]
    context.close()
    return {"size": size_text, "screens": walk.screens, "help_by_tab": help_by_tab, "page_errors": errors}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", required=True)
    parser.add_argument("--media", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--sizes", default="360x780@3,390x844@3,768x1024@2,1280x800@1,1440x900@1")
    parser.add_argument("--browser", default="chrome", choices=["chrome", "webkit"])
    parser.add_argument("--skip-watching", action="store_true")
    arguments = parser.parse_args()
    out = pathlib.Path(arguments.out)
    out.mkdir(parents=True, exist_ok=True)
    media = pathlib.Path(arguments.media)
    results = []
    with sync_playwright() as playwright:
        if arguments.browser == "chrome":
            browser = playwright.chromium.launch(channel="chrome", headless=True, args=CPU_ONLY)
        else:
            browser = playwright.webkit.launch(headless=True)
        try:
            for size_text in arguments.sizes.split(","):
                print(f"size {size_text}", flush=True)
                results.append(walk_size(browser, arguments, size_text, media, out))
        finally:
            browser.close()
    (out / "measures.json").write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")
    print("walk done", out)


if __name__ == "__main__":
    main()
