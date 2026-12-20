"""What a version bump costs a phone: bytes downloaded by the service worker's update, and what
stays in Cache Storage.

Serves a copy of an app folder from this script (its own server, which counts the bytes of every answer; like Python's
http.server, and like Multivista, it answers «304 Not Modified» to If-Modified-Since), installs the app in headless
Chrome, then names the next version in the copy (the service worker's and the page's, and one byte more in the file
that names the page's) and lets the installed app update. Prints the bytes of the first install and of the update
(with the files that were downloaded again), the caches and their sizes after the update, and whether the libraries
and models still load offline.
With --after DIR, the update is to DIR instead (e.g. an older release installed, updated to this branch): only the files whose
content differs are copied over, as a host with content ETags (Cloudflare Pages) would answer.
usage: update_bytes_check.py APP_DIR --port N [--after DIR]   (the Argentine model included if present)
"""
import argparse, http.server, json, pathlib, shutil, sys, tempfile, threading, time
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))
from app_source import AppSource
from releases import version_rewrites

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("app")
ap.add_argument("--port", type=int, required=True, help="a free port for this script's own server")
ap.add_argument("--after", default="")
a = ap.parse_args()
tmp = pathlib.Path(tempfile.mkdtemp(prefix="update_bytes_"))
DIR = tmp / "app"
shutil.copytree(a.app, DIR, ignore=shutil.ignore_patterns("finderId"))  # (the downloadable finders aren't part of it)
LOG, lock = [], threading.Lock()

class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s, *x, **k): super().__init__(*x, directory=str(DIR), **k)
    def send_response(s, code, message=None):
        s._code = code
        if code == 304:
            with lock: LOG.append((s.path, 304, 0))
        super().send_response(code, message)
    def copyfile(s, src, dst):
        n = 0
        while True:
            b = src.read(1 << 16)
            if not b: break
            dst.write(b); n += len(b)
        with lock: LOG.append((s.path, getattr(s, "_code", 200), n))
    def log_message(s, *x): pass

server = http.server.ThreadingHTTPServer(("127.0.0.1", a.port), H)
threading.Thread(target=server.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{a.port}/"
v0 = int(AppSource(DIR).search(r"'pajaritos-v(\d+)'")[1])

def wait_for_version(pg, v, seconds=180):
    t0 = time.time()
    while time.time() - t0 < seconds:
        try:
            ks = pg.evaluate("caches.keys()")
            ready = pg.evaluate("navigator.serviceWorker.getRegistration().then(r => !!r && !!r.active && !r.installing && !r.waiting)")
            if f"pajaritos-v{v}" in ks and ready: return ks
        except Exception:
            pass
        time.sleep(1)
    raise SystemExit(f"pajaritos-v{v} never installed")

def summary(log):
    downloads = [(p, n) for p, c, n in log if c == 200 and n]
    return {"requests": len(log), "bytes": sum(n for _, _, n in log), "not_modified_304": sum(1 for _, c, _ in log if c == 304),
            "downloaded": len(downloads), "biggest": sorted(downloads, key=lambda x: -x[1])[:6]}

CACHE_SIZES = """async () => { const out = {};
  for (const k of await caches.keys()) { const c = await caches.open(k); let s = 0, n = 0;
    for (const q of await c.keys()) { const r = await c.match(q); s += (await r.blob()).size; n++; } out[k] = [n, Math.round(s / 1e5) / 10 + ' MB']; }
  return out; }"""
with sync_playwright() as p:
    b = p.chromium.launch(headless=True, channel="chrome")
    ctx = b.new_context(viewport={"width": 393, "height": 852}, timezone_id="America/Argentina/Cordoba")
    ctx.add_init_script("localStorage.setItem('pajaritos-tour','1')")
    pg = ctx.new_page()
    pg.goto(URL, wait_until="load")
    wait_for_version(pg, v0); time.sleep(3)
    with lock: first = list(LOG); LOG.clear()
    print("first install:", json.dumps(summary(first)))
    # a new version: only the page changes, as most releases (or the files of --after that differ)
    if a.after:
        for f in pathlib.Path(a.after).rglob("*"):
            if f.is_file() and "buscador" not in f.parts:
                d = DIR / f.relative_to(a.after)
                if not d.exists() or d.read_bytes() != f.read_bytes(): d.parent.mkdir(parents=True, exist_ok=True); shutil.copy(f, d)
    # the copy names the next version, whichever version its files name now; the file that names the page's version
    # gets one byte more, so that its length changes too
    copy = AppSource(DIR)
    (worker, worker_raised), (page, page_raised) = version_rewrites(copy, f"v{v0 + 1}")
    copy.rewrite([(worker, worker_raised), (page, page_raised + " ")])
    try: pg.evaluate("navigator.serviceWorker.getRegistration().then(r => r.update())")
    except Exception: pass
    ks = wait_for_version(pg, v0 + 1); time.sleep(5)
    with lock: update = list(LOG); LOG.clear()
    print("update:", json.dumps(summary(update)))
    print("caches after the update:", json.dumps(pg.evaluate(CACHE_SIZES)))
    ctx.set_offline(True)
    pg.reload(wait_until="load"); time.sleep(2)
    offline = pg.evaluate("""async () => { const r = {}, species = await fetch('models/birds_ar.json').then(x => x.ok ? x.json() : null).catch(() => null);
      for (const u of ['lib/tf.min.js', 'models/coco/round34/model.json', 'models/coco/round34/group1-shard1of5', 'lib/ort/ort-wasm-simd.wasm', ...(species ? ['models/' + species.file] : []), 'index.html', 'icons/icon-28.png'])
      { try { const x = await fetch(u); r[u] = x.ok ? (await x.blob()).size : x.status; } catch(e){ r[u] = 'error'; } } return r; }""")
    print("offline after the update:", json.dumps(offline), "· page title:", pg.title())
    b.close()
server.shutdown(); shutil.rmtree(tmp, ignore_errors=True)
