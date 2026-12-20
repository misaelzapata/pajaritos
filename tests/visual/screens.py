"""Deterministic browser fixtures for the phone and the generated Multivista viewer."""
import base64
import datetime
import json
from pathlib import Path
import subprocess
import sys
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "tests/e2e"), str(ROOT / "tests/lib")]
from ci_finder import FINDER
from local_public_app import ORIGIN, local_copy
from style_visits_fit_check import SEED, PICTURE
from viewer_keyboard_check import ORIGIN as VIEWER, PAGE_PATH, SyntheticViewer
from viewer_looks import stored_look
from viewer_made_up_days import summary, visit

DAY = datetime.date(2026, 12, 16)
PANES = ("camera", "species", "privacy", "appearance", "connection", "advanced")
SCREENS = ("watch", "visits", "visit", *("settings-" + name for name in PANES),
           "viewer-home", "viewer-visit", "viewer-stats")


def video():
    # Bundled example, never a recording. VP9 works in the Playwright Chromium build.
    return subprocess.check_output([
        "ffmpeg", "-nostdin", "-loglevel", "error", "-loop", "1", "-i", str(ROOT / "app" / PICTURE),
        "-an", "-map_metadata", "-1", "-t", "1", "-vf", "scale=480:360", "-r", "10",
        "-c:v", "libvpx-vp9", "-pix_fmt", "yuv420p", "-threads", "1", "-f", "webm", "pipe:1",
    ])


CAMERA = """(() => {
  navigator.mediaDevices.getUserMedia = async () => {
    const img = new Image();
    img.src = 'img/examples/rufous-hornero-573966082.webp';
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    const ctx = canvas.getContext('2d');
    const stream = canvas.captureStream(10);
    const paint = () => {
      if (!stream.active) return;
      ctx.drawImage(img, 0, 0, 640, 480);
      setTimeout(paint, 100);
    };
    paint();
    return stream;
  };
  navigator.mediaDevices.enumerateDevices = async () => [];
})()"""


def phone(page, theme, language, clip, shot):
    blocked = []
    page.route("**/*", local_copy(ROOT / "app", blocked))
    appearance = {"calma": "calm", "vidrio": "glass"}[theme]
    settings = dict(appearance=appearance, language=language, nameSpecies=False, finderId="basic",
                    startDelaySeconds=0, fullScreenWhileWatching=False, recordSound=False)
    page.add_init_script(FINDER + ";\n" + CAMERA + ";\n" + """
        localStorage.setItem('pajaritos-tour','1');
        localStorage.setItem('pajaritos-sin-instalar','1');
        localStorage.setItem('pajaritos-settings',JSON.stringify(%s));
    """ % json.dumps(settings))
    page.goto(ORIGIN)
    page.locator("html[data-started]").wait_for(state="attached")
    assert page.locator("html").get_attribute("data-appearance") == appearance
    page.click("#watch-toggle")
    page.locator("#watch-toggle.is-on").wait_for()
    page.wait_for_function("document.querySelector('#camera-video').readyState >= 2")
    shot("watch")
    page.click("#watch-toggle")
    page.locator("#watch-toggle.is-on").wait_for(state="hidden")
    page.click("#tab-visits")
    page.locator("#visits-empty").wait_for()
    page.evaluate(SEED.replace('video/mp4', 'video/webm'), {
        "clip": base64.b64encode(clip).decode(), "picture": PICTURE})
    cards = page.locator("#visit-list > .visit-grid > .visit-card")
    cards.first.wait_for()
    assert cards.count() == 7
    shot("visits")
    cards.first.locator(".actions button").first.click()
    page.locator("#visit-title").wait_for()
    page.wait_for_function("document.getElementById('visit-video').readyState >= 2")
    page.locator("#visit-video").evaluate("v => {v.pause(); v.currentTime = 0}")
    shot("visit")
    page.click("#visit-close")
    page.click("#tab-settings")
    for name in PANES:
        page.click("#settings-tab-" + name)
        page.locator("#settings-tab-" + name + '[aria-selected=true]').wait_for()
        page.evaluate("window.scrollTo(0,0)")
        shot("settings-" + name)
    assert not blocked, blocked


class Archive(SyntheticViewer):
    def __init__(self, clip):
        super().__init__()
        self.clip = clip
        self.rows = [visit(DAY, "11:40", "Hornero", Path(PICTURE).name, favourite=True, birds=2),
                     visit(DAY, "10:15", "Benteveo", "great-kiskadee-188781851.webp", new=True),
                     visit(DAY, "08:30", "Cardenal", "red-crested-cardinal-445222630.webp")]
        for i, row in enumerate(self.rows):
            row.update(f=f"visit-{i}.webm", dur=1, birdCount=row["birds"])

    def route(self, route):
        path = urlsplit(route.request.url).path
        if path in ("/_visits", "/_status"):
            totals = summary(self.rows)
            dates = {DAY.isoformat(): len(self.rows)}
            totals["days"] = dates
            route.fulfill(json={
                "lines": [], "shots": [], "camaras": [], "visitas": self.rows, "highlights": self.rows,
                "masVisitas": False, "totalVisitas": 3, "totalTodas": 3, "porCamara": {"Patio": 3},
                "hoy": totals, "fecha": DAY.isoformat(), "dias": [{"dia": DAY.isoformat(), "n": 3}],
                "dates": dates, "nuevas": 1, "nuevasLista": 1, "unconfirmed": 0, "favs": 1,
                "speciesOptions": totals["especies"], "offset": 0, "revision": "stable",
                "states": {"new": 1, "favourite": 1, "possible": 0, "saved": 0, "unsaved": 3}})
        elif path.startswith("/_videos/") and path.endswith(".webm"):
            route.fulfill(content_type="video/webm", body=self.clip)
        elif path.startswith("/_videos/") and Path(path).name in {r["ave"] for r in self.rows}:
            route.fulfill(content_type="image/webp", path=ROOT / "app/img/examples" / Path(path).name)
        else:
            super().route(route)


def viewer(page, theme, language, clip, shot):
    archive = Archive(clip)
    page.route("**/*", archive.route)
    page.add_init_script(stored_look("calma-light" if theme == "calma" else theme) +
                         f"localStorage.setItem('viewer-language', '{language}');" +
                         "localStorage.setItem('viewer-welcome-seen', '1');")
    page.goto(VIEWER + PAGE_PATH)
    page.locator("#archiveHome .archive-calendar").wait_for()
    assert page.locator("html").get_attribute("data-theme") == theme
    first = page.locator("#todaysBest .best-visit-open").first
    first.wait_for()
    shot("viewer-home")
    first.click()
    page.locator("#visitDialog").wait_for()
    page.wait_for_function("document.querySelector('#vVideo').readyState >= 2")
    page.locator("#vVideo").evaluate("v => {v.pause(); v.currentTime = 0}")
    shot("viewer-visit")
    page.click("#visitClose")
    page.click("#go-stats")
    page.locator("#stats .stats-totals").wait_for()
    shot("viewer-stats")
    assert not archive.external, archive.external
