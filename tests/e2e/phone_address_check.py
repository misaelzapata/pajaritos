"""Phone addresses in the real Multivista viewer and public computer page, on an isolated Go engine.

Each fixture phone opens from its card, its menu and its live button; reload and browser back/forward restore the
phone, its live/computed view, scoped visits and an addressed visit. The public app's computer link redirects with
the phone address intact and the direct session still answers after every reload. This checks routing and the live
screen selection; the fixture phones do not send live video.

Run on the Linux test PC, never against an owner's running engine:
  python3 -I tests/e2e/phone_address_check.py --engine <binary> --app app --browser chromium
  GST_PLUGIN_FEATURE_RANK=<software decoders> python3 -I tests/e2e/phone_address_check.py ... --browser webkit
With --screenshots DIR, run headed under xvfb-run: ffmpeg captures the actual desktop, including the browser's own
address bar, beside a viewport screenshot and the URL in evidence.json. No browser chrome is drawn into the page.
The check takes /tmp/pajaritos-e2e.lock itself; do not hold that lock around this command.
"""
import argparse
import datetime
import fcntl
import json
import os
import pathlib
import re
import socket
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import parse_qsl, quote, urlsplit, urlunsplit

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests" / "lib"))
from direct_engine import OpenBuildEngine
from direct_site import free_port, serve_app, without_codes
from memory_guard import stop_if_memory_is_low, wait_for_memory
from test_server_data import require_test_data

PHONES = (("Android · 4ce6", "4ce6"), ("iPhone · 9af0", "9af0"))
OFFLINE_PHONE = ("Android · 8bad", "8bad")
SESSION_KEY = "pajaritos-computer-session"


class AddressEngine(OpenBuildEngine):
    """OpenBuildEngine with a separate ephemeral viewer port too, so both real entry points can be checked."""

    def __init__(self, binary, app, data, site):
        self.binary, self.data, self.site = str(binary), data, site
        self.udp_port = free_port(socket.SOCK_DGRAM)
        self.viewer_port = free_port()
        self.viewer = f"https://127.0.0.1:{self.viewer_port}/"
        self.lines = []
        self.process = subprocess.Popen(
            ["nice", "-n", "10", self.binary, "--out", str(data), "--dir", str(app),
             "--port", str(free_port()), "--standard-port", "0", "--viewer-port", str(self.viewer_port),
             "--host-name=", "--direct-port", str(self.udp_port), "--direct-app", site, "--open-page=false"],
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        threading.Thread(target=lambda: self.lines.extend(self.process.stdout), daemon=True).start()
        deadline = time.monotonic() + 40
        while not self.printed("direct mode: phones that open"):
            if self.process.poll() is not None or time.monotonic() > deadline:
                self.stop()
                raise RuntimeError("engine did not start: " + "".join(self.lines[-20:]))
            time.sleep(0.1)


def seed(data, app):
    """Small deterministic phone and visit files, wholly inside this run's temporary data folder."""
    require_test_data(data)
    shots, videos = data / "shots", data / "videos"
    shots.mkdir(parents=True)
    videos.mkdir()
    example = app / "img" / "examples" / "great-kiskadee-188781851.webp"
    picture = Image.open(example).convert("RGB")
    now = datetime.datetime.now()
    cameras, visits = {}, {}
    for index, (name, key) in enumerate(PHONES):
        shot = f"120000_{index + 1:06d}"
        picture.save(shots / (shot + ".jpg"), "JPEG")
        (shots / (shot + ".cam")).write_text(name, encoding="utf-8")
        (shots / (shot + ".txt")).write_text("bird - · no bird", encoding="utf-8")
        cameras[name] = {"f": shot + ".jpg", "m": time.time(), "t": "bird - · no bird",
                         "version": "v130", "bateria": "78c", "giro": 0, "serviceWorker": "v130"}
        for unconfirmed in (False, True):
            moment = now - datetime.timedelta(minutes=index + 2 + int(unconfirmed))
            stem = f"{moment:%Y%m%d_%H%M%S}_{key}{int(unconfirmed)}"
            photo = stem + ".jpg"
            poster = stem + "-poster.jpg"
            picture.save(videos / photo, "JPEG")
            picture.save(videos / poster, "JPEG")
            record = {"f": stem + ".mp4", "id": stem, "cam": name, "nombre": "Benteveo", "dur": "8",
                      "hora": f"{moment:%H:%M:%S}", "fecha": str(int(moment.timestamp() * 1000)),
                      "estado": "listo", "ave": photo, "avemini": photo, "poster": poster, "aves": [],
                      "birds": 1, "unconfirmed": unconfirmed}
            (videos / (stem + ".json")).write_text(json.dumps(record, ensure_ascii=False), encoding="utf-8")
            if not unconfirmed:
                visits[key] = record["f"]
    # This phone sent no visits and its last picture is too old for Inicio's recent-phone cards. Its own address
    # still needs the engine's complete phone-name directory on a cold load.
    name, _ = OFFLINE_PHONE
    offline_at = time.time() - 48 * 3600
    offline_shot = shots / "120000_000003.jpg"
    picture.save(offline_shot, "JPEG")
    os.utime(offline_shot, (offline_at, offline_at))
    (shots / "120000_000003.cam").write_text(name, encoding="utf-8")
    (shots / "120000_000003.txt").write_text("bird - · no bird", encoding="utf-8")
    cameras[name] = {"f": offline_shot.name, "m": offline_at, "t": "bird - · no bird", "version": "v130",
                     "bateria": "na", "giro": 0, "serviceWorker": "v130"}
    (data / "camaras.json").write_text(json.dumps(cameras, ensure_ascii=False), encoding="utf-8")
    (data / "ajustes.json").write_text(json.dumps({"nuevas_desde": 1}), encoding="utf-8")
    return visits


def keys(page):
    return dict(parse_qsl(urlsplit(page.url).fragment, keep_blank_values=True))


def ready(page):
    stop_if_memory_is_low()
    page.wait_for_function("typeof todayDate !== 'undefined' && !!todayDate", timeout=60000)
    page.wait_for_function("!pollInProgress", timeout=30000)


def assert_screen(page, name="", key="", mode="app", tab="home", visit=None):
    """The visible screen, its runtime selection and its public URL must agree."""
    page.wait_for_function("""({name, mode, tab, visit}) => selectedCamera === name && selectedTab === tab
      && (!name || phoneViewMode === (mode === 'live' ? STORED_LIVE_MODE : 'app'))
      && (visit ? openedVisit?.f === visit : !openedVisit)
      && document.getElementById('tab-' + tab).hidden === false
      && document.getElementById('phoneScreen').hidden === !(name && tab === 'home')""",
                           arg={"name": name, "mode": mode, "tab": tab, "visit": visit}, timeout=30000)
    address = keys(page)
    assert address.get("tel", "") == key, f"wrong phone in address: {page.url}"
    assert ("live" in address) == bool(name and mode == "live"), f"wrong live address: {page.url}"
    if name and tab == "visits":
        assert "visits" in address, f"scoped visits missing from address: {page.url}"
    if visit:
        assert address.get("v") == visit, f"visit missing from address: {page.url}"


def assert_connection(page, direct):
    """A real engine answer, through the saved direct session on the public page."""
    answered = page.evaluate("""async () => {
      const response = await fetch('_status?det=0&vmax=1', {cache: 'no-store'});
      const status = await response.json(); return response.ok && status.camaras.length === 2;
    }""")
    assert answered, "engine no longer answers after navigation"
    if direct:
        assert page.evaluate("key => !!JSON.parse(localStorage.getItem(key) || 'null')?.key", SESSION_KEY), \
            "direct session disappeared"


def failure_state(page):
    """A bounded startup snapshot without the stored session key or the direct link's credentials."""
    state = page.evaluate("""() => ({
      path: location.pathname,
      route: location.hash.split('&').filter(part => !/^(#?)(a|c|e|f|i|k|p|u|w)=/.test(part)).join('&'),
      readyState: document.readyState,
      visibility: document.visibilityState,
      notice: document.getElementById('remoteNotice')?.textContent || '',
      noticeHidden: document.getElementById('remoteNotice')?.hidden,
      todayDate: typeof todayDate === 'undefined' ? null : todayDate,
      selectedCamera: typeof selectedCamera === 'undefined' ? null : selectedCamera,
      selectedTab: typeof selectedTab === 'undefined' ? null : selectedTab,
      hasSession: !!JSON.parse(localStorage.getItem('pajaritos-computer-session') || 'null')?.key,
      worker: navigator.serviceWorker.controller?.scriptURL || null,
    })""")
    state["engineProbe"] = page.evaluate("""async () => {
      const abort = new AbortController(); const timer = setTimeout(() => abort.abort(), 8000);
      try { const r = await fetch('_status?det=0&vmax=1', {signal: abort.signal});
        return {status: r.status, type: r.headers.get('content-type')}; }
      catch (error) { return {error: String(error)}; }
      finally { clearTimeout(timer); }
    }""")
    return state


def screenshot(page, folder, label, evidence):
    if not folder:
        return
    page.bring_to_front()
    page.mouse.move(1, 1)
    page.wait_for_timeout(200)
    viewport, desktop = folder / (label + "-page.png"), folder / (label + "-address.png")
    page.screenshot(path=str(viewport))
    # x11grab reads the real display. Its top rows are browser chrome, outside Playwright's page screenshot.
    subprocess.run(["ffmpeg", "-nostdin", "-loglevel", "error", "-f", "x11grab", "-i", os.environ["DISPLAY"],
                    "-frames:v", "1", "-threads", "1", "-y", str(desktop)], check=True, timeout=20,
                   capture_output=True)
    evidence.append({"screen": label, "url": page.url, "desktop": str(desktop), "page": str(viewport)})


def navigate(page, action, **screen):
    getattr(page, action)()
    assert_screen(page, **screen)


def assert_visit_view(page, full=False, large=False):
    page.wait_for_function("""({full, large}) => visitFullScreen === full
      && document.getElementById('enlargedPhoto').hidden === !large""",
                           arg={"full": full, "large": large})
    address = keys(page)
    assert ("full" in address) == full, f"wrong full-screen address: {page.url}"
    assert ("large" in address) == large, f"wrong enlarged-photo address: {page.url}"


def visit_view_history(page, screen):
    """The existing full/large visit-address keys survive restoration beside the phone's route."""
    before = {key: value for key, value in keys(page).items() if key not in ("full", "large")}
    page.locator('#visitMore').click()
    page.locator('#visitFullScreen').click()
    assert_visit_view(page, full=True)
    navigate(page, "reload", **screen)
    assert_visit_view(page, full=True)
    navigate(page, "go_back", **screen)
    assert_visit_view(page)
    navigate(page, "go_forward", **screen)
    assert_visit_view(page, full=True)
    page.locator('#visitMore').click()
    page.locator('#visitFullScreen').click()
    assert_visit_view(page)
    # Choose the photo from the same UI that a user sees, then enlarge the selected picture.
    page.locator('#visitPhotos .visit-photo-tile:not(.is-video)').first.click()
    page.locator('#visitPhotoButton').wait_for(state='visible')
    page.locator('#visitPhotoButton').click()
    assert_visit_view(page, large=True)
    navigate(page, "reload", **screen)
    assert_visit_view(page, large=True)
    page.locator('#closePhoto').click()
    assert_visit_view(page)
    assert keys(page) == before, "closing the enlarged photo changed its phone, visit or list keys"


def walk(page, origin, direct, visits, shots, label, evidence):
    """All UI entry paths, with the phone and its sub-screen restored after history traversal and reload."""
    ready(page)
    for name, key in PHONES:
        print(f"== {label}: {key} card and computed view", flush=True)
        page.locator('#go-home').click()
        page.locator('#phones [data-open]').first.wait_for()
        page.locator(f'#phones [data-open="{name}"]').click()
        home = {"name": name, "key": key}
        live = {**home, "mode": "live"}
        assert_screen(page, **home)
        screenshot(page, shots, f"{label}-{key}-home", evidence)
        navigate(page, "reload", **home)
        assert_connection(page, direct)
        navigate(page, "go_back")
        navigate(page, "go_forward", **home)
        print(f"== {label}: {key} live view and history", flush=True)
        page.locator('#phoneShowLive').click()
        assert_screen(page, **live)
        screenshot(page, shots, f"{label}-{key}-live", evidence)
        navigate(page, "reload", **live)
        assert_connection(page, direct)
        navigate(page, "go_back", **home)
        navigate(page, "go_forward", **live)
        page.locator('#go-home').click()
        assert_screen(page)
        page.locator(f'#phones [data-live="{name}"]').click()
        assert_screen(page, **live)
        navigate(page, "reload", **live)
        navigate(page, "go_back")
        navigate(page, "go_forward", **live)
        page.locator('#go-home').click()
        page.locator(f'#phones [data-menu="{name}"]').click()
        page.locator('#phoneMenuOpen').click()
        assert_screen(page, **home)
        print(f"== {label}: {key} scoped visits and detail history", flush=True)
        page.locator('#go-visits').click()
        scoped = {**home, "tab": "visits"}
        assert_screen(page, **scoped)
        navigate(page, "reload", **scoped)
        navigate(page, "go_back", **home)
        navigate(page, "go_forward", **scoped)
        # A visit is opened through its card, then reloaded using the existing visit-address contract.
        page.locator(f'[data-focus="visit|{visits[key]}"]').first.click()
        assert_screen(page, **scoped, visit=visits[key])
        addressed = keys(page)
        assert addressed.get("day"), "visit address lost its day"
        navigate(page, "reload", **scoped, visit=visits[key])
        assert_connection(page, direct)
        navigate(page, "go_back", **scoped)
        navigate(page, "go_forward", **scoped, visit=visits[key])
        if key == PHONES[0][1]:
            print(f"== {label}: full-screen and enlarged-photo history", flush=True)
            visit_view_history(page, {**scoped, "visit": visits[key]})
        screenshot(page, shots, f"{label}-{key}-visit", evidence)
        page.locator('#go-home').click()
        assert_screen(page)
        print(f"== {label}: {key} legacy address and list bookmark", flush=True)
        # Old links with the middle dot and spaces keep working, and settle on the same stable short key.
        page.goto(origin + "#tel=" + quote(name, safe="") + "&live")
        ready(page)
        assert_screen(page, **live)
        assert_connection(page, direct)
        # A bookmark of a filtered phone list has no open visit but carries all its existing list keys.
        fragment = (f"#tel={key}&visits&day=hoy&species=Benteveo&camera=" + quote(name, safe="")
                    + "&new=1&unconfirmed=1")
        page.goto(origin + fragment)
        ready(page)
        assert_screen(page, **scoped)
        page.wait_for_function("visitDay === 'hoy' && visitSpecies === 'Benteveo' && onlyNewVisits && onlyUnconfirmed"
                               " && visitCamera === selectedCamera")
        before = keys(page)
        navigate(page, "reload", **scoped)
        assert keys(page) == before, "list keys changed on reload"
        assert_connection(page, direct)
        page.goto(origin)
        ready(page)
    print(f"== {label}: offline phone without visits", flush=True)
    name, key = OFFLINE_PHONE
    offline = {"name": name, "key": key, "mode": "live"}
    assert page.locator(f'#phones [data-open="{name}"]').count() == 0, "offline fixture unexpectedly listed"
    page.goto(origin + f"#tel={key}&live")
    ready(page)
    assert_screen(page, **offline)
    navigate(page, "reload", **offline)
    assert_connection(page, direct)
    navigate(page, "go_back")
    navigate(page, "go_forward", **offline)
    screenshot(page, shots, label + "-offline-phone", evidence)
    print(f"PASS {label}: cards, menu, live, visits, reload, back/forward, legacy names and direct session", flush=True)


def run(arguments, engine, site, visits, shots, evidence):
    wait_for_memory(timeout_seconds=60)
    with sync_playwright() as playwright:
        browser_type = getattr(playwright, arguments.browser)
        launch = {"headless": not bool(shots), "env": dict(os.environ)}
        if arguments.browser == "chromium":
            launch["args"] = ["--disable-features=Translate"]
        if arguments.browser_executable:
            launch["executable_path"] = str(arguments.browser_executable)
        browser = browser_type.launch(**launch)
        try:
            for mode in arguments.modes.split(','):
                direct = mode == 'direct'
                context = browser.new_context(viewport={"width": 1369, "height": 900}, locale="es-AR",
                                              ignore_https_errors=True)
                # An old local preference must not override the bookmark's chosen view.
                context.add_init_script("localStorage.setItem('telModo', 'vivo');")
                page = context.new_page()
                errors = []
                failed_requests = []
                page.on("pageerror", lambda error: errors.append(
                    {"message": without_codes(str(error)), "stack": without_codes(error.stack or "")}))
                page.on("requestfailed", lambda request: failed_requests.append(
                    {"url": without_codes(request.url), "reason": request.failure}))
                label = arguments.browser + ("-direct" if direct else "-viewer")
                cut_requests = []
                try:
                    if direct:
                        link = engine.computer_link()
                        assert "#" in link and "c=" in link, "engine did not give a computer link"
                        # Open the app's own computer link with a phone already named: its redirect and sign-in must
                        # preserve that route while consuming only the one-time connection credential.
                        page.goto(link + "&tel=4ce6&live")
                        ready(page)
                        assert urlsplit(page.url).path.endswith("/multivista/"), "computer page did not redirect"
                        assert_screen(page, name=PHONES[0][0], key="4ce6", mode="live")
                        assert "c" not in keys(page), "spent credential left in the address"
                        assert_connection(page, True)
                        screenshot(page, shots, label + "-computer-redirect", evidence)
                        parsed = urlsplit(page.url)
                        origin = urlunsplit((parsed.scheme, parsed.netloc, parsed.path, parsed.query, ""))
                        page.goto(origin)
                    else:
                        origin = engine.viewer
                        page.goto(origin)
                    walk(page, origin, direct, visits, shots, label, evidence)
                    # As basic_features_check.py documents, WebKit reports a fetch cut by reload as a page error
                    # although the page catches it. Only this caught live-offer request gets that classification;
                    # every other page error remains fatal, and the actual engine/session assertions still run.
                    cut_requests = [error for error in errors if arguments.browser == "webkit"
                                    and re.search(r"/_rtc/offer\?[^\s]+ due to access control checks\.?$", error["message"])]
                    if cut_requests:
                        print(f"WebKit requests cut by navigation ({label}): {len(cut_requests)}; retained in evidence.json",
                              flush=True)
                    fatal_errors = [error for error in errors if error not in cut_requests]
                    assert not fatal_errors, "page errors: " + json.dumps(fatal_errors) + "\nfailed requests: " + json.dumps(failed_requests)
                except Exception:
                    state = failure_state(page)
                    print("Failure state: " + json.dumps(state, ensure_ascii=False), flush=True)
                    evidence.append({"kind": "failure", "screen": label, "state": state})
                    if shots:
                        (shots / (label + "-failure-state.json")).write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n")
                        # A link whose module never ran can still carry its one-time credential in the real address
                        # bar. Keep the snapshot above without that credential rather than put it into a screenshot.
                        if "c" not in keys(page):
                            screenshot(page, shots, label + "-failure", evidence)
                    raise
                finally:
                    evidence.append({"kind": "diagnostics", "screen": label, "url": without_codes(page.url),
                                     "pageErrors": errors, "requestsCutByNavigation": cut_requests,
                                     "failedRequests": failed_requests})
                    context.close()
        finally:
            browser.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--engine", required=True, type=pathlib.Path)
    parser.add_argument("--app", default=str(ROOT / "app"), type=pathlib.Path)
    parser.add_argument("--browser", choices=("chromium", "webkit"), default="chromium")
    parser.add_argument("--browser-executable", type=pathlib.Path,
                        help="an already installed browser when its revision differs from the Python package")
    parser.add_argument("--modes", default="viewer,direct", help="viewer,direct by default; one mode for a focused failure reproduction")
    parser.add_argument("--work", type=pathlib.Path)
    parser.add_argument("--screenshots", type=pathlib.Path)
    arguments = parser.parse_args()
    if not set(arguments.modes.split(',')) <= {'viewer', 'direct'}:
        parser.error("--modes accepts viewer,direct")
    if sys.platform != "linux":
        parser.error("run this browser check on the Linux PC")
    if arguments.screenshots and not os.environ.get("DISPLAY"):
        parser.error("--screenshots needs a headed display; use xvfb-run -a -s '-screen 0 1440x1080x24'")
    if arguments.work:
        require_test_data(arguments.work)
        arguments.work.mkdir(parents=True, exist_ok=True)
    shots = arguments.screenshots.resolve() if arguments.screenshots else None
    if shots:
        shots.mkdir(parents=True, exist_ok=True)
    evidence = []
    with open("/tmp/pajaritos-e2e.lock", "a") as lock:
        print("Waiting for /tmp/pajaritos-e2e.lock", flush=True)
        fcntl.flock(lock, fcntl.LOCK_EX)
        print(f"Starting isolated {arguments.browser} phone-address check", flush=True)
        with tempfile.TemporaryDirectory(prefix="pajaritos_phone_address_", dir=arguments.work) as temporary:
            work = pathlib.Path(temporary)
            data = work / "data"
            visits = seed(data, arguments.app.resolve())
            files, site = serve_app(arguments.app.resolve())
            engine = None
            try:
                engine = AddressEngine(arguments.engine.resolve(), arguments.app.resolve(), data, site)
                run(arguments, engine, site, visits, shots, evidence)
            finally:
                if engine:
                    if shots:
                        (shots / "engine.log").write_text(without_codes("".join(engine.lines)), encoding="utf-8")
                    engine.stop()
                files.shutdown()
                if shots:
                    (shots / "evidence.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2) + "\n")
    print("RESULT: PASS", flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("RESULT: FAIL " + without_codes(str(error)), flush=True)
        raise
