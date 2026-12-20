"""Every species in a visit, and the birds in each photo (a visit where a great kiskadee flies in next to a sparrow).

usage: species_check.py replay|photos|video|together --url <the app> --fixtures DIR [--finder basic|lightweight]
                        [--screenshot out.png] [--dump DIR]

Fixtures (DIR, the fixtures' e2e/species/), recordings of one home camera:
  visit.mp4     the visit (720p, 4.5 s): a sparrow at the tray, a great kiskadee lands
  sparrow.jpg   that visit's only photo (the sparrow)
  kiskadee.jpg  the photo of the visit before it (a great kiskadee)
  yard.jpg      the yard with no bird (1280x720)

replay:   a fake camera shows the empty yard, plays the visit once, then the empty yard again. Prints what the app said
          while recording (?diag lines), the saved visit, and the visit after the idle re-check.
video:    the visit put in the app's storage as the phone saved it: named «Gorrión común», its video, its area, and its
          only photo (the sparrow). The idle re-check must find the kiskadee («Benteveo») in the video's frames.
photos:   the same, plus the kiskadee photo as the visit's second photo: the idle re-check must find it in the photos.
together: the same, but the cover is one picture with both birds side by side (the sparrow photo and the kiskadee
          photo): the re-check must count 2 birds in it, and the card must say «2 aves» and the captions «2 pajaritos».
All wait for the idle re-check (45 s of quiet while observing the empty yard) and print the visit's names, bird
counts, the card and the captions, and the re-check's time per photo and per frame; video, photos and together end
with PASS or FAIL (exit code 1). Runs headless Chrome (channel="chrome").
Since v110 a species joins a visit when 2 of its pictures say it at 90 % or more, the same on every device and with no
history of its visits (species_acceptance_check.py checks the rule): the kiskadee joins when 2 of the re-check's photos
and frames show it that clearly.
"""
import argparse, base64, json, pathlib, sys, time
from playwright.sync_api import sync_playwright

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("mode", choices=["replay", "photos", "video", "together"])
ap.add_argument("--url", required=True)
ap.add_argument("--fixtures", required=True, help="the folder with visit.mp4, sparrow.jpg, kiskadee.jpg and yard.jpg")
ap.add_argument("--finder", choices=["basic", "lightweight"])
ap.add_argument("--speed", type=float, default=0.4,
                help="video speed: a test computer's headless Chrome looks ~2.5x slower than an iPhone (60-80 ms), so the"
                     " visit is played slower to give the app as many looks per second of the visit as a phone has")
ap.add_argument("--dump", default="", help="save the frames the idle re-check looks at (as it cuts them) to this folder")
ap.add_argument("--wait", type=int, default=150, help="seconds to wait for the idle re-check")
ap.add_argument("--screenshot", default="", help="screenshot of the visit's card and its video's caption")
a = ap.parse_args()
a.finder = a.finder or ("lightweight" if a.mode == "together" else "basic")
# The stitched photo exercises counting its two strongest detections.
MIN_SCORE = 80 if a.mode == "together" else 50
FIX = pathlib.Path(a.fixtures)
b64 = lambda n: base64.b64encode((FIX / n).read_bytes()).decode()

CAMERA = """
// WebKit may drop navigator.mediaDevices, and the stand-in with it, while nothing holds it
window.__heldMediaDevices = navigator.mediaDevices;
navigator.mediaDevices.getUserMedia = async () => {
  const yard = new Image(); yard.src = '/fixture/yard.jpg'; await yard.decode();
  const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.src = '/fixture/visit.mp4'; v.preload = 'auto';
  await new Promise(ok => { v.oncanplaythrough = ok; v.onerror = ok; setTimeout(ok, 8000); });
  window.__visit = v;
  const c = document.createElement('canvas'); c.width = 1920; c.height = 1080; const g = c.getContext('2d');
  let k = 0; (function d() {
    if (window.__play === 1) { window.__play = 2; v.currentTime = 0; v.playbackRate = %s; v.play(); }
    const playing = window.__play === 2 && !v.ended;
    g.drawImage(playing ? v : yard, 0, 0, 1920, 1080);
    g.fillStyle = 'rgba(0,0,0,0.02)'; g.fillRect(k++ %% 9, 0, 3, 3); requestAnimationFrame(d); })();
  return c.captureStream(30);
};
localStorage.setItem('pajaritos-tour', '1');
// the feeder area marked as on the phone; «privado» off: the black cover at the right looks like a person to the finder
// (a phone learns such a thing as part of the place)
const zone = {x: 0.3, y: 0.33, w: 0.45, h: 0.3};
localStorage.setItem('pajaritos-settings', JSON.stringify({startDelaySeconds: '0', finderId: '%s', minScore: '%s', privado: false, zones: {portrait: zone, landscape: zone}}));
""" % (a.speed, a.finder, MIN_SCORE)

READ = """async () => { const d = await new Promise(ok => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => ok(r.result); });
  const all = await new Promise(ok => { const tx = d.transaction(['clips', 'kv']), o = {}; tx.objectStore('clips').getAll().onsuccess = e => o.c = e.target.result; tx.objectStore('kv').getAll(IDBKeyRange.bound('visit-change:', 'visit-change:\\uffff')).onsuccess = e => o.k = e.target.result; tx.oncomplete = () => { const m = new Map(o.k.map(x => [String(x.id), x])); ok(o.c.map(c => ({...c, ...(m.get(String(c.id)) || {}), blob: c.blob}))); }; }); // the record and its «visit-change:» (v97)
  return all.sort((x, y) => y.id - x.id).map(c => ({id: c.id, durationSeconds: c.durationSeconds, species: c.species && (c.species.es || c.species.en),
    sure: c.species && c.species.sure, otherSpecies: (c.otherSpecies || []).map(o => [o.es || o.en, o.n, o.p || null, o.fromPhotos || false]),
    maxBirds: c.maxBirds, birdsInPhotos: c.birdsInPhotos, photoBirds: c.photoBirds, birdsInVideo: c.birdsInVideo, birdsPerPhoto: (c.photos || []).map(f => f.birds),
    photoCount: 1 + (c.photos || []).length, extras: (c.extras || []).map(x => x.es || x.en), recheckedAt: !!c.recheckedAt, countedAt: c.countedAt || null,
    uncertainBird: !!c.uncertainBird})); }"""

SEED = """async ([mp4, sparrow, kiskadee, together]) => {
  const blob = (b, t) => { const s = atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return new Blob([u], {type: t}); };
  const thumb = async b => { const bm = await createImageBitmap(b), c = document.createElement('canvas'); c.width = 320; c.height = 240;
    c.getContext('2d').drawImage(bm, 0, 0, 320, 240); return c.toDataURL('image/jpeg', 0.8); };
  let g = blob(sparrow, 'image/jpeg'), b = kiskadee && blob(kiskadee, 'image/jpeg'), t = Date.now() - 10 * 60e3;
  if (together) { // both birds in one picture, side by side
    const [i1, i2] = await Promise.all([createImageBitmap(g), createImageBitmap(b)]), cv = document.createElement('canvas');
    cv.width = i1.width + i2.width; cv.height = Math.max(i1.height, i2.height); const x = cv.getContext('2d');
    x.fillStyle = '#ccc'; x.fillRect(0, 0, cv.width, cv.height); x.drawImage(i1, 0, 0); x.drawImage(i2, i1.width, 0);
    g = await new Promise(ok => cv.toBlob(ok, 'image/jpeg', 0.92)); b = null; }
  const c = {id: t, recordedAt: t, durationSeconds: 5, blob: blob(mp4, 'video/mp4'), thumb: await thumb(g), photo: g,
    photos: b ? [{photo: b, thumb: await thumb(b), t: t + 1500, quality: 0.5}] : [], confidence: 0.94,
    species: {i: 23, sci: 'Passer domesticus', en: 'House Sparrow', es: 'Gorrión común', confidence: 0.9, sure: true}, otherSpecies: [], photoName: 'Gorrión común',
    // caja: where the phone saw its bird during that visit (its Multivista record)
    distanceMeters: 1.6, maxBirds: 1, fps: 30, birdBox: {x: 0.5065, y: 0.5009, w: 0.0721, h: 0.0543, orientation: 'landscape'}, rotationDegrees: 0, rotationFixed: true, extras: [], saved: false, metadataStripped: true};
  const d = await new Promise(ok => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => ok(r.result); });
  await new Promise(ok => { const tx = d.transaction('clips', 'readwrite'); tx.objectStore('clips').put(c); tx.oncomplete = ok; });
  return c.id; }"""

with sync_playwright() as p:
    b = p.chromium.launch(headless=True, channel="chrome", args=["--autoplay-policy=no-user-gesture-required"])
    ctx = b.new_context(locale="es-AR", viewport={"width": 393, "height": 852}, permissions=["camera"], service_workers="block")  # page.route sees every request; es-AR: the Spanish UI (a test computer may default to en-US)
    ctx.add_init_script(CAMERA); pg = ctx.new_page(); errors, diag, sent = [], [], []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    served = {"yard.jpg": "image/jpeg", "visit.mp4": "video/mp4"}
    pg.route("**/fixture/*", lambda r: r.fulfill(path=str(FIX / r.request.url.rsplit("/", 1)[1]),
                                                 content_type=served[r.request.url.rsplit("/", 1)[1]]))
    def answer(r):
        u = r.request.url
        if "/_diag" in u and r.request.post_data: diag.append((time.time(), r.request.post_data[9:]))
        elif "/_video" in u or "/_photo" in u or "/_details" in u: sent.append(u.split("?")[0].rsplit("/", 1)[1] + " " + u.split("?", 1)[1][:400])
        r.fulfill(status=204, body="")
    pg.route("**/_*", answer)
    pg.goto(a.url + "?diag", wait_until="load"); pg.wait_for_timeout(1500)
    if a.mode != "replay":
        pg.evaluate(SEED, [b64("visit.mp4"), b64("sparrow.jpg"), b64("kiskadee.jpg") if a.mode in ("photos", "together") else None, a.mode == "together"])
        pg.reload(wait_until="load"); pg.wait_for_timeout(1500)
        print("seeded:", json.dumps(pg.evaluate(READ)[0], ensure_ascii=False))
    if a.finder != "basic":  # a downloaded finder (served by the test copy): download it once
        pg.click("#tab-settings")
        pg.click("#settings-tab-species")
        pg.wait_for_selector(f'.finder-option[data-id="{a.finder}"]')
        if pg.query_selector(f'.finder-option[data-id="{a.finder}"] [data-action=download]'): pg.click(f'.finder-option[data-id="{a.finder}"] [data-action=download]')
        pg.wait_for_selector(f'.finder-option[data-id="{a.finder}"] [data-action=delete]', timeout=180000)
        pg.locator(f'.finder-option[data-id="{a.finder}"] input').check()
    pg.click("#tab-watch"); pg.wait_for_timeout(500)
    pg.click("#watch-toggle")
    t0 = time.time()
    while time.time() - t0 < 120 and not any("STARTS watching" in d for _, d in diag): pg.wait_for_timeout(500)
    pg.wait_for_timeout(6000)
    if a.mode == "replay":
        t_play = time.time(); pg.evaluate("window.__play = 1")
        while time.time() - t_play < 40 and not any("video ends" in d for t, d in diag if t > t_play): pg.wait_for_timeout(500)
        pg.wait_for_timeout(4000)
        v = pg.evaluate(READ)
        print("saved:", json.dumps(v[0] if v else None, ensure_ascii=False))
        if not v:
            for t, d in diag: print(f"  diag +{t - t0:6.1f}s:", d[:220])
            print("errors:", errors[:5]); sys.exit(1)
    t_idle = time.time()
    while time.time() - t_idle < a.wait:
        v = pg.evaluate(READ)
        if v and v[0]["countedAt"]: break
        pg.wait_for_timeout(2000)
    pg.wait_for_timeout(1500)
    for t, d in diag:
        print(f"  diag +{t - t0:6.1f}s:", d[:220])
    v = pg.evaluate(READ)
    print("after the re-check:", json.dumps(v[0] if v else None, ensure_ascii=False))
    pg.click("#watch-toggle"); pg.wait_for_timeout(500)  # stop observing: the camera view leaves the visits list alone
    pg.click("#tab-visits"); pg.wait_for_timeout(800)
    card = pg.evaluate("() => { const c = document.querySelector('#visit-list .visit-card'); return c ? c.innerText.replace(/\\s+/g, ' ') : null; }")
    if a.screenshot: pg.locator("#visit-list .visit-card").first.screenshot(path=a.screenshot)
    pg.click("#visit-list .visit-card .actions button"); pg.wait_for_timeout(800)
    caption = pg.inner_text("#visit-caption")
    if a.screenshot: pg.screenshot(path=a.screenshot.replace(".png", "_video.png"))
    pg.click("#visit-close"); pg.wait_for_timeout(300)
    pg.click("#visit-list .visit-card .thumbnail-button"); pg.wait_for_timeout(800)
    photo_caption = pg.inner_text("#photo-caption"); pg.click("#photo-close")
    print("card:", card); print("video caption:", caption); print("photo caption:", photo_caption)
    if a.dump:  # the same frames and square as the app's walk through the video, to see what the finder got
        fr = pg.evaluate("""async () => { const d = await new Promise(ok => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => ok(r.result); });
          const all = await new Promise(ok => { const tx = d.transaction(['clips', 'kv']), o = {}; tx.objectStore('clips').getAll().onsuccess = e => o.c = e.target.result; tx.objectStore('kv').getAll(IDBKeyRange.bound('visit-change:', 'visit-change:\\uffff')).onsuccess = e => o.k = e.target.result; tx.oncomplete = () => { const m = new Map(o.k.map(x => [String(x.id), x])); ok(o.c.map(c => ({...c, ...(m.get(String(c.id)) || {}), blob: c.blob}))); }; }); // the record and its «visit-change:» (v97)
          const c = all.sort((x, y) => y.id - x.id)[0], v = document.createElement('video'); v.muted = true; v.src = URL.createObjectURL(c.blob);
          await new Promise(ok => { v.onloadeddata = ok; setTimeout(ok, 5000); });
          const durationSeconds = isFinite(v.duration) && v.duration > 0 ? v.duration : c.durationSeconds, n = Math.min(8, Math.floor(durationSeconds / 0.5)), W = v.videoWidth, H = v.videoHeight, k = c.birdBox;
          let side = Math.max(k.w * W, k.h * H) * 2.5; side = Math.min(Math.max(side, Math.min(W, H) * 0.5), W, H);
          const cx = (k.x + k.w / 2) * W, cy = (k.y + k.h / 2) * H, r = {x: Math.min(Math.max(0, cx - side / 2), W - side), y: Math.min(Math.max(0, cy - side / 2), H - side), w: side, h: side};
          const out = [];
          for (let i = 0; i < n; i++) { const t = (i + 0.5) * durationSeconds / n; v.currentTime = t; await new Promise(ok => { v.onseeked = ok; setTimeout(ok, 3000); });
            const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d'); g.drawImage(v, 0, 0);
            g.strokeStyle = '#ff0'; g.lineWidth = 4; g.strokeRect(r.x, r.y, r.w, r.h); out.push([t, cv.toDataURL('image/jpeg', 0.8)]); }
          return {W, H, r, durationSeconds, frames: out}; }""")
        pathlib.Path(a.dump).mkdir(parents=True, exist_ok=True)
        print("frames:", fr["W"], fr["H"], fr["r"], fr["durationSeconds"])
        for t, u in fr["frames"]:
            (pathlib.Path(a.dump) / f"frame_{t:05.2f}.jpg").write_bytes(base64.b64decode(u.split(",", 1)[1]))
    for e in sent: print("  sent:", e)
    print("errors:", errors[:5]); b.close()
if a.mode != "replay":
    x = v[0] if v else {}
    names = [x.get("species")] + [o[0] for o in x.get("otherSpecies", [])]
    ok = bool(x.get("countedAt")) and "Benteveo" in names and "Gorrión común" in names and "Gorrión común y Benteveo" in (card or "") \
        and caption.startswith("Gorrión común y Benteveo") and not errors \
        and (a.mode != "together" or ("2 pajaritos" in card and "2 pajaritos" in caption and photo_caption.startswith("Gorrión común y Benteveo · 2 pajaritos")))
    print("PASS" if ok else "FAIL", f"· {' + '.join(map(str, names))} · birds at once {x.get('maxBirds')} (photos {x.get('birdsInPhotos')}, video {x.get('birdsInVideo')})")
    sys.exit(0 if ok else 1)
