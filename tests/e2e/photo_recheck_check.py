"""Visit photos in the idle re-check: it re-centres a cover where the bird sat at the edge (the «bread» case), and a
visit whose photos show no bird is not counted as a bird. Three stored visits, recorded 5 minutes ago, on a device
whose history has 40 «Gorrión común» visits (a name the app no longer trusts by itself):
  bread   the sparrow at the left edge of the photo, unnamed
  floor   the empty floor, unnamed
  named   the empty floor, named «Gorrión común»
- at home (?diag) the second finder («Afinado») decides every visit, whatever its name: bread is listed; floor and named
  are folded «sin confirmar» at the end of the list, and no card asks «¿Era un ave?»;
- without ?diag (no second finder) the re-check asks «¿Era un ave?» on floor only: a sure species name is a bird.
Chrome headless (WebKit test sessions refuse Blobs in IndexedDB). The photos are cut from --photo (the yard with a
sparrow at about 310,313-383,364 of 1280x720). Prints ok/FAIL per check; RESULT: PASS or FAIL (exit code 1).
usage: photo_recheck_check.py --url <the app> --photo <the yard with a sparrow>"""
import argparse, base64, io, os, sys, tempfile, time
from PIL import Image
from playwright.sync_api import sync_playwright

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", required=True)
ap.add_argument("--photo", required=True)
A = ap.parse_args()
RECHECK_WAIT_S = 240
yard = Image.open(A.photo).convert("RGB")
def jpeg_b64(image): out = io.BytesIO(); image.save(out, "JPEG", quality=88); return base64.b64encode(out.getvalue()).decode()
edge_photo = jpeg_b64(yard.crop((290, 250, 650, 520)))    # bird at the left edge, crumbs and floor in the middle
floor_photo = jpeg_b64(yard.crop((800, 400, 1160, 670)))  # empty floor only
failures = []
def ok(condition, what, seen=""):
    print(("  ok   " if condition else "  FAIL ") + what + (f"  [{seen}]" if seen != "" else ""), flush=True)
    if not condition: failures.append(what)
SEED = """async ([edgePhoto, floorPhoto]) => {
  localStorage.setItem('pajaritos-history', JSON.stringify([...Array(40)].map((_, k) => [Date.now() - 86400e3 + k * 60e3, 8, ['Gorrión común'], 2, 1])));
  const blob = async b64 => (await fetch('data:image/jpeg;base64,' + b64)).blob();
  const d = await new Promise((ok, fail) => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => ok(r.result); r.onerror = fail; });
  const t = Date.now() - 300000, video = new Blob([new Uint8Array(64)], {type: 'video/mp4'});
  const visit = async (k, source, photo, species) => ({id: t + k * 1000, recordedAt: t + k * 1000, durationSeconds: 5, blob: video, photo: await blob(photo),
    thumb: 'data:image/jpeg;base64,' + photo, photos: [], confidence: 0.5, species, otherSpecies: [], extras: [], saved: false, source});
  const sparrow = {i: -1, sci: 'Passer domesticus', en: 'House Sparrow', es: 'Gorrión común', confidence: 0.95, sure: true};
  const seeded = [await visit(0, 'bread', edgePhoto, null), await visit(1, 'floor', floorPhoto, null), await visit(2, 'named', floorPhoto, sparrow)];
  await new Promise(ok => { const tx = d.transaction('clips', 'readwrite'); seeded.forEach(v => tx.objectStore('clips').put(v)); tx.oncomplete = ok; }); }"""
# every stored visit with its «visit-change:» record laid over it, as the app reads them
READ = """async () => { const d = await new Promise(ok => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => ok(r.result); });
  const all = await new Promise(ok => { const tx = d.transaction(['clips', 'kv']), o = {}; tx.objectStore('clips').getAll().onsuccess = e => o.c = e.target.result; tx.objectStore('kv').getAll(IDBKeyRange.bound('visit-change:', 'visit-change:\\uffff')).onsuccess = e => o.k = e.target.result; tx.oncomplete = () => { const m = new Map(o.k.map(x => [String(x.id), x])); ok(o.c.map(c => ({...c, ...(m.get(String(c.id)) || {}), blob: c.blob}))); }; });
  return Object.fromEntries(all.map(c => [c.source, {uncertainBird: !!c.uncertainBird, rechecked: !!c.recheckedAt, counted: !!c.countedAt,
    unconfirmed: c.unconfirmed === undefined ? null : c.unconfirmed, by: c.confirmation ? c.confirmation.by : null, cover: c.photo ? c.photo.size : 0}])); }"""
LIST = """() => { const d = document.querySelector('#visit-list details.is-unconfirmed');
  return {listed: document.querySelectorAll('#visit-list > .visit-grid .visit-card').length, fold: d ? d.querySelector('summary').textContent : null,
    asking: document.querySelectorAll('#visit-list > .visit-grid .visit-card .doubt-bar').length}; }"""

def session(p, query):
    diag_lines = []
    browser = p.chromium.launch(headless=True, channel="chrome")
    ctx = browser.new_context(locale="es-AR", viewport={"width": 390, "height": 844}, permissions=["camera"])
    ctx.add_init_script("""localStorage.setItem('pajaritos-tour', '1');
      if (!localStorage.getItem('pajaritos-settings')) localStorage.setItem('pajaritos-settings', JSON.stringify({startDelaySeconds: '0', finderId: 'medium'}));
      // WebKit may drop navigator.mediaDevices, and the stand-in with it, while nothing holds it
      window.__heldMediaDevices = navigator.mediaDevices;
      navigator.mediaDevices.getUserMedia = async () => { const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const g = c.getContext('2d');
        (function d() { g.fillStyle = '#b9b4aa'; g.fillRect(0, 0, 1280, 720); requestAnimationFrame(d); })(); return c.captureStream(15); };""")
    pg = ctx.new_page()
    pg.route("**/_*", lambda r: (diag_lines.append(r.request.post_data or "") if "/_diag" in r.request.url else None, r.fulfill(status=204, body=""))[1])
    pg.goto(A.url + query, wait_until="load"); pg.wait_for_timeout(1500)
    pg.click("#tab-settings")
    pg.click("#settings-tab-species")
    pg.wait_for_selector('.finder-option[data-id="medium"] [data-action=delete]', timeout=120000)
    pg.evaluate(SEED, [edge_photo, floor_photo])
    pg.reload(wait_until="load"); pg.wait_for_timeout(1500)
    pg.click("#tab-watch"); pg.click("#watch-toggle"); pg.wait_for_timeout(3000); pg.click("#tab-visits")   # observing an empty yard: quiet
    started = time.time()
    while time.time() - started < RECHECK_WAIT_S and not all(v["counted"] for v in pg.evaluate(READ).values()): pg.wait_for_timeout(2000)
    print(f"  the re-check counted the visits in {time.time() - started:.0f} s", flush=True)
    for line in diag_lines:
        if "photos rechecked" in line or "two-step" in line: print("  ", line[9:200])
    return browser, pg

with sync_playwright() as p:
    print("-- at home (?diag): the second finder decides every visit", flush=True)
    browser, pg = session(p, "?diag")
    v = pg.evaluate(READ); print("visits after the re-check:", v)
    ok(all(x["rechecked"] for x in v.values()), "the re-check looked at the three visits")
    ok(v["bread"]["unconfirmed"] is False and v["bread"]["by"] == "second-finder", "bread: the second finder sees the sparrow, listed", v["bread"])
    ok(v["floor"]["unconfirmed"] is True and not v["floor"]["uncertainBird"], "floor: no bird, folded «sin confirmar» (not asked)", v["floor"])
    ok(v["named"]["unconfirmed"] is True and v["named"]["by"] != "usual-name" and not v["named"]["uncertainBird"],
       "named: no bird, folded too: a usual visitor's name does not confirm it", v["named"])
    s = pg.evaluate(LIST); print("cards asking «¿Era un ave?»:", s["asking"])
    ok(s["listed"] == 1 and s["fold"] == "2 visitas sin confirmar" and s["asking"] == 0, "the list: bread, and «2 visitas sin confirmar» folded", s)
    pg.screenshot(path=os.path.join(tempfile.gettempdir(), "photo_recheck_visits.png"))
    browser.close()
    print("-- without ?diag: no second finder", flush=True)
    browser, pg = session(p, "")
    v = pg.evaluate(READ); print("visits after the re-check:", v)
    ok(all(x["unconfirmed"] is None and x["by"] is None for x in v.values()), "nothing is folded or confirmed by itself")
    ok(v["floor"]["uncertainBird"] and not v["named"]["uncertainBird"] and not v["bread"]["uncertainBird"],
       "floor asks «¿Era un ave?»; named and bread do not", {k: x["uncertainBird"] for k, x in v.items()})
    s = pg.evaluate(LIST); print("cards asking «¿Era un ave?»:", s["asking"])
    ok(s["listed"] == 3 and s["fold"] is None and s["asking"] == 1, "the list: all three, one card asking", s)
    browser.close()
print("RESULT:", "FAIL " + " | ".join(failures) if failures else "PASS")
sys.exit(1 if failures else 0)
