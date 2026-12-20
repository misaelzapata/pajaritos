"""During a visit the app keeps several candidate photos; the cover is the best (the bird biggest and clearest).
The fake camera zooms into the sparrow of --photo over 8 s.
usage: cover_photo_check.py --url <the app> --photo <the yard with a sparrow, 1280x720>"""
import argparse, base64
from playwright.sync_api import sync_playwright
ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", required=True)
ap.add_argument("--photo", required=True)
A = ap.parse_args()
b64 = base64.b64encode(open(A.photo, "rb").read()).decode()
CAMERA = """
// WebKit may drop navigator.mediaDevices, and the stand-in with it, while nothing holds it
window.__heldMediaDevices = navigator.mediaDevices;
navigator.mediaDevices.getUserMedia = async () => {
  const im = new Image(); im.src = 'data:image/jpeg;base64,%s'; await im.decode();
  const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const g = c.getContext('2d'), t0 = performance.now();
  (function d(){ const k = 1 + Math.min(1, (performance.now() - t0) / 8000) * 1.2, cx = 346, cy = 338;   // zoom towards the sparrow
    g.setTransform(k, 0, 0, k, cx - cx * k, cy - cy * k); g.drawImage(im, 0, 0); g.setTransform(1, 0, 0, 1, 0, 0); requestAnimationFrame(d); })();
  return c.captureStream(15); };
localStorage.setItem('pajaritos-tour', '1');
if (!localStorage.getItem('pajaritos-settings')) localStorage.setItem('pajaritos-settings', JSON.stringify({startDelaySeconds: '0', finderId: 'medium'}));
""" % b64
with sync_playwright() as p:
    b = p.chromium.launch(headless=True, channel="chrome")
    ctx = b.new_context(viewport={"width": 390, "height": 844}, locale="es-AR", permissions=["camera"]); ctx.add_init_script(CAMERA); pg = ctx.new_page()
    pg.goto(A.url, wait_until="load"); pg.wait_for_timeout(1200)
    pg.click("#tab-settings")
    pg.click("#settings-tab-species")
    pg.wait_for_selector('.finder-option[data-id="medium"] [data-action=delete]', timeout=120000)
    pg.click("#tab-watch"); pg.click("#watch-toggle")
    pg.wait_for_function("() => /Grabando/.test(document.getElementById('camera-view').innerText)", timeout=60000)
    pg.wait_for_timeout(11000); pg.click("#watch-toggle"); pg.wait_for_timeout(5000)
    r = pg.evaluate("""async () => { const d = await new Promise(ok => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => ok(r.result); });
      const all = await new Promise(ok => { const tx = d.transaction(['clips', 'kv']), o = {}; tx.objectStore('clips').getAll().onsuccess = e => o.c = e.target.result; tx.objectStore('kv').getAll(IDBKeyRange.bound('visit-change:', 'visit-change:\\uffff')).onsuccess = e => o.k = e.target.result; tx.oncomplete = () => { const m = new Map(o.k.map(x => [String(x.id), x])); ok(o.c.map(c => ({...c, ...(m.get(String(c.id)) || {}), blob: c.blob}))); }; }); // the record and its «visit-change:» (v97)
      const dims = async b => { if (!b) return null; const i = await createImageBitmap(b); return [i.width, i.height]; };
      return Promise.all(all.map(async c => ({durationSeconds: c.durationSeconds, cover: await dims(c.photo), otherPhotos: await Promise.all((c.photos || []).map(f => dims(f.photo))),
        qualities: (c.photos || []).map(f => Math.round(f.quality * 100) / 100)}))); }""")
    print("saved visit(s):", r)
    pg.click("#tab-visits"); pg.click("#show-photos"); pg.wait_for_timeout(800)
    print("photo cards in «Fotos»:", pg.evaluate("document.querySelectorAll('.photo-card').length"))
    b.close()
