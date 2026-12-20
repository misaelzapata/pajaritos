"""Marking the «zona de visita»: a drag starts inside the picture, stops at its edges and keeps the page still.

While «Marcar zona de visita» is on, only the canvas over the picture took the drag. A drag that started on the badge
(«En espera», «Observando», …) or on the meter, both laid over the picture, marked nothing; on a touch screen it
scrolled the page instead whenever the page could scroll, as it does in landscape and with the install hint shown.

Layouts, one fresh page each: WebKit as an iPhone (Safari's visible area, 393x659 and 734x343) and Chrome as an Android
(Pixel 7, 412x839 and 863x360), portrait and landscape, and both as a computer (1280x800, mouse); each with and without
the install hint (iPhone and Safari on a Mac show it by themselves; Chrome gets a synthetic beforeinstallprompt).
The camera is canvas_camera.py's canvas with one of the app's own pictures: 720x1280 on a phone held upright (as an
iPhone gives it), 1280x720 otherwise, so the picture has black bands at its sides or above and below it.
In each page, «Marcar zona de visita» and a drag, six times:
  badge     the camera off («En espera»): the tap turns it on; the drag starts on the badge
  band      the camera on: the drag starts in the black band beside or above the picture (away from the badge)
  meter     the drag starts on the meter and goes up
  picture   the drag starts and ends in the picture
  to-band   the drag starts in the picture and ends in the black band
  watching  observing (badge «Observando»): the drag starts on the badge
A drag from a band must keep the previous zone and stay in marking mode. A drag from the picture must save
its rectangle with the end clamped to the picture edge. Every start, including a badge or meter, must keep the page's scroll
position steady during the drag (when the page can scroll it is first put halfway, or as near halfway as
keeps both ends of the drag on the screen, so a scroll either way would show); the element under the start point, or
one of its parents, has touch-action: none, so a touch there cannot scroll the page; the view has not moved in the
page since marking started. Per page: no page errors.
Also, once per browser: a second tap on «Marcar zona de visita» while the camera is still opening does not undo the
first one.
Chrome drags with real touch input (CDP Input.dispatchTouchEvent: the browser hit-tests, applies touch-action and
scrolls the page as a phone does); a computer drags with the mouse. Playwright's WebKit has no touch move: it drags
with the mouse, and the touch-action check stands for what Safari on an iPhone does with a touch there.

usage: zone_marking_check.py --url URL [--browsers webkit,chrome] [--layouts portrait,landscape,computer] [--verbose]
Runs against a test copy of the app served as plain files, wherever Playwright has WebKit and Chrome.
"""
import argparse, pathlib, sys
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))
from canvas_camera import CANVAS_CAMERA
from ci_finder import install_finder

ap = argparse.ArgumentParser()
ap.add_argument("--url", required=True)
ap.add_argument("--browsers", default="webkit,chrome")
ap.add_argument("--layouts", default="portrait,landscape,computer")
ap.add_argument("--verbose", action="store_true", help="print the geometry of every drag")
a = ap.parse_args()
URL = a.url if a.url.endswith("/") else a.url + "/"
failures = []


def ok(cond, what, seen=""):
    print(("  ok   " if cond else "  FAIL ") + what + (f"  [{seen}]" if seen != "" else ""), flush=True)
    if not cond:
        failures.append(what)
    return cond


# (device descriptor or None for a computer, camera size)
LAYOUTS = {"webkit": {"portrait": ("iPhone 15 Pro", (720, 1280)), "landscape": ("iPhone 15 Pro landscape", (1280, 720)),
                      "computer": (None, (1280, 720))},
           "chrome": {"portrait": ("Pixel 7", (720, 1280)), "landscape": ("Pixel 7 landscape", (1280, 720)),
                      "computer": (None, (1280, 720))}}

# the camera's frames: one of the app's own pictures; a camera that takes window.__camDelayMs ms to open; where the view
# was in the page when marking started (window.__viewWhenMarking)
INIT = """
window.__camDir = 'zone-camera/'; window.__camSeq = [1];
{ const g = navigator.mediaDevices && navigator.mediaDevices.getUserMedia;
  if (g) navigator.mediaDevices.getUserMedia = async (...r) => { await new Promise(ok => setTimeout(ok, window.__camDelayMs || 0)); return g(...r); }; }
window.__viewWhenMarking = null;
addEventListener('DOMContentLoaded', () => { const v = document.getElementById('camera-view');
  new MutationObserver(() => { const m = v.classList.contains('is-marking');
    if (m && !window.__viewWhenMarking) { const r = v.getBoundingClientRect(); window.__viewWhenMarking = [r.left + scrollX, r.top + scrollY, r.width, r.height]; }
    if (!m) window.__viewWhenMarking = null; }).observe(v, {attributes: true, attributeFilter: ['class']}); });
"""

GEOM = """() => { const o = document.getElementById('camera-overlay').getBoundingClientRect(), v = document.getElementById('camera-video');
  const vr = document.getElementById('camera-view').getBoundingClientRect(), b = document.getElementById('camera-badge').getBoundingClientRect();
  const m = document.querySelector('.camera-view .motion-meter').getBoundingClientRect(), vw = v.videoWidth || 1280, vh = v.videoHeight || 720;
  const s = Math.min(o.width / vw, o.height / vh);
  return {l: o.left, t: o.top, w: o.width, h: o.height, vw, vh, s, ox: (o.width - vw * s) / 2, oy: (o.height - vh * s) / 2,
    badge: [b.left + b.width / 2, b.top + b.height / 2], meter: [m.left + 20, m.top + m.height / 2],
    view: [vr.left + scrollX, vr.top + scrollY, vr.width, vr.height], whenMarking: window.__viewWhenMarking, scrollY, innerH: innerHeight,
    maxScroll: document.documentElement.scrollHeight - innerHeight, badgeText: document.getElementById('camera-badge').textContent}; }"""

# whether a touch that starts at (x, y) can pan the page: the element there, or a parent, has touch-action: none
TOUCH = """([x, y]) => { const e = document.elementFromPoint(x, y); let n = e, none = false;
  for (; n && n.nodeType === 1; n = n.parentElement) if (getComputedStyle(n).touchAction === 'none') { none = true; break; }
  return {hit: e ? (e.id ? '#' + e.id : e.tagName.toLowerCase() + (e.className ? '.' + String(e.className).split(' ')[0] : '')) : null, none}; }"""

MARKING = "document.getElementById('camera-view').classList.contains('is-marking')"


def drag(pg, cdp, start, end):
    """drags from start to end in 12 steps (touch through CDP, else the mouse); returns the scroll positions seen"""
    ys = []
    if cdp:
        cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": start[0], "y": start[1]}]})
    else:
        pg.mouse.move(*start); pg.mouse.down()
    for k in range(1, 13):
        x, y = start[0] + (end[0] - start[0]) * k / 12, start[1] + (end[1] - start[1]) * k / 12
        if cdp:
            cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x, "y": y}]})
        else:
            pg.mouse.move(x, y)
        pg.wait_for_timeout(25)
        ys.append(pg.evaluate("scrollY"))
    if cdp:
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    else:
        pg.mouse.up()
    pg.wait_for_timeout(400)
    return ys


def mark(pg, cdp, label, start_kind, end_frac):
    """taps «Marcar zona de visita» (unless still marking), drags from start_kind to end_frac of the picture, checks"""
    if not pg.evaluate(MARKING):
        pg.click("#zone-toggle")
    try:
        pg.wait_for_function(MARKING, timeout=20000)
    except Exception:
        ok(False, f"{label}: marking starts")
        return
    pg.wait_for_timeout(500)

    def ends(g):
        pic = lambda fx, fy: (g["l"] + g["ox"] + fx * g["vw"] * g["s"], g["t"] + g["oy"] + fy * g["vh"] * g["s"])
        if start_kind in ("badge", "watching"):
            start = tuple(g["badge"])
        elif start_kind == "meter":
            start = tuple(g["meter"])
        elif start_kind == "band":   # the middle of the band above the picture, or of the one at its left
            start = (g["l"] + g["w"] / 2, g["t"] + g["oy"] / 2) if g["oy"] >= g["ox"] else (g["l"] + g["ox"] / 2, g["t"] + g["h"] / 2)
        else:
            start = pic(0.25, 0.3)
        if start_kind == "to-band":
            # Keep the pointer in the overlay, beyond the picture edge.
            if g["ox"] > g["oy"]:
                return start, (g["l"] + g["w"] - g["ox"] / 2, pic(*end_frac)[1])
            return start, (pic(*end_frac)[0], g["t"] + g["h"] - g["oy"] / 2)
        return start, pic(*end_frac)

    g = pg.evaluate(GEOM)
    if g["maxScroll"] > 0:   # halfway, so a scroll either way would show, with both ends of the drag on the screen
        (_, sy), (_, ey) = ends(g)
        sy, ey = sy + g["scrollY"], ey + g["scrollY"]
        lo, hi = max(0, max(sy, ey) - g["innerH"] + 8), min(g["maxScroll"], min(sy, ey) - 8)
        scroll_target = round(min(max(g['maxScroll'] / 2, lo), hi))
        pg.evaluate("top => scrollTo({top, behavior: 'instant'})", scroll_target)
        pg.evaluate("() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
        g = pg.evaluate(GEOM)
    start, end = ends(g)
    touch = pg.evaluate(TOUCH, list(start))
    read_zones = "(JSON.parse(localStorage.getItem('pajaritos-settings') || '{}').zones) || {}"
    previous = pg.evaluate(read_zones)
    ys = drag(pg, cdp, start, end)
    # the zone the drag means: both ends in the camera's pixels, clamped to the picture
    cam = lambda p: (min(max(0, (p[0] - g["l"] - g["ox"]) / g["s"]), g["vw"]), min(max(0, (p[1] - g["t"] - g["oy"]) / g["s"]), g["vh"]))
    (x0, y0), (x1, y1) = cam(start), cam(end)
    want = {"x": min(x0, x1) / g["vw"], "y": min(y0, y1) / g["vh"], "w": abs(x1 - x0) / g["vw"], "h": abs(y1 - y0) / g["vh"]}
    zones = pg.evaluate(read_zones)
    got = zones.get("landscape" if g["vw"] >= g["vh"] else "portrait")
    # within 1.5 screen pixels at each end (WebKit's mouse moves in whole pixels)
    tx, ty = 1.5 / (g["s"] * g["vw"]), 1.5 / (g["s"] * g["vh"])
    tol = {"x": tx, "y": ty, "w": 2 * tx, "h": 2 * ty}
    same = bool(got) and all(abs(got[k] - want[k]) <= tol[k] for k in want)
    r = lambda z: {k: round(v, 3) for k, v in z.items()} if z else z
    if a.verbose:
        print(f"      {label}: badge «{g['badgeText']}» · start {[round(c) for c in start]} on {touch['hit']} · end {[round(c) for c in end]}"
              f" · view {[round(c) for c in g['view']]} · picture {g['vw']}x{g['vh']} · scroll {g['scrollY']} of {g['maxScroll']}", flush=True)
    # picturePoint rejects a new press outside the contained image, even under an overlay control.
    left, top = g["l"] + g["ox"], g["t"] + g["oy"]
    inside = left <= start[0] <= left + g["vw"] * g["s"] and top <= start[1] <= top + g["vh"] * g["s"]
    if start_kind in ("picture", "to-band", "band"):
        ok(inside == (start_kind != "band"), f"{label}: the drag starts in the intended region")
    if inside:
        ok(same and not pg.evaluate(MARKING), f"{label}: the zone saved is the drag's rectangle",
           f"saved {r(got)}, drag {r(want)}")
    else:
        ok(zones == previous and pg.evaluate(MARKING), f"{label}: a band start keeps the zone and marking mode",
           f"before {previous}, now {zones}")
    # WebKit's emulated mobile viewport can round the scroll position while its mouse button is held.
    tolerance = 2 if pg.context.browser.browser_type.name == "webkit" else 0
    ok(all(abs(y - g["scrollY"]) <= tolerance for y in ys),
       f"{label}: the page does not scroll during the drag", f"scrollY {g['scrollY']} -> {sorted(set(ys))}")
    # Replacing the marking instructions after release can shorten the document.
    after = pg.evaluate(GEOM)
    expected = min(g["scrollY"], max(0, after["maxScroll"]))
    ok(abs(after["scrollY"] - expected) <= tolerance, f"{label}: no scroll after release beyond the new page limit",
       f"scrollY {after['scrollY']}, expected {expected}")
    ok(touch["none"], f"{label}: a touch at the start point cannot scroll the page", f"under it: {touch['hit']}")
    settled = g["whenMarking"] and all(abs(p - q) < 1 for p, q in zip(g["whenMarking"], g["view"]))
    ok(settled, f"{label}: the view has not moved since marking started", f"{g['whenMarking']} -> {[round(c, 1) for c in g['view']]}")


def context(pw, b, kind, layout, banner):
    dev, cam_size = LAYOUTS[kind][layout]
    opts = dict(locale="es-AR", service_workers="block")
    if dev:
        d = dict(pw.devices[dev]); d.pop("default_browser_type", None); opts.update(d)
    else:
        opts.update(viewport={"width": 1280, "height": 800})
    ctx = b.new_context(**opts)
    install_finder(ctx)
    pre = (f"window.__webkit = {'true' if kind == 'webkit' else 'false'}; window.__camW = {cam_size[0]}; window.__camH = {cam_size[1]};"
           "localStorage.setItem('pajaritos-tour', '1');"
           "if (!localStorage.getItem('pajaritos-settings')) localStorage.setItem('pajaritos-settings', JSON.stringify({startDelaySeconds: '0', finderId: 'basic'}));")
    if not banner:
        pre += "localStorage.setItem('pajaritos-install-dismissed', '1');"
    ctx.add_init_script(pre); ctx.add_init_script(CANVAS_CAMERA); ctx.add_init_script(INIT)
    ctx.route("**/zone-camera/*", lambda r: r.continue_(url=URL + "img/empty-visits.webp"))
    ctx.route("**/_*", lambda r: r.fulfill(status=204, body=""))   # no Multivista here
    pg = ctx.new_page(); pg.errors = []
    pg.on("pageerror", lambda e: pg.errors.append(str(e)[:200]))
    pg.goto(URL, wait_until="load")
    pg.wait_for_function("document.getElementById('watch-toggle') && document.getElementById('camera-overlay')", timeout=30000)
    pg.wait_for_timeout(1000)
    if banner and kind == "chrome":
        pg.evaluate("() => { const e = new Event('beforeinstallprompt'); e.prompt = () => {}; e.userChoice = Promise.resolve({outcome: 'dismissed'}); dispatchEvent(e); }")
        pg.wait_for_timeout(200)
    cdp = ctx.new_cdp_session(pg) if kind == "chrome" and dev else None
    return ctx, pg, cdp


def page_case(pw, b, kind, layout, banner):
    name = f"{kind} {layout}, {'with' if banner else 'without'} the install hint"
    print(f"== {name}", flush=True)
    ctx, pg, cdp = context(pw, b, kind, layout, banner)
    try:
        hint = pg.evaluate("document.getElementById('install-hint').classList.contains('is-on')")
        ok(hint == banner, f"{name}: the install hint is {'shown' if banner else 'hidden'}", hint)
        off = pg.evaluate("[document.getElementById('camera-badge').textContent, document.getElementById('camera-view').classList.contains('has-camera')]")
        ok(off == ["En espera", False], f"{name}: «En espera» with the camera off before marking", off)
        mark(pg, cdp, f"{name}, camera off, from the badge", "badge", (0.7, 0.75))
        mark(pg, cdp, f"{name}, from the band outside the picture", "band", (0.85, 0.8))
        mark(pg, cdp, f"{name}, from the meter, upwards", "meter", (0.6, 0.35))
        mark(pg, cdp, f"{name}, from the picture", "picture", (0.65, 0.7))
        mark(pg, cdp, f"{name}, from the picture to the band", "to-band", (0.7, 0.75))
        pg.click("#watch-toggle")
        try:
            pg.wait_for_function("document.getElementById('watch-toggle').classList.contains('is-on') && /Observando/.test(document.getElementById('camera-badge').textContent)", timeout=120000)
            mark(pg, cdp, f"{name}, observing, from the badge", "watching", (0.55, 0.6))
        except Exception:
            ok(False, f"{name}: observing starts", pg.evaluate("document.getElementById('status').textContent"))
        if pg.evaluate("document.getElementById('watch-toggle').classList.contains('is-on')"):
            pg.click("#watch-toggle")
        ok(not pg.errors, f"{name}: no page errors", pg.errors[:3] if pg.errors else "")
    finally:
        ctx.close()


def double_tap_case(pw, b, kind):
    name = f"{kind} portrait, a second tap while the camera opens"
    print(f"== {name}", flush=True)
    ctx, pg, cdp = context(pw, b, kind, "portrait", False)
    try:
        pg.evaluate("window.__camDelayMs = 900")
        pg.click("#zone-toggle"); pg.wait_for_timeout(250); pg.click("#zone-toggle")
        pg.wait_for_function("document.getElementById('camera-view').classList.contains('has-camera')", timeout=20000)
        pg.wait_for_timeout(600)
        ok(pg.evaluate(MARKING), f"{name}: marking is on once the camera is on")
        mark(pg, cdp, name, "picture", (0.65, 0.7))
        ok(not pg.errors, f"{name}: no page errors", pg.errors[:3] if pg.errors else "")
    finally:
        ctx.close()


with sync_playwright() as pw:
    for kind in a.browsers.split(","):
        b = pw.webkit.launch(headless=True) if kind == "webkit" else pw.chromium.launch(headless=True, channel="chrome")
        print(f"#### {kind} {b.version}", flush=True)
        try:
            for layout in a.layouts.split(","):
                for banner in (False, True):
                    page_case(pw, b, kind, layout, banner)
            double_tap_case(pw, b, kind)
        finally:
            b.close()
print("RESULT:", "FAIL " + " | ".join(failures) if failures else "PASS")
sys.exit(1 if failures else 0)
