"""Do all buttons fit? Every tab and dialog, in Chromium, WebKit and Firefox, at phone, tablet and computer sizes,
portrait and landscape; plus turning the phone without reloading (compared with a fresh load in the new position).
«Foto» is also checked after a photo with no bird (its buttons, and marking a bird) and after a bird is named.

usage: fit_check.py --url <the app, e.g. with ?diag> --media <folder with clip.mp4 and bird.png> [--out DIR]
                    [--browsers chromium,webkit,firefox] [--sizes 320x568,...] [--locale es-AR] [--turning-only]
--locale is the browser's language, which picks the app's language (es-AR, en-US, ja-JP, pt-BR).
Writes <out>/report.json and screenshots of every turn (--out: a new temporary folder by default), and prints
«N problems».
"""
import argparse
import base64
import json
import pathlib
import sys
import struct
import tempfile
import zlib

from playwright.sync_api import sync_playwright
LIB = pathlib.Path(__file__).resolve().parents[1] / "lib"
sys.path.insert(0, str(LIB))
from app_selectors import TAB_BUTTONS  # noqa: E402

# Everything visible that should fit: cut text, off-screen, two-line buttons, the test-mode notice covering things.
FIT_PROBE = (LIB / "fit_probe.js").read_text(encoding="utf-8")

IPHONE_UA = ("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) "
             "Version/18.1 Mobile/15E148 Safari/604.1")
ANDROID_UA = ("Mozilla/5.0 (Linux; Android 15; SM-A175M) AppleWebKit/537.36 (KHTML, like Gecko) "
              "Chrome/131.0.0.0 Mobile Safari/537.36")
FIREFOX_ANDROID_UA = "Mozilla/5.0 (Android 15; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0"

IPAD_UA = IPHONE_UA.replace("iPhone; CPU iPhone OS", "iPad; CPU OS")
TABLET_UA = ANDROID_UA.replace("; SM-A175M", "").replace(" Mobile Safari", " Safari")

# name: (width, height, mobile touch context?)
SIZES = {"320x568": (320, 568, True), "360x640": (360, 640, True), "375x667": (375, 667, True),
         "390x844": (390, 844, True), "412x915": (412, 915, True), "430x932": (430, 932, True),
         "568x320": (568, 320, True), "640x360": (640, 360, True), "667x375": (667, 375, True),
         "844x390": (844, 390, True), "915x412": (915, 412, True),
         "768x1024": (768, 1024, True), "1024x768": (1024, 768, True),
         "744x1133": (744, 1133, True), "1133x744": (1133, 744, True),
         "820x1180": (820, 1180, True), "1180x820": (1180, 820, True),
         "1024x1366": (1024, 1366, True), "1366x1024": (1366, 1024, True),
         "800x1280": (800, 1280, True), "1280x800-touch": (1280, 800, True),
         "600x960": (600, 960, False), "900x1200": (900, 1200, False), "1100x800": (1100, 800, False),
         "1280x800": (1280, 800, False), "1376x950": (1376, 950, False),
         "1920x1080": (1920, 1080, False)}

# A camera that turns with the screen: 720x1280 when the window is taller than wide, like a phone held upright.
FAKE_CAMERA = """
// WebKit may drop navigator.mediaDevices, and the stand-in with it, while nothing holds it
window.__heldMediaDevices = navigator.mediaDevices;
navigator.mediaDevices.getUserMedia = async () => {
  const c = document.createElement('canvas'), g = c.getContext('2d');
  const resizeCanvas = () => { const height = innerHeight > innerWidth; c.width = height ? 720 : 1280; c.height = height ? 1280 : 720; };
  resizeCanvas(); addEventListener('resize', resizeCanvas);
  (function draw() { g.fillStyle = '#9db8c8'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#7a9a6a'; g.fillRect(0, c.height * 0.7, c.width, c.height * 0.3); requestAnimationFrame(draw); })();
  return c.captureStream(15);
};
"""

# Visits like a real day: mostly sparrows, some unsure, a two-species visit, long names.
SEED = """async ({mp4, thumb}) => {
  const blob = new Blob([Uint8Array.from(atob(mp4), c => c.charCodeAt(0))], {type: 'video/mp4'});
  const db = await new Promise(r => { const q = indexedDB.open('pajaritos', 2); q.onsuccess = () => r(q.result); });
  const sp = (es, sci, sure = true) => ({i: 0, sci, en: '', es, confidence: 0.91, sure});
  const kinds = [sp('Gorrión común', 'Passer domesticus'), sp('Benteveo común', 'Pitangus sulphuratus'),
    sp('Calandria grande', 'Mimus saturninus', false), sp('Paloma picazuró', 'Patagioenas picazuro'),
    sp('Chingolo', 'Zonotrichia capensis')];
  const store = withVideo => { const tx = db.transaction('clips', 'readwrite'), now = Date.now();
  for (let k = 0; k < 45; k++) {
    const t = now - k * 600e3, e = k < 32 ? kinds[0] : kinds[1 + k % 4];
    tx.objectStore('clips').put({id: t, recordedAt: t, durationSeconds: 4 + k % 20, blob: withVideo ? blob : null, thumb, confidence: 0.9, species: e,
      otherSpecies: k === 3 ? [sp('Benteveo común', 'Pitangus sulphuratus')] : [], saved: false, distanceMeters: 2.7, maxBirds: k === 3 ? 2 : 1,
      photos: []});
  }
  return new Promise((ok, bad) => { tx.oncomplete = ok; tx.onerror = tx.onabort = () => bad(tx.error); }); };
  // WebKit's private test sessions refuse videos in IndexedDB: store the visits with empty ones there
  try { await store(true); } catch (e) { await store(false); }
  db.close();
}"""

RECTS = """() => { const o = {};
  for (const s of ['header', 'nav.tabs', '#camera-view', '#camera-video', '#camera-overlay', '.motion-meter', '#camera-badge', '#watch-toggle', '#zone-toggle', '#multivista-banner']) {
    const el = document.querySelector(s); if (!el) continue; const r = el.getBoundingClientRect();
    o[s] = [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; }
  // The idle example covers the canvas. Its pixel buffer is allocated on the first camera draw or resize.
  const ov = document.getElementById('camera-overlay');
  if (ov) o['ov.canvas'] = ov.closest('.has-camera') ? [ov.width, ov.height] : null;
  const cam = document.getElementById('camera-video'); if (cam) o['cam.video'] = [cam.videoWidth, cam.videoHeight];
  return o; }"""


LOCALE = "es-AR"


def new_context(browser, kind, w, h, phone, extra=None):
    opts: dict = dict(viewport={"width": w, "height": h}, locale=LOCALE, ignore_https_errors=True)
    if phone and kind != "firefox":
        opts.update(is_mobile=True, has_touch=True, device_scale_factor=2)
    if phone:
        opts["user_agent"] = {"webkit": IPHONE_UA, "chromium": ANDROID_UA, "firefox": FIREFOX_ANDROID_UA}[kind]
        if min(w, h) >= 600:
            opts["user_agent"] = {"webkit": IPAD_UA, "chromium": TABLET_UA,
                                  "firefox": FIREFOX_ANDROID_UA.replace("Mobile", "Tablet")}[kind]
    if kind == "chromium":
        opts["permissions"] = ["camera"]
    ctx = browser.new_context(**(opts | (extra or {})))
    ctx.add_init_script(FAKE_CAMERA)
    if phone:  # phones have no folder picker: the app saves to the gallery in batches («Guardar 10 de 45…»)
        ctx.add_init_script("delete window.showDirectoryPicker")
    return ctx


def collect_problems(page, kind, size, screen, problems):
    for p in page.evaluate(FIT_PROBE):
        problems.append({"browser": kind, "size": size, "screen": screen, "problem": p[0], "where": p[1:]})
    return page


def gray_png(width=640, height=480):
    """A plain gray picture: a photo with no bird in it."""
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xffffffff)
    rows = b"".join(b"\x00" + b"\x80\x80\x80" * width for _ in range(height))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))


PHOTO_DONE = """() => { const status = document.getElementById('identify-status');
  return !status.classList.contains('is-working') && status.textContent.trim().length > 0; }"""


def photo_states(page, kind, size, problems, media):
    """«Foto» after a photo: no bird (its two buttons), marking a bird, and a bird named (its square and card)."""
    page.wait_for_function("() => typeof document.getElementById('identify-file').onchange === 'function'")
    for name, picture in (("no bird", {"name": "gray.png", "mimeType": "image/png", "buffer": gray_png()}),
                          ("bird", str(media / "bird.png"))):
        page.set_input_files("#identify-file", picture)
        page.wait_for_function(PHOTO_DONE, timeout=120000)
        page.wait_for_timeout(300)
        collect_problems(page, kind, size, f"photo ({name})", problems)
        mark = page.locator("#identify-results button:has-text('Marcar el pajarito')")
        if name == "no bird":
            mark.press("Enter")
            page.locator("#identify-canvas.is-marking").wait_for()
            collect_problems(page, kind, size, "photo (marking)", problems)


def check_selection_bar(page, kind, size, problems):
    """The sticky tabs must leave room for cancelling a selection after scrolling."""
    page.click("#choose-visits")
    # Selection rebuilds the cards on the next frame. WebKit can discard a scroll to the old list.
    page.locator("#visit-selection-tools").wait_for()
    page.evaluate("window.scrollTo(0, document.documentElement.scrollHeight)")
    page.wait_for_function("() => window.scrollY > 0")
    overlap = page.evaluate("""() => {
      const tabs = document.querySelector('nav.tabs').getBoundingClientRect();
      const bar = document.querySelector('#save-panel').getBoundingClientRect();
      return Math.min(tabs.bottom, bar.bottom) - Math.max(tabs.top, bar.top);
    }""")
    if overlap > 0.5:
        problems.append({"browser": kind, "size": size, "screen": "visits › selection",
                         "problem": "tabs cover selection bar", "where": [overlap]})
    # Cancel must be reachable at the bottom, including while the reconnect notice is up.
    page.click("#finish-selection")
    page.locator("#visit-selection-tools").wait_for(state="hidden")
    page.evaluate("window.scrollTo(0, 0)")


def walk_screens(page, kind, size, problems, url, media, layout_only=False):
    page.goto(url, wait_until="load")
    page.locator("html[data-started]").wait_for(state="attached")
    if page.locator("#welcome-dialog.is-on").count():
        collect_problems(page, kind, size, "welcome", problems)
        page.click("#welcome-skip")
    page.evaluate(SEED, {"mp4": base64.b64encode((media / "clip.mp4").read_bytes()).decode(),
                         "thumb": "data:image/png;base64," + base64.b64encode((media / "bird.png").read_bytes()).decode()})
    page.reload(wait_until="load")
    page.locator("html[data-started]").wait_for(state="attached")
    collect_problems(page, kind, size, "watch", problems)
    page.evaluate("() => { const b = document.getElementById('watch-toggle'); b.textContent = '■ Dejar de observar'; b.classList.add('is-on'); }")
    collect_problems(page, kind, size, "watch (watching)", problems)
    page.evaluate("() => { const b = document.getElementById('watch-toggle'); b.textContent = '▶︎ Empezar a observar'; b.classList.remove('is-on'); }")
    for tab in ("photo", "visits", "settings"):
        page.click(TAB_BUTTONS[tab])
        page.wait_for_timeout(350)
        collect_problems(page, kind, size, tab, problems)
        if tab == "photo" and not layout_only:
            photo_states(page, kind, size, problems, media)
        if tab == "visits":
            width, height = page.viewport_size["width"], page.viewport_size["height"]
            if (height >= width or height > 600) and page.locator("#choose-visits").is_visible():
                check_selection_bar(page, kind, size, problems)
            if page.locator("#show-photos").is_visible():
                page.click("#show-photos"); page.wait_for_timeout(300)
                collect_problems(page, kind, size, "visits › photos", problems)
                page.click("#show-videos"); page.wait_for_timeout(300)
            for opener, screen in ((".visit-card .actions button >> nth=0", "video of a visit"),
                                   (".visit-card .thumbnail-button >> nth=0", "photo of a visit"), ("#reel-open", "summary")):
                if page.locator(opener).count() and not (kind == "webkit" and screen.startswith("video")):  # no video in WebKit's test sessions
                    page.click(opener); page.wait_for_timeout(500)
                    collect_problems(page, kind, size, screen, problems)
                    page.keyboard.press("Escape"); page.wait_for_timeout(300)
        if tab == "settings":
            if page.locator("#settings-tabs").count():
                for group in ("camera", "species", "privacy", "appearance", "connection", "advanced"):
                    page.click("#settings-tab-" + group)
                    collect_problems(page, kind, size, "settings " + group, problems)
                page.click("#show-stats")
                page.locator("#stats-view").wait_for()
                collect_problems(page, kind, size, "statistics", problems)
                page.click("#show-settings")
                page.click("#settings-tab-camera")
            page.click("#setting-record-sound")
            collect_problems(page, kind, size, "sound warning", problems)
            page.click("#sound-cancel")
            page.click("#about-open"); page.wait_for_timeout(300)
            collect_problems(page, kind, size, "about", problems)
            for opener, screen in (("#about-privacy-open", "about privacy"), ("#about-credits-open", "about credits")):
                if page.locator(opener).count():
                    page.click(opener); page.wait_for_timeout(300)
                    collect_problems(page, kind, size, screen, problems)
                    page.keyboard.press("Escape"); page.wait_for_timeout(200)
            page.click("#whats-new-open"); page.wait_for_timeout(300)
            collect_problems(page, kind, size, "what's new", problems)
            page.keyboard.press("Escape"); page.wait_for_timeout(200)
            page.keyboard.press("Escape"); page.wait_for_timeout(200)

    if page.locator("#tab-more").is_visible():
        page.click("#tab-more")
        collect_problems(page, kind, size, "more", problems)


# A zone marked in each position, as a phone that watched both ways keeps them.
ZONES = {"zones": {"portrait": {"x": 0.25, "y": 0.55, "w": 0.5, "h": 0.25}, "landscape": {"x": 0.55, "y": 0.35, "w": 0.3, "h": 0.4}}}
STARTED = f"localStorage.setItem('pajaritos-tour','1'); localStorage.setItem('pajaritos-settings', '{json.dumps(ZONES)}');"


def turn(browser, kind, url, out):
    """Portrait → landscape → portrait without reloading, each compared with a fresh load in that position."""
    result = {}
    for tab in ("watch", "visits"):
        fresh = {}
        for side, (w, h) in (("height", (390, 844)), ("width", (844, 390))):
            ctx = new_context(browser, kind, w, h, True); ctx.add_init_script(STARTED)
            page = ctx.new_page(); page.goto(url, wait_until="load"); page.wait_for_timeout(1500)
            if tab == "visits": page.click("#tab-visits"); page.wait_for_timeout(400)
            page.screenshot(path=str(out / f"turn_{kind}_{tab}_fresh_{side}.png"))
            fresh[side] = page.evaluate(RECTS); ctx.close()
        ctx = new_context(browser, kind, 390, 844, True); ctx.add_init_script(STARTED)
        page = ctx.new_page(); page.goto(url, wait_until="load"); page.wait_for_timeout(1500)
        if tab == "visits": page.click("#tab-visits"); page.wait_for_timeout(400)
        steps = {}
        for side, (w, h) in (("width", (844, 390)), ("height", (390, 844))):
            page.set_viewport_size({"width": w, "height": h}); page.wait_for_timeout(1500)
            page.screenshot(path=str(out / f"turn_{kind}_{tab}_turned_{side}.png"))
            r = page.evaluate(RECTS)
            steps[side] = {k: {"turned": v, "fresh": fresh[side].get(k)} for k, v in r.items()
                           if fresh[side].get(k) != v}
        ctx.close()
        result[tab] = steps
    return result


def turn_while_watching(browser, kind, url, out):
    """Observing with the camera on and a zone marked in each position: turn the phone and back, no reload."""
    result = {}
    def start(page):
        page.click("#watch-toggle")
        page.wait_for_function("() => /Dejar/.test(document.getElementById('watch-toggle').textContent)", timeout=180000)
        page.wait_for_timeout(2500)
    for side, (w, h) in (("height", (390, 844)), ("width", (844, 390))):
        ctx = new_context(browser, kind, w, h, True); ctx.add_init_script(STARTED)
        page = ctx.new_page(); page.goto(url, wait_until="load"); start(page)
        page.screenshot(path=str(out / f"watching_{kind}_fresh_{side}.png")); result[f"fresh_{side}"] = page.evaluate(RECTS); ctx.close()
    ctx = new_context(browser, kind, 390, 844, True); ctx.add_init_script(STARTED)
    page = ctx.new_page(); page.goto(url, wait_until="load"); start(page)
    for side, (w, h) in (("width", (844, 390)), ("height", (390, 844))):
        page.set_viewport_size({"width": w, "height": h}); page.wait_for_timeout(3000)
        page.screenshot(path=str(out / f"watching_{kind}_turned_{side}.png")); result[f"turned_{side}"] = page.evaluate(RECTS)
    ctx.close()
    return result


def main():
    global LOCALE
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", required=True, help="the app (with ?diag, as the runner gives it)")
    ap.add_argument("--media", required=True, help="a folder with clip.mp4 and bird.png, for the seeded visits")
    ap.add_argument("--out", default=None, help="the report and the screenshots (default: a new temporary folder)")
    ap.add_argument("--browsers", default="chromium,webkit,firefox")
    ap.add_argument("--sizes", default=",".join(SIZES))
    ap.add_argument("--locale", default=LOCALE, help="the browser's language, which picks the app's (default es-AR)")
    ap.add_argument("--turning-only", action="store_true", help="only the turning test, observing with the camera on")
    ap.add_argument("--layout-only", action="store_true",
                    help="check layout with synthetic visits; omit photo recognition results that need models")
    a = ap.parse_args()
    LOCALE = a.locale
    out = pathlib.Path(a.out or tempfile.mkdtemp(prefix="fit_check_"))
    out.mkdir(parents=True, exist_ok=True)
    media = pathlib.Path(a.media)
    problems, turns = [], {}
    if a.layout_only:
        print("Coverage: synthetic layout only; model-dependent photo results and inference are not exercised", flush=True)
    with sync_playwright() as p:
        for kind in a.browsers.split(","):
            browser = getattr(p, kind).launch(headless=True, **({"channel": "chrome"} if kind == "chromium" else {}))
            if a.turning_only:
                if kind != "firefox":
                    turns[kind] = turn_while_watching(browser, kind, a.url, out)
                browser.close(); continue
            for size in a.sizes.split(","):
                w, h, phone = SIZES[size]
                ctx = new_context(browser, kind, w, h, phone); page = ctx.new_page()
                before = len(problems)
                try:
                    walk_screens(page, kind, size, problems, a.url, media, a.layout_only)
                except Exception as e:  # keep going: one broken size must not hide the others
                    problems.append({"browser": kind, "size": size, "screen": "?", "problem": "the check failed", "where": [str(e)]})
                print(f"{kind:9s} {size:10s} {len(problems) - before} problems", flush=True)
                for finding in problems[before:]:
                    print(f"  {finding['screen']}: {finding['problem']} · {finding['where']}", flush=True)
                ctx.close()
            if kind != "firefox":  # Firefox has no mobile emulation (no touch, no turning phone)
                turns[kind] = turn(browser, kind, a.url, out)
            browser.close()
    (out / "report.json").write_text(json.dumps({"problems": problems, "turns": turns,
        "coverage": "synthetic layout; no photo inference" if a.layout_only else "full",
        "sizes": a.sizes.split(","), "browsers": a.browsers.split(",")}, ensure_ascii=False, indent=1))
    print(f"{len(problems)} problems; report in {out / 'report.json'}")


if __name__ == "__main__":
    main()
