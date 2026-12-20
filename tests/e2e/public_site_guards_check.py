"""The public site's guards (since v102), as a phone sees it (no ?diag):
  - «Dejar de observar» while a visit records says «Guardando la visita…» until the visit is stored, then «En pausa»;
  - closing or reloading the page while a visit records asks first (beforeunload); with nothing recording or being
    saved it closes without asking;
  - html and body have overscroll-behavior-y: none (Android Chrome's pull-to-refresh reloads the page mid-visit);
  - the ImageCapture probe runs only in test mode (?diag): never on the public site;
  - every function that calls Multivista (a «_…» path) checks home-network mode before its first request (read from the
    app's scripts: uploadMissingVisitsOnce is one of them);
  - the page and Ajustes name the version that sw.js names, the open visit's note has the class «media-notice».
The camera: the tray visit's frames (see canvas_camera.py): empty yard, then the sparrow walking by the tray.
usage: public_site_guards_check.py webkit|chrome --url https://127.0.0.1:<port>/ --app <the app dir served there>
       --tray-visit <mp4> [--profiles DIR]   (WebKit: GST_PLUGIN_FEATURE_RANK from the environment;
       <app>/test_media/iphone.mp4)
Prints ok/FAIL per check and «RESULT:» at the end.
"""
import argparse, json, os, pathlib, re, shutil, sys, tempfile, time
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))
from canvas_camera import CANVAS_CAMERA, STORED_VISITS, make_frames
from app_source import AppSource
from releases import page_version

ap = argparse.ArgumentParser()
ap.add_argument("browser", choices=["webkit", "chrome"])
ap.add_argument("--url", required=True)
ap.add_argument("--app", required=True)
ap.add_argument("--tray-visit", required=True, help="a visit of a sparrow walking by the tray (mp4)")
ap.add_argument("--profiles", default=None, help="browser profiles (default: a new temporary folder)")
A = ap.parse_args()
A.profiles = A.profiles or tempfile.mkdtemp(prefix="public_site_guards_")
URL = A.url.rstrip("/") + "/"
UA = {"webkit": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_7_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.8 Mobile/15E148 Safari/604.1",
      "chrome": "Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36"}
failures = []


def ok(c, q, e=""):
    print(("  ok   " if c else "  FAIL ") + q + (f"  [{e}]" if e != "" else ""), flush=True)
    if not c:
        failures.append(q)


# counts every ImageCapture photo-capabilities probe (WebKit has no ImageCapture: a stand-in that counts too)
PROBE_COUNTER = """window.__probes = 0;
  if (window.ImageCapture) { const g = ImageCapture.prototype.getPhotoCapabilities; ImageCapture.prototype.getPhotoCapabilities = function(){ window.__probes++; return g.call(this); }; }
  else window.ImageCapture = class { constructor(t){ this.t = t; } getPhotoCapabilities(){ window.__probes++; return Promise.reject(new DOMException('', 'NotSupportedError')); } };"""
walk = list(range(24, 46)) + list(range(44, 24, -1))
SEQ = [1] * 30 + (walk * 40)[:1500]  # 3 s of empty yard, then the sparrow walking by the tray for 150 s

with sync_playwright() as p:
    make_frames(A.app, "tray_visit", A.tray_visit)
    profile = os.path.join(A.profiles, A.browser); shutil.rmtree(profile, ignore_errors=True)
    # «post» (how long a visit goes on after the bird): 20 s, the longest the setting allows. The finder loses this
    # sparrow for about 2 s in every pass by the tray; with a short tail the visit ends there and another starts, and
    # the steps below need one visit that is still being recorded when the page is closed and when observing stops.
    settings = {"startDelaySeconds": "0", "finderId": "basic", "postrollSeconds": "20", "minScore": "50", "motionSensitivity": "60", "maxVisitSeconds": "0", "zones": {"landscape": {"x": 0, "y": 0.3, "w": 1, "h": 0.6}, "portrait": None}}
    kw = dict(headless=True, ignore_https_errors=True, viewport={"width": 393, "height": 852}, locale="es-AR", user_agent=UA[A.browser])
    if A.browser == "webkit":
        ctx = p.webkit.launch_persistent_context(profile, **kw)
    else:
        ctx = p.chromium.launch_persistent_context(profile, channel="chrome", args=["--ignore-certificate-errors", "--autoplay-policy=no-user-gesture-required"],
                                                   permissions=["camera"], **kw)
    ctx.add_init_script(f"window.__webkit = {'true' if A.browser == 'webkit' else 'false'}; window.__camDir = 'test_media/tray_visit/'; window.__camSeq = {json.dumps(SEQ)};"
                        f"localStorage.setItem('pajaritos-tour', '1'); localStorage.setItem('pajaritos-install-dismissed', '1');"
                        f"if (!localStorage.getItem('pajaritos-settings')) localStorage.setItem('pajaritos-settings', {json.dumps(json.dumps(settings))});")
    ctx.add_init_script(CANVAS_CAMERA); ctx.add_init_script(PROBE_COUNTER)
    anchor = ctx.new_page()  # (WebKit closes a persistent context with its last page)
    pg = ctx.pages[0]
    errors, requests, dialogs = [], [], []
    pg.on("pageerror", lambda e: errors.append(str(e)[:200]))
    ctx.on("request", lambda r: requests.append((r.method, r.url)))
    pg.goto(URL, wait_until="load"); pg.wait_for_timeout(2500)

    # the page itself, and the app's code as the server gives it
    source = AppSource(URL)
    page_state = pg.evaluate("""() => ({html: getComputedStyle(document.documentElement).overscrollBehaviorY, body: getComputedStyle(document.body).overscrollBehaviorY,
      note: document.getElementById('media-notice').className, oldLogoRule: [...document.styleSheets].some(s => [...s.cssRules].some(r => (r.selectorText || '').includes('logoInfo')))})""")
    page_state["page"] = page_version(source)[1]
    sw = pg.evaluate("async () => (await (await fetch('sw.js', {cache: 'no-store'})).text()).match(/'pajaritos-(v\\d+)'/)[1]")
    pg.wait_for_timeout(1500)
    shown_version = pg.evaluate("document.getElementById('app-version').textContent")
    ok(page_state["html"] == "none" and page_state["body"] == "none", "html and body: overscroll-behavior-y none", page_state)
    ok(page_state["note"] == "notice media-notice" and not page_state["oldLogoRule"], "the open visit's note has the class media-notice (no .logoInfo left)", page_state["note"])
    ok(page_state["page"] == sw and shown_version == f"Versión {sw}", "the same version in the page, in sw.js and in Ajustes", [page_state["page"], sw, shown_version])

    # The direct transport also uses multivistaFetch for calls to the home computer.
    src = source.scripts()
    home_call = r"\b(?:fetch|multivistaFetch)\(\s*['`\"]_"
    functions = {}
    for m in re.finditer(r"(?:async\s+)?function\s+(\w+)\s*\([^)]*\)\s*\{", src):
        i = j = m.end(); d = 1
        while d and j < len(src):
            d += {"{": 1, "}": -1}.get(src[j], 0); j += 1
        f = re.search(home_call, src[i:j])
        guard = re.search(r"\b(?:DIAG|IS_MULTIVISTA)\b", src[i:j])
        if f: functions[m.group(1)] = bool(guard) and guard.start() < f.start()
    total = len(re.findall(home_call, src))
    # older releases name the function in Spanish: the check reads either name
    uploads_once = functions.get("uploadMissingVisitsOnce", functions.get("subirAnterioresUnaVez"))
    ok(uploads_once and all(functions.values()), "every function that calls Multivista checks home-network mode first", functions)
    print(f"  ({total} requests to «_…» paths in the script, in {len(functions)} functions)")

    # observing: no ImageCapture probe on the public site
    pg.click("#watch-toggle")
    t0 = time.time()
    while time.time() - t0 < 120 and "Dejar" not in (pg.text_content("#watch-toggle") or ""): pg.wait_for_timeout(300)
    pg.wait_for_timeout(2000)
    ok(pg.evaluate("window.__probes") == 0, "no ImageCapture probe on the public site", pg.evaluate("window.__probes"))

    # a visit records: closing the page asks first
    t0 = time.time()
    while time.time() - t0 < 60 and "Grabando" not in (pg.text_content("#camera-badge") or ""): pg.wait_for_timeout(200)
    pg.wait_for_timeout(3000)
    recording = "Grabando" in (pg.text_content("#camera-badge") or "")
    ok(recording, "a visit is recording", pg.text_content("#camera-badge"))

    def on_dialog(d):
        dialogs.append(d.type); d.dismiss()  # «stay on the page»
    pg.on("dialog", on_dialog)
    pg.close(run_before_unload=True); anchor.wait_for_timeout(1500)
    still_open = not pg.is_closed()
    ok("beforeunload" in dialogs and still_open, "closing the page while recording asks first (the page stays when the person says so)",
       {"dialogs": dialogs, "page still open": still_open})
    if still_open:
        # «Dejar de observar»: «Guardando la visita…» until it is stored, then «En pausa»
        before = {v["id"] for v in pg.evaluate(STORED_VISITS)}
        pg.click("#watch-toggle"); t1 = time.time(); texts, stored_at = [], None
        while time.time() - t1 < 15:
            e = (pg.text_content("#status") or "").strip()
            if not texts or texts[-1][1] != e: texts.append((round(time.time() - t1, 2), e))
            if stored_at is None and {v["id"] for v in pg.evaluate(STORED_VISITS)} - before: stored_at = round(time.time() - t1, 2)
            if e == "En pausa" and stored_at is not None: break
            pg.wait_for_timeout(50)
        print("  status after «Dejar de observar»:", texts, "· stored after", stored_at, "s")
        saving = [t for t, e in texts if e == "Guardando la visita…"]
        paused = [t for t, e in texts if e == "En pausa"]
        ok(bool(saving) and saving[0] < 0.5, "«Guardando la visita…» shows right after «Dejar de observar»", texts[:3])
        ok(bool(paused) and stored_at is not None and paused[0] >= stored_at - 0.35, "then «En pausa», once the visit is stored", {"stored": stored_at, "paused": paused[:1]})
        # nothing recording or being saved: it closes without asking
        n = len(dialogs)
        pg.close(run_before_unload=True); anchor.wait_for_timeout(1500)
        ok(pg.is_closed() and len(dialogs) == n, "with nothing recording or being saved the page closes without asking", {"closed": pg.is_closed(), "dialogs": dialogs[n:]})
    ok(not errors, "no page errors", errors[:3])
    site = urlsplit(URL)
    permitted = all(method == "GET" and urlsplit(url).netloc == site.netloc and
                    not urlsplit(url).path.removeprefix(site.path).startswith("_") for method, url in requests
                    if urlsplit(url).scheme in ("http", "https"))
    ok(permitted, "the public app only reads its own files")
    ctx.close(); shutil.rmtree(profile, ignore_errors=True)
print("RESULT:", "PASS" if not failures else f"FAIL {len(failures)}: " + " | ".join(failures))
