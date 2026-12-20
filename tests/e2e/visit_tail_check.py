"""The empty tail of a visit: after the bird leaves, «keeps recording: motion where it was» must not keep a video
going for long when a plant moves in the wind next to where the bird was.

A fake camera shows the yard (--photo); the sparrow stays --bird-ms ms and leaves, and from then on a «plant» (a
few leaf-sized dark patches that jump around within ~100 px of where the bird was, every 200 ms) keeps moving there.
Per run it prints the saved video's length and the empty tail: how long it went on after the bird left (from the
visit's start time and the video's length), and how many «motion» / «faint bird» keep-alive lines the app logged.
«post» (the seconds a visit goes on after the bird) is --post.
usage: visit_tail_check.py --url <the app> --photo <the yard with a sparrow> [--post 2] [--times 3]   (the «Liviano» finder)
"""
import argparse, base64, json, time
from playwright.sync_api import sync_playwright

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", required=True)
ap.add_argument("--photo", required=True, help="the yard with a sparrow, 1280x720")
ap.add_argument("--post", type=int, default=2)
ap.add_argument("--bird-ms", type=int, default=3000)
ap.add_argument("--times", type=int, default=3)
a = ap.parse_args()
b64 = base64.b64encode(open(a.photo, "rb").read()).decode()
CAMERA = """
(() => {
  // WebKit may drop navigator.mediaDevices, and the stand-in with it, while nothing holds it
  window.__heldMediaDevices = navigator.mediaDevices;
  navigator.mediaDevices.getUserMedia = async () => {
    const im = new Image(); im.src = 'data:image/jpeg;base64,%s'; await im.decode();
    const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const g = c.getContext('2d');
    let k = 0, leaves = [], movedAt = 0; (function d() { g.drawImage(im, 0, 0, 1280, 720);
      if (!window.__bird) g.drawImage(im, 430, 295, 120, 100, 290, 295, 120, 100);
      if (window.__plant) { if (performance.now() - movedAt > 200) { movedAt = performance.now();
          leaves = [...Array(3)].map(() => [345 - 100 + Math.random() * 200, 345 - 90 + Math.random() * 180]); }
        g.fillStyle = '#1d2a12'; for (const [x, y] of leaves) g.fillRect(x - 12, y - 8, 24, 16); }
      g.fillStyle = 'rgba(0,0,0,0.02)'; g.fillRect(k++ %% 9, 0, 3, 3); requestAnimationFrame(d); })();
    return c.captureStream(15);
  };
  localStorage.setItem('pajaritos-tour', '1');
  localStorage.setItem('pajaritos-settings', JSON.stringify({startDelaySeconds: '0', finderId: 'basic', postrollSeconds: '%d'}));
})();
""" % (b64, a.post)
ANALYZE = """async ([leftAt]) => {
  const d = await new Promise(ok => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => ok(r.result); });
  const all = await new Promise(ok => { const q = d.transaction('clips').objectStore('clips').getAll(); q.onsuccess = () => ok(q.result); });
  const out = [];
  for (const c of all.sort((x, y) => x.id - y.id)) {
    const v = document.createElement('video'); v.muted = true; v.src = URL.createObjectURL(c.blob);
    await new Promise(ok => { v.onloadeddata = ok; v.onerror = ok; setTimeout(ok, 5000); });
    if (!isFinite(v.duration)) { v.currentTime = 1e9; await new Promise(ok => { v.onseeked = ok; setTimeout(ok, 3000); }); }
    const durationSeconds = v.duration;
    out.push({dur_s: Math.round(durationSeconds * 10) / 10, empty_tail_s: Math.round((c.recordedAt / 1000 + durationSeconds - leftAt / 1000) * 10) / 10});
  }
  return out; }"""
tails = []
with sync_playwright() as p:
    for run in range(a.times):
        b = p.chromium.launch(headless=True, channel="chrome")
        ctx = b.new_context(viewport={"width": 393, "height": 852}, permissions=["camera"])
        ctx.add_init_script(CAMERA); pg = ctx.new_page(); diag = []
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
        pg.click("#tab-watch"); pg.wait_for_timeout(500); pg.click("#watch-toggle"); pg.wait_for_timeout(10000)
        pg.evaluate("window.__bird = true"); pg.wait_for_timeout(a.bird_ms); left_at = pg.evaluate("window.__bird = false; window.__plant = true; Date.now()")
        t0 = time.time()
        while time.time() - t0 < 30 and not any("video ends" in d for d in diag): pg.wait_for_timeout(500)
        pg.evaluate("window.__plant = false"); pg.wait_for_timeout(3000)
        r = pg.evaluate(ANALYZE, [left_at])
        print(f"run {run + 1}:", json.dumps(r), "·", sum("motion where it was" in d for d in diag), "«motion» lines ·",
              sum("faint bird where it was" in d for d in diag), "«faint bird» lines")
        tails += [x["empty_tail_s"] for x in r[:1] if x["empty_tail_s"] is not None]
        b.close()
print("SUMMARY", json.dumps({"url": a.url, "postrollSeconds": a.post, "empty_tail_s": tails}))
