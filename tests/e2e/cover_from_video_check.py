"""A visit whose cover is a still spot gets its cover from the video, in the idle re-check. Two stored visits, recorded
5 minutes ago, each with a 4 s video of --photo (the yard with a sparrow at about 310,313-383,364 of 1280x720):
  speck   its cover is the empty floor, the photo of a spot that turned out still (suspectCoverPlace, on the floor at
          the right): the re-check searches the whole video frames, and the frame where it sees the sparrow becomes
          the cover; the floor photo stays among the visit's photos
  bird    its cover shows the sparrow: the re-check leaves it as it is
Chrome headless (WebKit test sessions refuse Blobs in IndexedDB), the «Medio» finder, without ?diag. The video is made
with ffmpeg in the temporary folder. Prints ok/FAIL per check; RESULT: PASS or FAIL (exit code 1).
usage: cover_from_video_check.py --url <the app> --photo <the yard with a sparrow, 1280x720>"""
import argparse, base64, io, os, subprocess, sys, tempfile, time
from PIL import Image
from playwright.sync_api import sync_playwright

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", required=True)
ap.add_argument("--photo", required=True)
A = ap.parse_args()
RECHECK_WAIT_S = 240
FRAME_WIDTH, FRAME_HEIGHT = 1280, 720
SPARROW = (310, 313, 73, 51)
SPECK = (960, 520, 30, 20)
yard = Image.open(A.photo).convert("RGB")
assert yard.size == (FRAME_WIDTH, FRAME_HEIGHT), yard.size
def jpeg_b64(image): out = io.BytesIO(); image.save(out, "JPEG", quality=88); return base64.b64encode(out.getvalue()).decode()
floor_photo = jpeg_b64(yard.crop((800, 400, 1160, 670)))   # the floor around the speck, no bird
bird_photo = jpeg_b64(yard.crop((226, 248, 466, 428)))     # the sparrow in the middle
video_path = os.path.join(tempfile.mkdtemp(), "yard.mp4")
subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-loop", "1", "-i", A.photo, "-t", "4", "-r", "15", "-c:v", "libx264",
                "-pix_fmt", "yuv420p", "-movflags", "+faststart", video_path], check=True)
video = base64.b64encode(open(video_path, "rb").read()).decode()
failures = []
def ok(condition, what, seen=""):
    print(("  ok   " if condition else "  FAIL ") + what + (f"  [{seen}]" if seen != "" else ""), flush=True)
    if not condition: failures.append(what)
fraction = lambda x, y, w, h: {"x": x / FRAME_WIDTH, "y": y / FRAME_HEIGHT, "w": w / FRAME_WIDTH, "h": h / FRAME_HEIGHT}
SEED = """async ([floorPhoto, birdPhoto, video, speckPlace]) => {
  const blob = async (b64, type) => (await fetch(`data:${type};base64,` + b64)).blob();
  const d = await new Promise((ok, fail) => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => ok(r.result); r.onerror = fail; });
  const t = Date.now() - 300000, videoBlob = await blob(video, 'video/mp4');
  const visit = async (k, source, photo, more) => ({id: t + k * 1000, recordedAt: t + k * 1000, durationSeconds: 4, blob: videoBlob,
    photo: await blob(photo, 'image/jpeg'), thumb: 'data:image/jpeg;base64,' + photo, photos: [], confidence: 0.5, species: null,
    otherSpecies: [], extras: [], saved: false, rotationDegrees: 0, rotationFixed: true, source, ...more});
  const seeded = [await visit(0, 'speck', floorPhoto, {birdBox: speckPlace, suspectCoverPlace: speckPlace}), await visit(1, 'bird', birdPhoto, {})];
  await new Promise(ok => { const tx = d.transaction('clips', 'readwrite'); seeded.forEach(v => tx.objectStore('clips').put(v)); tx.oncomplete = ok; }); }"""
# every stored visit with its «visit-change:» record laid over it, as the app reads them
READ = """async () => { const d = await new Promise(ok => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => ok(r.result); });
  const all = await new Promise(ok => { const tx = d.transaction(['clips', 'kv']), o = {}; tx.objectStore('clips').getAll().onsuccess = e => o.c = e.target.result; tx.objectStore('kv').getAll(IDBKeyRange.bound('visit-change:', 'visit-change:\\uffff')).onsuccess = e => o.k = e.target.result; tx.oncomplete = () => { const m = new Map(o.k.map(x => [String(x.id), x])); ok(o.c.map(c => ({...c, ...(m.get(String(c.id)) || {}), blob: c.blob}))); }; });
  const size = async b => { if (!b) return null; const i = await createImageBitmap(b); return [i.width, i.height]; };
  return Object.fromEntries(await Promise.all(all.map(async c => [c.source, {counted: !!c.countedAt, coverFromVideo: c.coverFromVideo || null,
    suspectCoverPlace: c.suspectCoverPlace || null, uncertainBird: !!c.uncertainBird, cover: await size(c.photo), coverBytes: c.photo ? c.photo.size : 0,
    photoBytes: (c.photos || []).map(f => f.photo ? f.photo.size : 0)}]))); }"""

with sync_playwright() as p:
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
    pg.goto(A.url, wait_until="load"); pg.wait_for_timeout(1500)
    pg.click("#tab-settings")
    pg.click("#settings-tab-species")
    pg.wait_for_selector('.finder-option[data-id="medium"] [data-action=delete]', timeout=120000)
    pg.evaluate(SEED, [floor_photo, bird_photo, video, fraction(*SPECK)])
    before = pg.evaluate(READ)
    pg.reload(wait_until="load"); pg.wait_for_timeout(1500)
    pg.click("#tab-watch"); pg.click("#watch-toggle"); pg.wait_for_timeout(3000); pg.click("#tab-visits")   # observing an empty yard: quiet
    started = time.time()
    while time.time() - started < RECHECK_WAIT_S and not all(v["counted"] for v in pg.evaluate(READ).values()): pg.wait_for_timeout(2000)
    print(f"  the re-check counted the visits in {time.time() - started:.0f} s", flush=True)
    v = pg.evaluate(READ); print("visits after the re-check:", v)
    speck, bird = v["speck"], v["bird"]
    ok(speck["counted"] and bird["counted"], "the re-check looked at both visits")
    found = speck["coverFromVideo"]
    ok(bool(found), "speck: its cover now comes from the video", found)
    if found:
        sx, sy, sw, sh = SPARROW
        cx, cy = (found["x"] + found["w"] / 2) * FRAME_WIDTH, (found["y"] + found["h"] / 2) * FRAME_HEIGHT
        ok(sx - sw / 2 <= cx <= sx + sw * 1.5 and sy - sh / 2 <= cy <= sy + sh * 1.5,
           "speck: the new cover is around the sparrow, not the floor", (round(cx), round(cy)))
    ok(speck["suspectCoverPlace"] is None and not speck["uncertainBird"], "speck: no longer doubtful, and it does not ask «¿Era un pajarito?»", speck)
    ok(speck["coverBytes"] != before["speck"]["coverBytes"] and before["speck"]["coverBytes"] in speck["photoBytes"],
       "speck: a new cover, and the floor photo kept among the visit's photos", (speck["coverBytes"], speck["photoBytes"]))
    ok(speck["cover"] and abs(speck["cover"][0] / speck["cover"][1] - 4 / 3) < 0.02, "speck: the new cover is 4:3", speck["cover"])
    ok(bird["coverFromVideo"] is None and bird["coverBytes"] == before["bird"]["coverBytes"], "bird: its cover shows the bird and stays", bird)
    for line in diag_lines:
        if "photos rechecked" in line: print("  ", line[9:240])
    browser.close()
print("RESULT:", "FAIL " + " | ".join(failures) if failures else "PASS")
sys.exit(1 if failures else 0)
