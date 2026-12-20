"""A long visit split into parts: with «1 minuto como máximo», a sparrow that stays ~80 s (hopping by
the tray: a perfectly still box stops counting after 30 s since v102) gives
two videos. Before the fix the visit ended at the cut and the next part started from the next look with a new recorder
(a gap, and on Safari ~1.2 s more with no frames); now the next part's recorder starts 2 s before the cut.
Prints each saved part's start, length and the gap (negative: overlap) between part 1's end and part 2's start.
usage: visit_parts_check.py --url <the app> --photo <the yard with a sparrow> [--seconds 80]   (the «Liviano» finder)
"""
import argparse, base64, json, time
from playwright.sync_api import sync_playwright

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", required=True)
ap.add_argument("--photo", required=True, help="the yard with a sparrow, 1280x720")
ap.add_argument("--seconds", type=int, default=80, help="how long the sparrow stays")
a = ap.parse_args()
b64 = base64.b64encode(open(a.photo, "rb").read()).decode()
CAMERA = """
// WebKit may drop navigator.mediaDevices, and the stand-in with it, while nothing holds it
window.__heldMediaDevices = navigator.mediaDevices;
navigator.mediaDevices.getUserMedia = async () => {
  const im = new Image(); im.src = 'data:image/jpeg;base64,%s'; await im.decode();
  const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const g = c.getContext('2d');
  // the sparrow hops back and forth by the tray while it is there (since v102 a box that never moves stops counting)
  let k = 0; (function d() { g.drawImage(im, 0, 0, 1280, 720); g.drawImage(im, 430, 295, 120, 100, 290, 295, 120, 100);
    if (window.__bird) g.drawImage(im, 290, 295, 120, 100, 290 + Math.round(20 * Math.sin(performance.now() / 600)), 295, 120, 100);
    g.fillStyle = 'rgba(0,0,0,0.02)'; g.fillRect(k++ %% 9, 0, 3, 3); requestAnimationFrame(d); })();
  return c.captureStream(15);
};
localStorage.setItem('pajaritos-tour', '1');
localStorage.setItem('pajaritos-settings', JSON.stringify({startDelaySeconds: '0', finderId: 'basic', postrollSeconds: '2', maxVisitSeconds: '60'}));
""" % b64
with sync_playwright() as p:
    b = p.chromium.launch(headless=True, channel="chrome")
    ctx = b.new_context(viewport={"width": 393, "height": 852}, permissions=["camera"])
    ctx.add_init_script(CAMERA); pg = ctx.new_page(); errors, diag = [], []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    def answer(r):
        if "/_diag" in r.request.url and r.request.post_data: diag.append(r.request.post_data[9:])
        r.fulfill(status=204, body="")
    pg.route("**/_*", answer)
    pg.goto(a.url + "?diag", wait_until="load"); pg.wait_for_timeout(2000)
    pg.click("#tab-settings")
    pg.click("#settings-tab-species")
    pg.wait_for_selector('.finder-option[data-id="lightweight"]')
    if pg.query_selector('.finder-option[data-id="lightweight"] [data-action=download]'): pg.click('.finder-option[data-id="lightweight"] [data-action=download]')
    pg.wait_for_selector('.finder-option[data-id="lightweight"] [data-action=delete]', timeout=120000)
    pg.click("#tab-watch"); pg.wait_for_timeout(500); pg.click("#watch-toggle"); pg.wait_for_timeout(8000)
    pg.evaluate("window.__bird = true"); pg.wait_for_timeout(a.seconds * 1000); pg.evaluate("window.__bird = false")
    t0 = time.time()
    while time.time() - t0 < 20 and sum("video ends" in d for d in diag) < 2: pg.wait_for_timeout(500)
    pg.wait_for_timeout(4000)
    parts = pg.evaluate("""async () => { const d = await new Promise(ok => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => ok(r.result); });
      const all = await new Promise(ok => { const q = d.transaction('clips').objectStore('clips').getAll(); q.onsuccess = () => ok(q.result); });
      const out = [];
      for (const c of all.sort((x, y) => x.id - y.id)) { const v = document.createElement('video'); v.muted = true; v.src = URL.createObjectURL(c.blob);
        await new Promise(ok => { v.onloadedmetadata = ok; v.onerror = ok; setTimeout(ok, 5000); });
        if (v.duration === Infinity) { v.currentTime = 1e9; await new Promise(ok => { v.onseeked = ok; setTimeout(ok, 3000); }); }
        out.push({start: c.recordedAt, dur_s: Math.round(v.duration * 100) / 100}); }
      return out; }""")
    for d in diag:
        if "video starts" in d or "video ends" in d: print("  ", d[:120])
    gaps = [round((parts[i + 1]["start"] - parts[i]["start"]) / 1000 - parts[i]["dur_s"], 2) for i in range(len(parts) - 1)]
    print("SUMMARY", json.dumps({"url": a.url, "parts": parts, "gap_s_between_parts": gaps, "errors": errors[:3]}))
    b.close()
