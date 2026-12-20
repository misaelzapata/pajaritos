"""The two-step finder. A new recording on the phone, with or without the home server, can be confirmed afterwards by
the second finder («Afinado») seeing a bird at 40 % in one of its photos or in a frame of its video. A species name never
confirms a visit, and the phone's history plays no part: when «Afinado» can't look (not loaded, its looks failed, or a
new recording started first) the visit stays listed, undecided, and the idle re-check decides. A visit that is not
confirmed is kept whole and folded at the end of the list («N visitas sin confirmar»), where a person can say «Sí, era
un ave». «¿Era un ave?» hides with «No, ocultar»; nothing deletes.

usage: two_step_check.py URL --fixtures DIR [--browsers chrome,firefox] [--only CASES] [--wait 300] [--verbose]
--only: only the cases whose name starts with one of these (comma-separated).

Fixtures (DIR, the fixtures' e2e/two_step/), from visits of the home server:
  ant.jpg, ant.mp4, ant.json   an ant crossing the floor close to the lens, recorded as a visit (its photo, video and
                               record; «Afinado»: 25 % on the photo, 32 % in the video's frames)
  sparrow.jpg                  the species fixtures' sparrow.jpg: one clear photo of a house sparrow
  sparrow2.jpg                 a house sparrow, side view (the live case)
  kiskadee1..4.jpg             a great kiskadee («Benteveo») at the tray: one visit's four photos
  yard.jpg                     the species fixtures' yard.jpg: the yard with no bird (1280x720)
The app under test must have the bird finders in models/buscador/ (the file models/buscadores.json lists for «afinado»,
and for the old-file case the one it shipped before, deim-n-480-afinado.onnx).

Cases:
  recheck    new device, four stored visits; the app observes, stops, and its idle re-check runs
               bird   a sparrow's photo, unnamed       confirmed by the second finder, stays in the list
               ant    the ant's photo and video        not confirmed: folded, its video whole, Multivista told
               old    a record without the new fields  listed as before, untouched
               doubt  a record with «¿Era un ave?»  «No, ocultar» folds it (nothing is deleted); in the fold,
                                                       «Sí, era un pajarito» brings a visit back; a reload keeps all of it
  named      40 «Gorrión común» visits in the history (which no rule reads); two stored visits:
               bird   a sparrow's photo, unnamed       confirmed by the second finder
               ant    the ant's photo and video, named not confirmed by its name: folded
                      «Gorrión común»
  no-finder  the ant named «Gorrión común» and the ant unnamed, with «Afinado»'s file missing: both stay listed,
             undecided; no name confirms either
  off        the same four visits without ?diag: older visits stay listed after the verifier downloads, «No, ocultar» still hides
  old-file   a device that has the finder's earlier file where v108 kept it (the cache «pajaritos-buscadores»): the app
             moves it to its own storage and still watches with it (without ?diag), and with ?diag and «Rápido» watching
             it downloads the current file by itself and drops the earlier one; one copy is left either way
  live-sparrow  a sparrow in front of the camera for 2.5 s: saved, confirmed by the second finder on a photo
  live-new   new device, four kiskadee photos, 4 s each: saved, confirmed by the second finder on a photo
  live-ant   new device, the ant's photo for 4 s: if the watcher records it, the visit is folded and sent as unconfirmed
             (when the watcher does not fire on it here, the case says so and checks nothing)
  live-next  a sparrow for 2.5 s, and again as soon as that visit ends: the second visit's recording starts as soon as
             the first one's did (the second finder's looks never hold it), and the first visit is decided either way
             (on a photo, or left listed for the re-check when the next one records)
  live-part  videos of 1 minute at most, a sparrow hopping for 70 s: the first part is saved while the next part
             records, so the second finder does not look then and the part stays listed, undecided; the idle re-check
             then looks and confirms it
The live cases run in Chrome only (headless Firefox has no WebGL on the test computer: see species_acceptance_check.py).
Prints the app's «two-step» lines and ok/FAIL per check; RESULT: PASS or FAIL (exit code 1). Run it on the test computer
against a test copy of the app (never the live Multivista).
"""
import argparse, base64, json, pathlib, sys, time, urllib.parse
from playwright.sync_api import sync_playwright

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("url")
ap.add_argument("--fixtures", required=True, help="the folder with the files above")
ap.add_argument("--browsers", default="chrome,firefox")
ap.add_argument("--only", default="")
ap.add_argument("--wait", type=int, default=300, help="seconds to wait for the idle re-check")
ap.add_argument("--verbose", action="store_true", help="print every ?diag line")
a = ap.parse_args()
FIX = pathlib.Path(a.fixtures)
b64 = lambda name: base64.b64encode((FIX / name).read_bytes()).decode()
failures = []


def ok(cond, what, seen=""):
    print(("  ok   " if cond else "  FAIL ") + what + (f"  [{seen}]" if seen != "" else ""), flush=True)
    if not cond:
        failures.append(what)


# The camera: the empty yard (1920x1080, as the phones record); window.__show(photo, x, y, ms) shows a picture in it.
CAMERA = """
// WebKit may drop navigator.mediaDevices, and the stand-in with it, while nothing holds it
window.__heldMediaDevices = navigator.mediaDevices;
navigator.mediaDevices.getUserMedia = async () => {
  const yard = new Image(); yard.src = '/fixture/yard.jpg'; await yard.decode();
  const c = document.createElement('canvas'); c.width = 1920; c.height = 1080; const g = c.getContext('2d');
  let k = 0, photo = null;
  window.__show = async (src, x, y, ms) => { const i = new Image(); i.src = src; await i.decode(); photo = {i, x, y}; await new Promise(r => setTimeout(r, ms)); photo = null; };
  (function draw() { g.drawImage(yard, 0, 0, 1920, 1080); if (photo) g.drawImage(photo.i, photo.x, photo.y);
    g.fillStyle = 'rgba(0,0,0,0.02)'; g.fillRect(k++ % 9, 0, 3, 3); requestAnimationFrame(draw); })();
  return c.captureStream(30);
};
localStorage.setItem('pajaritos-tour', '1'); localStorage.setItem('pajaritos-install-dismissed', '1');
if (!localStorage.getItem('pajaritos-settings')) localStorage.setItem('pajaritos-settings', JSON.stringify({startDelaySeconds: '0', finderId: 'FINDER', privado: false}));
"""
HISTORY = """n => { const t = Date.now() - 86400e3;
  localStorage.setItem('pajaritos-history', JSON.stringify([...Array(n)].map((_, k) => [t + k * 60e3, 8, ['Gorrión común'], 2, 1]))); }"""
# Visits as the phone stores them (the record's fields are the app's); `extra` is laid over the record.
SEED = """async visits => {
  const blob = (b, t) => { const s = atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return new Blob([u], {type: t}); };
  const thumb = async b => { const bm = await createImageBitmap(b), c = document.createElement('canvas'); c.width = 320; c.height = 240;
    c.getContext('2d').drawImage(bm, 0, 0, 320, 240); return c.toDataURL('image/jpeg', 0.8); };
  const db = await new Promise(ok => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => ok(r.result); });
  for (const [k, v] of visits.entries()) {
    const photo = blob(v.photo, 'image/jpeg'), t = Date.now() - 20 * 60e3 + k * 60e3;
    const c = {id: t, recordedAt: t, durationSeconds: v.durationSeconds, blob: v.mp4 ? blob(v.mp4, 'video/mp4') : new Blob([new Uint8Array(64)], {type: 'video/mp4'}), thumb: await thumb(photo), photo: photo,
      photos: [], confidence: 0.8, species: {i: -1, sci: '', en: '', es: '', confidence: 0, sure: false, none: true},
      otherSpecies: [], photoName: null, distanceMeters: null, maxBirds: 1, fps: 30, birdBox: v.area, rotationDegrees: 0, rotationFixed: true, extras: [], saved: false, metadataStripped: true,
      source: v.source, ...(v.counted ? {recheckedAt: t, countedAt: t} : {}), ...(v.extra || {})};
    await new Promise(ok => { const tx = db.transaction('clips', 'readwrite'); tx.objectStore('clips').put(c); tx.oncomplete = ok; });
  }
  db.close(); }"""
# Every stored visit, with the changes kept apart from it (the «visit-change:» records) laid over it, as the app reads them.
READ = """async () => { const db = await new Promise(ok => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => ok(r.result); });
  const all = await new Promise(ok => { const tx = db.transaction(['clips', 'kv']), o = {}; tx.objectStore('clips').getAll().onsuccess = e => o.c = e.target.result;
    tx.objectStore('kv').getAll(IDBKeyRange.bound('visit-change:', 'visit-change:\\uffff')).onsuccess = e => o.k = e.target.result;
    tx.oncomplete = () => { const m = new Map(o.k.map(x => [String(x.id), x])); ok(o.c.map(c => ({...c, ...(m.get(String(c.id)) || {}), blob: c.blob}))); }; });
  db.close();
  return all.sort((x, y) => x.id - y.id).map(c => ({source: c.source || null, id: c.id, counted: !!c.countedAt, sure: !!(c.species && c.species.sure),
    species: c.species && (c.species.es || c.species.en) || null, others: (c.otherSpecies || []).map(o => o.es || o.en), has: 'unconfirmed' in c, unconfirmed: c.unconfirmed === undefined ? null : c.unconfirmed,
    confirmation: c.confirmation === undefined ? null : c.confirmation, doubt: !!c.uncertainBird, video: c.blob ? c.blob.size : 0, thumb: c.thumb})); }"""
# The «Visitas» list: the cards listed, the fold's line and the cards inside it.
LIST = """() => { const d = document.querySelector('#visit-list details.is-unconfirmed');
  return {listed: document.querySelectorAll('#visit-list > .visit-grid .visit-card').length, fold: d ? d.querySelector('summary').textContent : null,
    open: !!(d && d.open), folded: d ? d.querySelectorAll('.visit-card').length : 0,
    buttons: d ? [...d.querySelectorAll('.visit-card')].map(c => c.querySelectorAll('button').length) : [], days: [...document.querySelectorAll('#visit-list > .visit-day')].map(x => x.textContent)}; }"""
# Clicks the button with that text on the card that shows that picture (the cards carry no id)
CLICK = """([thumb, text]) => { const card = [...document.querySelectorAll('#visit-list .visit-card')].find(el => el.querySelector('img').src === thumb);
  const b = card && [...card.querySelectorAll('button')].find(x => x.textContent === text); if (b) b.click(); return !!b; }"""


def click(pg, source, text):
    """the button with that text on the card of the stored visit `source`"""
    thumb = next((x["thumb"] for x in pg.evaluate(READ) if x["source"] == source), None)
    return bool(thumb) and pg.evaluate(CLICK, [thumb, text])


ARRIVED = {}


def open_app(p, browser, history=0, finder="basic", query="?diag", no_second=False):
    b = p.chromium.launch(headless=True, channel="chrome", args=["--autoplay-policy=no-user-gesture-required"]) if browser == "chrome" \
        else p.firefox.launch(headless=True, firefox_user_prefs={"media.navigator.permission.disabled": True, "media.navigator.streams.fake": True})
    ctx = b.new_context(locale="es-AR", viewport={"width": 393, "height": 852}, service_workers="block",
                        **({"permissions": ["camera"]} if browser == "chrome" else {}))
    ctx.add_init_script(CAMERA.replace("FINDER", finder))
    pg = ctx.new_page(); errors, diag, sent, arrived = [], [], [], []
    pg.on("pageerror", lambda e: errors.append(str(e)[:200]))
    pg.route("**/fixture/yard.jpg", lambda r: r.fulfill(path=str(FIX / "yard.jpg"), content_type="image/jpeg"))
    if no_second:   # «Afinado»'s file can't be downloaded: the second finder never gets ready
        pg.route("**/models/buscador/deim-n-480-afinado*", lambda r: r.fulfill(status=404, body=""))

    def route(r):   # Multivista: every request is answered «done»; what the app said and sent is kept
        u = urllib.parse.urlparse(r.request.url)
        if u.path.endswith("/_diag") and r.request.post_data:
            diag.append(r.request.post_data[9:]); arrived.append(time.time())
            if a.verbose or "two-step" in r.request.post_data:
                print("      ·", r.request.post_data[:230], flush=True)
        if u.path.endswith(("/_video", "/_details")):
            sent.append((u.path.rsplit("/", 1)[1], {k: v[0] for k, v in urllib.parse.parse_qs(u.query, keep_blank_values=True).items()}))
        r.fulfill(status=204, body="")
    pg.route("**/_*", route)
    pg.goto(a.url + query, wait_until="load"); pg.wait_for_timeout(1200)
    if history:
        pg.evaluate(HISTORY, history)
    ARRIVED[pg] = arrived   # when each ?diag line came, for the cases that time the recorder
    return b, pg, errors, diag, sent


WATCH_STATE = "() => ({on: document.getElementById('watch-toggle').classList.contains('is-on'), finder: document.getElementById('finder-status').textContent})"


def observe(pg, diag=None, second=True):
    """reload (the app reads its storage) and start observing the empty yard; wait until, with the ?diag log, it says the
    finder watches and the second finder is ready, or (second=False) that it is not there; without the log, until the page
    says it observes (the button is on and the finder's line reads «Lista»). A start takes about 10 s on the test computer (the
    finder and the species model on its software WebGL), longer while other checks run: both ways wait for the app's own
    signal, 180 s at most."""
    pg.reload(wait_until="load"); pg.wait_for_timeout(1500)
    pg.click("#tab-watch"); pg.wait_for_timeout(500); pg.click("#watch-toggle")
    t0 = time.time()
    if diag is None:
        def ready():
            state = pg.evaluate(WATCH_STATE)
            return state["on"] and state["finder"].startswith("Lista")
    else:
        def ready():
            return any("STARTS watching" in d for d in diag) and any(("two-step · Afinado ready" if second else "two-step · Afinado unavailable") in d for d in diag)
    while time.time() - t0 < 180 and not ready():
        pg.wait_for_timeout(500)
    if diag is None:
        print(f"      · {pg.evaluate(WATCH_STATE)} {time.time() - t0:.1f} s after the tap", flush=True)
    return ready()


def rechecked(pg, sources):
    """stop observing and wait until the idle re-check has looked at those visits"""
    pg.wait_for_timeout(3000); pg.click("#watch-toggle")
    t0 = time.time()
    while time.time() - t0 < a.wait:
        v = {x["source"]: x for x in pg.evaluate(READ)}
        if all(v.get(s, {}).get("counted") for s in sources):
            break
        pg.wait_for_timeout(3000)
    return {x["source"]: x for x in pg.evaluate(READ)}


def the_list(pg):
    pg.click("#tab-visits"); pg.wait_for_timeout(1000)
    return pg.evaluate(LIST)


ANT_BYTES = (FIX / "ant.mp4").stat().st_size
FOUR = [{"source": "bird", "photo": b64("sparrow.jpg"), "mp4": None, "area": None, "durationSeconds": 5},
        {"source": "ant", "photo": b64("ant.jpg"), "mp4": b64("ant.mp4"), "area": json.loads((FIX / "ant.json").read_text()).get("caja"), "durationSeconds": 14},
        {"source": "old", "photo": b64("sparrow.jpg"), "mp4": None, "area": None, "durationSeconds": 5, "counted": True},
        {"source": "doubt", "photo": b64("yard.jpg"), "mp4": None, "area": None, "durationSeconds": 5, "counted": True, "extra": {"uncertainBird": True}}]
listed_now = lambda x: x.get("unconfirmed") in (None, False)


# The finder's earlier file where v108 and earlier kept it: their cache «pajaritos-buscadores», under a request that names
# the catalog file's id. Returns the name the current file is stored under.
OLD_FILE = """async () => { const j = await (await fetch('models/buscadores.json')).json(), b = j.lista.find(x => x.id === 'afinado');
  const r = await fetch('models/buscador/deim-n-480-afinado.onnx'); if (!r.ok) return null;
  await (await caches.open('pajaritos-buscadores')).put(`models/buscador/${b.id}-${b.earlier[0].slice(0, 12)}.onnx`, new Response(await r.blob()));
  return `${b.id}-${b.sha256.slice(0, 12)}.onnx`; }"""
KEYS = "async () => (await (await caches.open('pajaritos-finders')).keys()).map(q => new URL(q.url).pathname.split('/').pop())"
OLDER_CACHE = "() => caches.has('pajaritos-buscadores')"


def recheck(p, browser):
    print(f"-- recheck · {browser} · new device, four stored visits", flush=True)
    b, pg, errors, diag, sent = open_app(p, browser)
    try:
        pg.evaluate(SEED, FOUR)
        ok(observe(pg, diag), "the app observes and the log says the second finder is ready")
        v = rechecked(pg, ["bird", "ant"])
        k = lambda s: v.get(s, {}).get("confirmation") or {}
        brief = lambda s: {q: w for q, w in v.get(s, {}).items() if q != "thumb"}
        ok(listed_now(v["bird"]) and k("bird").get("by") == "second-finder" and k("bird").get("score", 0) >= 0.4, "bird: confirmed by the second finder, listed", brief("bird"))
        ok(v["ant"]["unconfirmed"] is True and k("ant").get("by") is None and k("ant").get("frames") is True and k("ant").get("score", 1) < 0.4,
           "ant: not confirmed after its photo and its video's frames: folded", brief("ant"))
        ok(v["ant"]["video"] == ANT_BYTES, "ant: its video is stored whole", f"{v['ant']['video']} of {ANT_BYTES} bytes")
        ok(not v["old"]["has"] and v["old"]["confirmation"] is None, "old: a record without the fields is left as it was", brief("old"))
        ok(any("confirmed: Afinado sees a bird" in d for d in diag) and any("unconfirmed: Afinado" in d and "kept and hidden" in d for d in diag),
           "the log has a line for each decision")
        told = [q for path, q in sent if path == "_details" and q.get("id") == str(v["ant"]["id"])]
        ok(bool(told) and told[-1].get("unconfirmed") == "1", "Multivista is told the ant visit is unconfirmed (/_details)", told[-1:] if told else "nothing sent")
        told = [q for path, q in sent if path == "_details" and q.get("id") == str(v["bird"]["id"])]
        ok(all(q.get("unconfirmed") == "0" for q in told), "and never that the bird's is", told)
        s = the_list(pg)
        ok(s["listed"] == 3 and s["fold"] == "1 visita sin confirmar" and not s["open"] and s["folded"] == 0, "the list: three visits, and «1 visita sin confirmar» folded at its end", s)
        ok(any(d.endswith("3 visitas") for d in s["days"]), "the day's count leaves the unconfirmed visit out", s["days"])
        # «¿Era un ave?» · «No, ocultar»
        ok(click(pg, "doubt", "No, ocultar"), "the doubt card has «No, ocultar»"); pg.wait_for_timeout(1200)
        s = pg.evaluate(LIST); w = {x["source"]: x for x in pg.evaluate(READ)}
        ok(s["listed"] == 2 and s["fold"] == "2 visitas sin confirmar", "«No, ocultar» folds the visit", s)
        ok(len(w) == 4 and w["doubt"]["unconfirmed"] is True and (w["doubt"]["confirmation"] or {}).get("by") == "person" and not w["doubt"]["doubt"] and w["doubt"]["video"] > 0,
           "nothing was deleted: the visit is stored, marked by the person", (w["doubt"]["unconfirmed"], w["doubt"]["confirmation"], w["doubt"]["video"]))
        # the fold, opened
        pg.click("#visit-list details.is-unconfirmed summary"); pg.wait_for_timeout(800); s = pg.evaluate(LIST)
        ok(s["open"] and s["folded"] == 2 and all(n >= 5 for n in s["buttons"]), "opened: both visits, each with its photo, its three actions and «Sí, era un pajarito»", s)
        ok(click(pg, "ant", "Ver"), "a folded card has «Ver»"); pg.wait_for_timeout(3000)
        ok(pg.evaluate("() => document.getElementById('visit-video').src.startsWith('blob:')"), "a folded visit opens like any visit: the player has its video")
        pg.click("#visit-close"); pg.wait_for_timeout(500)
        ok(click(pg, "ant", "Sí, era un pajarito"), "its card has «Sí, era un pajarito»"); pg.wait_for_timeout(1200)
        s = pg.evaluate(LIST); w = {x["source"]: x for x in pg.evaluate(READ)}
        ok(s["listed"] == 3 and s["fold"] == "1 visita sin confirmar" and w["ant"]["unconfirmed"] is False and (w["ant"]["confirmation"] or {}).get("by") == "person",
           "«Sí, era un pajarito»: the visit joins the list", (s, w["ant"]["unconfirmed"], w["ant"]["confirmation"]))
        told = [q for path, q in sent if path == "_details" and q.get("id") == str(v["ant"]["id"])]
        ok(told[-1].get("unconfirmed") == "0", "and Multivista is told", told[-1])
        pg.reload(wait_until="load"); pg.wait_for_timeout(2000); s = the_list(pg)
        ok(s["listed"] == 3 and s["fold"] == "1 visita sin confirmar", "after a reload: the same three listed and one folded", s)
        ok(not errors, "no page errors", str(errors[:3]) if errors else "")
    finally:
        b.close()


NAMED = {"extra": {"species": {"i": 23, "sci": "Passer domesticus", "en": "House Sparrow", "es": "Gorrión común", "confidence": 0.95, "sure": True}}}


def named(p, browser):
    print(f"-- named · {browser} · 40 «Gorrión común» visits in the history; a sparrow's photo unnamed, the ant named «Gorrión común»", flush=True)
    b, pg, errors, diag, sent = open_app(p, browser, history=40)
    try:
        pg.evaluate(SEED, [FOUR[0], {**FOUR[1], **NAMED}])
        ok(observe(pg, diag), "the app observes and the second finder is ready")
        v = rechecked(pg, ["bird", "ant"])
        bird, ant = v["bird"], v["ant"]
        ok(listed_now(bird) and (bird["confirmation"] or {}).get("by") == "second-finder", "the second finder confirms the sparrow", (bird["unconfirmed"], bird["confirmation"]))
        ok(ant["species"] == "Gorrión común" and ant["sure"], "the ant keeps the name it was stored with", (ant["species"], ant["sure"]))
        k = ant["confirmation"] or {}
        ok(ant["unconfirmed"] is True and k.get("by") is None and k.get("frames") is True and k.get("score", 1) < 0.4,
           "and is not confirmed by it: the second finder sees no bird in its photo and its video's frames, so it is folded", (ant["unconfirmed"], ant["confirmation"]))
        ok(ant["video"] == ANT_BYTES, "its video is stored whole", f"{ant['video']} of {ANT_BYTES} bytes")
        ok(not any("es visitante habitual" in d for d in diag), "no visit was confirmed by its name", [d for d in diag if "es visitante habitual" in d][:2])
        told = [q for path, q in sent if path == "_details" and q.get("id") == str(ant["id"])]
        ok(bool(told) and told[-1].get("unconfirmed") == "1", "Multivista is told the ant visit is unconfirmed", told[-1:] if told else "nothing sent")
        ok(not errors, "no page errors", str(errors[:3]) if errors else "")
    finally:
        b.close()


def no_finder(p, browser):
    print(f"-- no-finder · {browser} · «Afinado»'s file missing; the ant named «Gorrión común» and the ant unnamed", flush=True)
    b, pg, errors, diag, sent = open_app(p, browser, history=40, no_second=True)
    try:
        pg.evaluate(SEED, [{**FOUR[1], **NAMED, "source": "named"}, {**FOUR[1], "source": "unnamed"}])
        ok(observe(pg, diag, second=False), "the app observes, and the log says the second finder is not there")
        v = rechecked(pg, ["named", "unnamed"])
        for source in ("named", "unnamed"):
            ok(listed_now(v[source]) and v[source]["confirmation"] is None, f"{source}: listed, undecided", (v[source]["unconfirmed"], v[source]["confirmation"]))
        ok(not any(" confirmed: " in d for d in diag), "no visit was confirmed, by a name or otherwise", [d for d in diag if " confirmed: " in d][:2])
        s = the_list(pg)
        ok(s["listed"] == 2 and s["fold"] is None, "the list: both visits, nothing folded", s)
        ok(not errors, "no page errors", str(errors[:3]) if errors else "")
    finally:
        b.close()


def off(p, browser):
    print(f"-- off · {browser} · the same four visits without ?diag", flush=True)
    b, pg, errors, diag, sent = open_app(p, browser, query="")
    try:
        pg.evaluate(SEED, FOUR)
        ok(observe(pg), "the app observes")
        v = rechecked(pg, ["bird", "ant"])
        ok(all(not x["has"] and x["confirmation"] is None for x in v.values()), "no visit gets the new fields", [(s, x["unconfirmed"], x["confirmation"]) for s, x in v.items()])
        keys = pg.evaluate(KEYS)
        ok(len(keys) == 1 and keys[0].startswith("afinado-"), "only the local verifier was downloaded", keys)
        ok(pg.input_value("#setting-finder-id") == "basic", "the local verifier cannot replace the watching finder")
        s = the_list(pg)
        ok(s["listed"] == 4 and s["fold"] is None, "the list: all four, nothing folded", s)
        ok(click(pg, "doubt", "No, ocultar"), "the doubt card has «No, ocultar»"); pg.wait_for_timeout(1200)
        s = pg.evaluate(LIST); w = {x["source"]: x for x in pg.evaluate(READ)}
        ok(s["fold"] is not None and len(w) == 4 and w["doubt"]["unconfirmed"] is True and w["doubt"]["video"] > 0, "«No, ocultar» folds it here too, and nothing is deleted", (s, w["doubt"]["unconfirmed"], w["doubt"]["video"]))
        ok(not sent and not diag, "nothing is sent anywhere")
        ok(not errors, "no page errors", str(errors[:3]) if errors else "")
    finally:
        b.close()


def old_file(p, browser):
    print(f"-- old-file · {browser} · a device that has the finder's earlier file where v108 kept it", flush=True)
    b, pg, errors, diag, sent = open_app(p, browser, finder="basic", query="", no_second=True)
    try:
        pg.unroute("**/models/buscador/deim-n-480-afinado*")
        # Store the earlier file before choosing Tuned so startup does not download its replacement first.
        ok(pg.evaluate(OLD_FILE) is not None, "the earlier file is put where v108 kept it")
        pg.evaluate("""() => { const settings = JSON.parse(localStorage.getItem('pajaritos-settings') || '{}');
          settings.finderChoiceVersion = 1; settings.finderId = 'tuned'; localStorage.setItem('pajaritos-settings', JSON.stringify(settings)); }""")
        pg.reload(wait_until="load"); pg.wait_for_timeout(1200)
        state = pg.evaluate("() => ({chosen: JSON.parse(localStorage.getItem('pajaritos-settings')).finderId, error: !!document.querySelector('.finder-option .notice.error')})") if observe(pg) else None
        ok(state == {"chosen": "tuned", "error": False}, "without ?diag: the app watches with it", state)
        keys, older = pg.evaluate(KEYS), pg.evaluate(OLDER_CACHE)
        ok(keys == ["afinado-f1d7ed32dc6c.onnx"] and not older, "and the earlier file moved to the app's own storage, one copy, nothing downloaded", (keys, older))
    finally:
        b.close()
    b, pg, errors, diag, sent = open_app(p, browser, no_second=True)
    try:
        pg.unroute("**/models/buscador/deim-n-480-afinado*")
        current = pg.evaluate(OLD_FILE)
        ok(observe(pg, diag), "with ?diag and «Rápido» watching: the second finder gets ready")
        keys, older = pg.evaluate(KEYS), pg.evaluate(OLDER_CACHE)
        ok(keys == [current] and not older, "the current file was downloaded by itself and the earlier one dropped", (keys, older))
        ok(pg.evaluate("() => JSON.parse(localStorage.getItem('pajaritos-settings')).finderId") == "basic", "the finder that watches is still «Rápido»")
        ok(not errors, "no page errors", str(errors[:3]) if errors else "")
    finally:
        b.close()


def live(p, browser, name, history, photos, ms, check):
    print(f"-- {name} · {browser} · history: {history} «Gorrión común» visits", flush=True)
    b, pg, errors, diag, sent = open_app(p, browser, history=history)
    try:
        ok(observe(pg, diag), "the app observes and the second finder is ready")
        pg.wait_for_timeout(6000)
        n0 = len(diag)
        for f in photos:   # where the phone's birds are: on the floor, left of the middle
            pg.evaluate("([src, x, y, ms]) => window.__show(src, x, y, ms)", ["data:image/jpeg;base64," + b64(f), 620, 560, ms])
        t0 = time.time()
        while time.time() - t0 < 60 and not any("video ends" in d for d in diag[n0:]):
            pg.wait_for_timeout(500)
        pg.wait_for_timeout(8000)
        for d in diag[n0:]:
            if "video ends" in d or "video starts" in d:
                print("     ", d[:200], flush=True)
        check(pg.evaluate(READ), diag[n0:], [q for path, q in sent if path == "_video"], pg)
        ok(not errors, "no page errors", str(errors[:3]) if errors else "")
    finally:
        b.close()


def live_sparrow(v, diag, videos, pg):
    ok(len(v) >= 1, "a visit was saved", len(v))
    ok(any("confirmed: Afinado sees a bird" in d and "in a photo" in d for d in diag),
       "the second finder confirmed it on a photo when it ended, not a name", [d for d in diag if "two-step · visit" in d])
    ok(all((x["confirmation"] or {}).get("by") == "second-finder" for x in v), "its record says so", [x["confirmation"] for x in v])
    ok(all(listed_now(x) for x in v) and bool(videos) and all(q.get("unconfirmed", "") == "" for q in videos), "it is listed, and sent to Multivista as any visit", [q.get("unconfirmed") for q in videos])


def live_new(v, diag, videos, pg):
    ok(len(v) >= 1, "a visit was saved", len(v))
    ok(any("confirmed: Afinado sees a bird" in d and "in a photo" in d for d in diag), "the second finder confirmed it on a photo when it ended")
    ok(all(listed_now(x) for x in v) and any((x["confirmation"] or {}).get("by") == "second-finder" for x in v), "it is listed", [(x["unconfirmed"], x["confirmation"]) for x in v])
    ok(bool(videos) and all(q.get("unconfirmed", "") == "" for q in videos), "and sent to Multivista as any visit", [q.get("unconfirmed") for q in videos])


def live_ant(v, diag, videos, pg):
    if not v:
        print("  --   the watcher did not record the ant's picture here: nothing to check", flush=True)
        return
    hidden = [x for x in v if x["unconfirmed"] is True]
    ok(len(hidden) == len(v) and any("unconfirmed: Afinado" in d and "kept and hidden" in d for d in diag), "the visit is folded when it ends, and the log says why", [(x["unconfirmed"], x["confirmation"]) for x in v])
    ok(all(x["video"] > 1000 for x in v), "its video is stored", [x["video"] for x in v])
    ok(bool(videos) and all(q.get("unconfirmed") == "1" for q in videos), "it is sent to Multivista as unconfirmed", [q.get("unconfirmed") for q in videos])
    pg.click("#watch-toggle"); pg.wait_for_timeout(500); s = the_list(pg)
    ok(s["listed"] == 0 and (s["fold"] or "").endswith("sin confirmar"), "the list shows it only in the fold", s)


def live_next(p, browser):
    print(f"-- live-next · {browser} · a sparrow, and again as soon as its visit ends", flush=True)
    b, pg, errors, diag, sent = open_app(p, browser)
    show = lambda: pg.evaluate("([src, x, y, ms]) => { window.__show(src, x, y, ms); }", ["data:image/jpeg;base64," + b64("sparrow2.jpg"), 620, 560, 2500])

    def wait_for(text, after, s=60):
        t0 = time.time()
        while time.time() - t0 < s:
            k = next((k for k in range(after, len(diag)) if text in diag[k]), None)
            if k is not None:
                return k
            pg.wait_for_timeout(100)
        return None
    try:
        ok(observe(pg, diag), "the app observes and the second finder is ready")
        pg.wait_for_timeout(6000)
        t1 = time.time(); show()
        s1 = wait_for("▶ video starts", len(diag)); e1 = s1 is not None and wait_for("■ video ends", s1)
        ok(s1 is not None and e1 is not None, "the first visit records and ends")
        if s1 is None or e1 is None:
            return
        t2 = time.time(); show()   # the moment its visit ends: its photos are being saved and looked at
        s2 = wait_for("▶ video starts", e1 + 1)
        ok(s2 is not None, "the second visit records")
        if s2 is None:
            return
        first, second = ARRIVED[pg][s1] - t1, ARRIVED[pg][s2] - t2
        print(f"      first recording {first:.2f} s after its bird showed, the second {second:.2f} s", flush=True)
        ok(second <= first + 1.0, "the second recording starts as soon as the first one did", f"{second:.2f} s against {first:.2f} s")
        wait_for("■ video ends", s2 + 1); pg.wait_for_timeout(8000)
        lines = [d for d in diag[e1:] if "two-step · visit" in d]
        for d in lines:
            print("     ", d[:200], flush=True)
        ok(any(" confirmed: " in d or "undecided: another visit started" in d for d in lines),
           "the first visit is decided: confirmed on a photo, or left listed for the re-check while the next one records", lines[:3])
        ok(not any(" unconfirmed: " in d for d in lines), "no sparrow visit is folded")
        ok(not errors, "no page errors", str(errors[:3]) if errors else "")
    finally:
        b.close()


def live_part(p, browser):
    print(f"-- live-part · {browser} · videos of 1 minute at most, a sparrow for 70 s", flush=True)
    b, pg, errors, diag, sent = open_app(p, browser)
    try:
        ok(observe(pg, diag), "the app observes and the second finder is ready")
        pg.evaluate("() => { const m = document.getElementById('setting-max-visit-seconds'); m.value = '60'; m.dispatchEvent(new Event('change', {bubbles: true})); }")
        pg.wait_for_timeout(6000)
        n0 = len(diag)
        # the sparrow hops between two spots every 5 s: a bird that sits still for 30 s is let go and ends its visit
        pg.evaluate("""([src, ms]) => { (async () => { for (let k = 0; k * 5000 < ms; k++) await window.__show(src, 600 + (k % 2) * 40, 560, 5000); })(); }""",
                    ["data:image/jpeg;base64," + b64("sparrow2.jpg"), 70000])
        t0 = time.time()
        while time.time() - t0 < 150 and sum("■ video ends" in d for d in diag[n0:]) < 2:
            pg.wait_for_timeout(1000)
        ends = [d for d in diag[n0:] if "■ video ends" in d or "▶ video starts" in d]
        for d in ends:
            print("     ", d[:160], flush=True)
        ok(sum("■ video ends" in d for d in ends) >= 2, "the visit is saved in two parts")
        pg.wait_for_timeout(5000)
        first = next((d for d in diag[n0:] if "two-step · visit" in d), "")
        print("     ", first[:200], flush=True)
        ok("undecided: another visit started before Afinado looked at it" in first,
           "the first part, saved while the next one records, stays listed undecided: the second finder waits", first[:160])
        pg.wait_for_timeout(3000); pg.click("#watch-toggle")   # stop observing: the idle re-check gets its turn
        t1 = time.time()
        while time.time() - t1 < a.wait and not all(x["counted"] for x in pg.evaluate(READ)):
            pg.wait_for_timeout(3000)
        parts = sorted(pg.evaluate(READ), key=lambda x: x["id"])
        ok(len(parts) >= 2 and all(x["counted"] for x in parts), "the idle re-check looked at both parts", [(x["counted"], x["confirmation"]) for x in parts])
        ok(len(parts) >= 2 and (parts[0]["confirmation"] or {}).get("by") == "second-finder" and listed_now(parts[0]),
           "then the second finder confirms the first part, and it stays listed", [(x["unconfirmed"], x["confirmation"]) for x in parts])
        ok(not errors, "no page errors", str(errors[:3]) if errors else "")
    finally:
        b.close()


CASES = {
    "recheck": recheck, "named": named, "no-finder": no_finder, "off": off, "old-file": old_file,
    "live-sparrow": lambda p, br: live(p, br, "live-sparrow", 0, ["sparrow2.jpg"], 2500, live_sparrow),
    "live-new": lambda p, br: live(p, br, "live-new", 0, [f"kiskadee{k}.jpg" for k in (1, 2, 3, 4)], 4000, live_new),
    "live-ant": lambda p, br: live(p, br, "live-ant", 0, ["ant.jpg"], 4000, live_ant),
    "live-next": live_next,
    "live-part": live_part,
}
with sync_playwright() as p:
    for browser in a.browsers.split(","):
        for case_name, case in CASES.items():
            if a.only and not any(case_name.startswith(x) for x in a.only.split(",")):
                continue
            if browser == "firefox" and case_name.startswith(("live", "old-file")) and not a.only:
                print(f"-- {case_name} · firefox: not run (Chrome's case, see the top of this file)", flush=True)
                continue
            case(p, browser)
print("RESULT:", "FAIL " + " | ".join(failures) if failures else "PASS")
sys.exit(1 if failures else 0)
