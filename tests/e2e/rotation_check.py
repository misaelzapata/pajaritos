"""iOS turns the picture: start observing in landscape, then the camera flips to a portrait picture of the scene turned
90° clockwise while the motion sensor still says the phone lies landscape. The app must turn it back: reports «giro»,
the pictures it uploads are landscape again, and a bird is still found.
usage: rotation_check.py chromium <sign 1|-1> --url <the app> --photo <the yard with a sparrow>"""
import argparse, base64, os, struct, tempfile, time
from playwright.sync_api import sync_playwright
ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("browser", choices=["chromium"])
ap.add_argument("sign", type=float, choices=[1, -1], help="which way the phone lies: the sign of the sensor's x")
ap.add_argument("--url", required=True)
ap.add_argument("--photo", required=True)
args = ap.parse_args()
sign = args.sign
b64 = base64.b64encode(open(args.photo, "rb").read()).decode()
shot_path = lambda n: os.path.join(tempfile.gettempdir(), f"rotation_{n:02d}.jpg")
CAMERA = """
window.__vertical = false;
// WebKit may drop navigator.mediaDevices, and the stand-in with it, while nothing holds it
window.__heldMediaDevices = navigator.mediaDevices;
navigator.mediaDevices.getUserMedia = async () => {
  const im = new Image(); im.src = 'data:image/jpeg;base64,%s'; await im.decode();
  const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d');
  (function d() {
    if (window.__vertical) { // what Safari sends after iOS turns the screen: portrait, the scene turned clockwise
      if (c.width !== im.height) { c.width = im.height; c.height = im.width; }
      g.setTransform(0, 1, -1, 0, c.width, 0); g.drawImage(im, 0, 0); g.setTransform(1, 0, 0, 1, 0, 0);
    } else { if (c.width !== im.width) { c.width = im.width; c.height = im.height; } g.drawImage(im, 0, 0); }
    requestAnimationFrame(d); })();
  return c.captureStream(15);
};
localStorage.setItem('pajaritos-tour', '1');
localStorage.setItem('pajaritos-settings', JSON.stringify({startDelaySeconds: '0'}));
""" % b64
def dims(b):
    i = 2
    while i < len(b):
        m = b[i + 1]; l = struct.unpack(">H", b[i + 2:i + 4])[0]
        if m in (0xC0, 0xC2): h, w = struct.unpack(">HH", b[i + 5:i + 9]); return w, h
        i += 2 + l
lines, pictures = [], []
with sync_playwright() as p:
    b = p.chromium.launch(headless=True, channel="chrome")
    ctx = b.new_context(viewport={"width": 852, "height": 393}, is_mobile=True, has_touch=True, device_scale_factor=2, permissions=["camera", "accelerometer", "gyroscope", "magnetometer"])
    ctx.add_init_script(CAMERA); pg = ctx.new_page()
    def diag(route):
        r = route.request; u = r.url
        if "/_diag" in u: lines.append((u.split("giro=")[1].split("&")[0] if "giro=" in u else "?", r.post_data or ""))
        elif "/_shot" in u or "/_frame" in u:
            d = r.post_data_buffer
            if d and d[:2] == b"\xff\xd8":
                pictures.append((time.time(), u.split("?")[0].rsplit("/", 1)[-1], dims(d))); open(shot_path(len(pictures)), "wb").write(d)
        route.fulfill(status=204, body="")
    pg.route("**/_*", diag)
    errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(args.url + "?diag", wait_until="load"); pg.wait_for_timeout(1500)
    print("screen angle at start:", pg.evaluate("screen.orientation.angle"))
    move = lambda x, y: pg.evaluate(f"window.dispatchEvent(new DeviceMotionEvent('devicemotion', {{accelerationIncludingGravity: {{x: {x}, y: {y}, z: 1.5}}, interval: 16}}))")
    pg.click("#watch-toggle"); pg.wait_for_timeout(6000)
    for _ in range(5): move(9.6 * sign, 0.4); pg.wait_for_timeout(100)   # lying landscape (angle 90)
    pg.wait_for_timeout(4000); t_flip = time.time()
    pg.evaluate("window.__vertical = true"); pg.set_viewport_size({"width": 393, "height": 852})  # iOS turns the screen
    for _ in range(40): move(9.6 * sign, 0.4); pg.wait_for_timeout(250)  # the phone itself never moved
    print("screen angle after the flip:", pg.evaluate("screen.orientation.angle"), "· preview transform:", pg.evaluate("getComputedStyle(document.getElementById('camera-video')).transform"))
    pg.wait_for_timeout(8000)
    for g, l in lines:
        if any(k in l for k in ("sensor", "turned the image", "upright", "STARTS", "video starts", "video ends")) or ("bird" in l and "%" in l and "no bird" not in l): print(f"  [giro={g}] {l[:170]}")
    before = [f for f in pictures if f[0] < t_flip]; after = [f for f in pictures if f[0] > t_flip + 2]
    print("pictures before the flip:", [f"{n} {d[0]}x{d[1]}" for _, n, d in before][-3:])
    print("pictures after the flip :", [f"{n} {d[0]}x{d[1]}" for _, n, d in after][-4:])
    # «giro» is the app's own report field: how far it turns the picture
    print("giro in the last reports:", sorted({g for g, _ in lines[-15:]}), "· errors:", errors[:3])
    b.close()
    from PIL import Image, ImageChops, ImageStat
    shot = lambda f: f[1] == "_shot"
    i0 = [k for k, f in enumerate(pictures, 1) if shot(f) and f[0] < t_flip][-1]; i1 = [k for k, f in enumerate(pictures, 1) if shot(f) and f[0] > t_flip + 2][-1]
    A = Image.open(shot_path(i0)).convert("L").resize((240, 135)); B = Image.open(shot_path(i1)).convert("L").resize((240, 135))
    d = lambda x, y: ImageStat.Stat(ImageChops.difference(x, y)).mean[0]
    print(f"after vs before: same way {d(A, B):.1f} · upside down {d(A, B.rotate(180)):.1f} (lower = match)")
