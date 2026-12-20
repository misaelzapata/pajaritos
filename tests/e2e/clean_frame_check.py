"""?diag: the clean frame a phone sends to Multivista is the frame its box belongs to.

While a bird is seen the app sends a clean picture of the scene every 3 s with the finder's box (POST /_frame). The
box comes from the frame a look saw; the picture used to be the live one at the moment of sending, a look later, so a
bird that moved was beside its box (Multivista's «Dónde lo vio» showed it shifted). Since v106 the picture is the
look's own frame, and when that frame is gone the live one goes marked `late=1`.

The camera here shows the empty yard with a sparrow's photo, three times its size, gliding sideways at 1,500 px a
second, and a white bar at the top of the picture right above the sparrow's middle: in any sent frame the bar says where the bird is in THAT frame.
(While so much moves the app looks at the whole picture squeezed small, where a sparrow at its own size is not found:
hence the size.) For every frame sent with a box on the sparrow (a box at least 8 % of the picture wide: a smaller box on
a crumb of the yard is not the target) the check reads the bar and compares it with the middle of the box, in box widths.
Checks: frames with a box arrive; the bird is under its box in each (the bar within a quarter of the box's width of
its middle); they are marked `late=0`; no page errors. With --before (an app from before the fix) it expects the
opposite, to show that the check tells the two apart.

usage: clean_frame_check.py --url URL --fixtures DIR [--before] [--seconds 70]
Fixtures (DIR, the fixtures' e2e/two_step/): sparrow2.jpg and yard.jpg, as two_step_check.py describes them.
Run it against a test copy of the app served as plain files: Multivista is stood in for by the check itself.
"""
import argparse, base64, io, json, pathlib, statistics, sys, time, urllib.parse
from PIL import Image
from playwright.sync_api import sync_playwright

ap = argparse.ArgumentParser()
ap.add_argument("--url", required=True)
ap.add_argument("--fixtures", required=True, help="a folder with sparrow2.jpg and yard.jpg")
ap.add_argument("--before", action="store_true")
ap.add_argument("--seconds", type=int, default=70)
a = ap.parse_args()
FIXTURES = pathlib.Path(a.fixtures)
failures = []


def ok(cond, what, seen=""):
    print(("  ok   " if cond else "  FAIL ") + what + (f"  [{seen}]" if seen != "" else ""), flush=True)
    if not cond:
        failures.append(what)


# The camera (1920x1080): the yard, the sparrow (x3) gliding between x = 100 and 1400 at 1,500 px/s, and the bar above its middle.
CAMERA = """
// WebKit may drop navigator.mediaDevices, and the stand-in with it, while nothing holds it
window.__heldMediaDevices = navigator.mediaDevices;
navigator.mediaDevices.getUserMedia = async () => {
  const load = async src => { const i = new Image(); i.src = src; await i.decode(); return i; };
  const yard = await load('/fixture/yard.jpg'), bird = await load('SPARROW');
  const c = document.createElement('canvas'); c.width = 1920; c.height = 1080; const g = c.getContext('2d'), t0 = performance.now();
  (function draw() {
    const s = (performance.now() - t0) / 1000 * 1500 % 2600, x = 100 + (s < 1300 ? s : 2600 - s), w = bird.width * 3;
    g.drawImage(yard, 0, 0, 1920, 1080); g.drawImage(bird, x, 380, w, bird.height * 3);
    g.fillStyle = '#000'; g.fillRect(0, 0, 1920, 18); g.fillStyle = '#fff'; g.fillRect(x + w / 2 - 6, 0, 12, 18);
    requestAnimationFrame(draw); })();
  return c.captureStream(30);
};
localStorage.setItem('pajaritos-tour', '1'); localStorage.setItem('pajaritos-install-dismissed', '1');
if (!localStorage.getItem('pajaritos-settings')) localStorage.setItem('pajaritos-settings', JSON.stringify({startDelaySeconds: '0', finderId: 'basic'}));
"""


def bar(jpeg):
    """where the white bar is in a sent frame, as a fraction of its width (None if it is not there)"""
    im = Image.open(io.BytesIO(jpeg)).convert("L"); w, h = im.size
    xs = [x for x in range(w) if im.getpixel((x, 5)) > 128]
    return (sum(xs) / len(xs) + 0.5) / w if xs and len(xs) < w * 0.05 else None


with sync_playwright() as p:
    b = p.chromium.launch(headless=True, channel="chrome", args=["--autoplay-policy=no-user-gesture-required"])
    try:
        ctx = b.new_context(locale="es-AR", viewport={"width": 393, "height": 852}, service_workers="block", permissions=["camera"])
        ctx.add_init_script(CAMERA.replace("SPARROW", "data:image/jpeg;base64," + base64.b64encode((FIXTURES / "sparrow2.jpg").read_bytes()).decode()))
        pg = ctx.new_page(); errors, frames, started = [], [], []
        pg.on("pageerror", lambda e: errors.append(str(e)[:200]))
        pg.route("**/fixture/yard.jpg", lambda r: r.fulfill(path=str(FIXTURES / "yard.jpg"), content_type="image/jpeg"))

        def route(r):   # Multivista: every request is answered «done»; the clean frames are kept
            u = urllib.parse.urlparse(r.request.url)
            if u.path.endswith("/_frame") and r.request.post_data_buffer:
                frames.append(({k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}, r.request.post_data_buffer))
            if u.path.endswith("/_diag") and "STARTS watching" in (r.request.post_data or ""):
                started.append(1)
            r.fulfill(status=204, body="")
        pg.route("**/_*", route)
        pg.goto(a.url + "?diag", wait_until="load"); pg.wait_for_timeout(1500)
        pg.click("#tab-watch"); pg.wait_for_timeout(500); pg.click("#watch-toggle")
        t0 = time.time()
        while time.time() - t0 < 120 and not started:
            pg.wait_for_timeout(500)
        ok(bool(started), "the app observes")
        t0 = time.time()
        on_bird = lambda q: bool(q.get("box")) and json.loads(q["box"])["w"] >= 0.08   # the box the app sends with the frame
        while time.time() - t0 < a.seconds and sum(1 for q, _ in frames if on_bird(q)) < 6:
            pg.wait_for_timeout(500)
        seen = []
        for q, body in frames:
            if not on_bird(q):
                continue
            c = json.loads(q["box"]); at = bar(body)
            if at is not None:
                seen.append({"off": round((at - (c["x"] + c["w"] / 2)) / c["w"], 2), "late": q.get("late"), "t": q.get("t"), "w": round(c["w"], 3)})
        print("      frames with a box on the sparrow (the bar's distance from the box's middle, in box widths):", seen, flush=True)
        ok(len(seen) >= 3, "frames with a box on the sparrow are sent while it is seen", f"{len(seen)} of {len(frames)} frames")
        off = [abs(s["off"]) for s in seen]
        if a.before:
            ok(bool(off) and statistics.median(off) > 0.25, "before the fix: the bird is beside its box (the picture is a look later)", off)
        else:
            ok(bool(off) and max(off) <= 0.25, "the bird is under its box in every frame sent", off)
            ok(all(s["late"] == "0" for s in seen), "and each says the picture is the look's own frame (late=0)", [s["late"] for s in seen])
        ok(not errors, "no page errors", str(errors[:3]) if errors else "")
    finally:
        b.close()
print("RESULT:", "FAIL " + " | ".join(failures) if failures else "PASS")
sys.exit(1 if failures else 0)
