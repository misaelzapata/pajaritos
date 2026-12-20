"""Resumen: pick one or several species (chips). Three visits (Hornero, Benteveo, Gorrión común): no chip = all three;
two chips = those two; the video is made and its file name carries both. A computer downloads the video: its share
sheet (a stand-in here, as a Mac's browsers have one) stays unused. Saves a screenshot of the chosen chips in the
temporary folder.
usage: summary_species_check.py --url <the app>"""
import argparse
import os
import tempfile
from playwright.sync_api import sync_playwright

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", required=True)
URL = ap.parse_args().url
MAKE_VISITS = """async (species) => {
  const type = ['video/mp4','video/webm;codecs=vp8','video/webm'].find(x => MediaRecorder.isTypeSupported(x));
  const nextFrame = () => new Promise(r => requestAnimationFrame(r));
  const db = await new Promise((res, rej) => { const o = indexedDB.open('pajaritos', 2); o.onsuccess = () => res(o.result); o.onerror = rej; });
  let n = 0;
  for (const [es, en, color] of species) {
    const cv = document.createElement('canvas'); cv.width = 640; cv.height = 360; const g = cv.getContext('2d');
    const r = new MediaRecorder(cv.captureStream(30), {mimeType: type}), pieces = [];
    r.ondataavailable = e => e.data.size && pieces.push(e.data); const stopped = new Promise(res => r.onstop = res);
    r.start(500); const t0 = performance.now();
    while (performance.now() - t0 < 3000) { const k = (performance.now() - t0) / 3000;
      g.fillStyle = '#4a7a3a'; g.fillRect(0, 0, 640, 360); g.fillStyle = color; g.beginPath(); g.ellipse(100 + 400 * k, 200, 30, 20, 0, 0, 7); g.fill(); await nextFrame(); }
    r.stop(); await stopped;
    const c = {id: Date.now() + n, recordedAt: Date.now() - 600000 + n * 60000, blob: new Blob(pieces, {type: type}),
      photo: await new Promise(res => cv.toBlob(res, 'image/jpeg', 0.8)), thumb: cv.toDataURL('image/jpeg', 0.5), metadataStripped: true, durationSeconds: 3,
      species: {es, en, sure: true}, maxBirds: 1};
    await new Promise((res, rej) => { const tx = db.transaction('clips', 'readwrite'); tx.objectStore('clips').put(c); tx.oncomplete = res; tx.onerror = rej; });
    n++;
  }
  db.close(); return n;
}"""
with sync_playwright() as p:
    b = p.chromium.launch(headless=True, channel="chrome", args=["--autoplay-policy=no-user-gesture-required"])
    ctx = b.new_context(viewport={"width": 393, "height": 852}, locale="es-AR")
    ctx.add_init_script("localStorage.setItem('pajaritos-tour','1')")
    pg = ctx.new_page(); errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(URL, wait_until="load"); pg.wait_for_timeout(1200)
    print("visits made:", pg.evaluate(MAKE_VISITS, [["Hornero", "Rufous Hornero", "#a0522d"], ["Benteveo", "Great Kiskadee", "#e0c020"], ["Gorrión común", "House Sparrow", "#7a5a3a"]]))
    pg.reload(wait_until="load"); pg.wait_for_timeout(1500)
    pg.evaluate("() => { window.__shared = null; navigator.canShare = () => true; navigator.share = async d => { window.__shared = d.files[0]; }; }")
    pg.click("#tab-visits"); pg.wait_for_timeout(400)
    pg.click("#reel-open"); pg.wait_for_timeout(500)
    chips = pg.locator("#reel-species button")
    print("chips:", [chips.nth(i).inner_text() for i in range(chips.count())])
    print("none chosen:", pg.inner_text("#reel-info"))
    pg.locator("#reel-species button", has_text="Hornero").click(); pg.wait_for_timeout(200)
    pg.locator("#reel-species button", has_text="Benteveo").click(); pg.wait_for_timeout(200)
    print("Hornero + Benteveo:", pg.inner_text("#reel-info"), "· pressed:", [chips.nth(i).inner_text() for i in range(chips.count()) if chips.nth(i).get_attribute("aria-pressed") == "true"])
    pg.select_option("#reel-speed", "8"); pg.select_option("#reel-seconds", "5"); pg.wait_for_timeout(200)
    pg.screenshot(path=os.path.join(tempfile.gettempdir(), "summary_species.png"))
    pg.click("#reel-create")
    pg.wait_for_selector("#reel-save:not([hidden])", timeout=60000)
    with pg.expect_download(timeout=30000) as download:
        pg.click("#reel-save")
    print("downloaded:", {"name": download.value.suggested_filename, "kb": round(os.path.getsize(download.value.path()) / 1024)},
          "· share sheet used:", pg.evaluate("!!window.__shared"))
    pg.locator("#reel-species button", has_text="Todas las especies").click(); pg.wait_for_timeout(200)
    print("back to all:", pg.inner_text("#reel-info"))
    print("errors:", errors); b.close()
