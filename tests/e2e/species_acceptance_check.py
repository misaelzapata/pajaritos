"""Which species may name a visit, from the models only. A species names a visit when 2 of the visit's looks or pictures
(live looks, those of the same bird just before the recording, or the idle re-check's photos and video frames) say it
at 90 % or more; the phone's history is never read, so a fresh phone and a phone with 40 «Gorrión común» visits give
the same answers. A visit not named so shows the species model's 3 likeliest species with their percentages and
«Ninguno» (by name only: people are never shown a model's probability): one tap names it, kept as the person's choice
apart from the model's names; «Ninguno» leaves it unnamed.

usage: species_acceptance_check.py URL --fixtures DIR [--finder basic] [--browsers chrome,firefox] [--only CASES]
--only: only the cases whose name starts with one of these (comma-separated): recheck-new, recheck-history, cards,
        live-odd, live-kiskadee, live-sparrow (so «recheck» or «live» run every case of that kind).

Fixtures (DIR, the fixtures' e2e/acceptance/): visits of the home server, its photos, video and record of each:
  odd.jpg, odd.mp4, odd.json      a house sparrow seen from behind for a second; v104 named the visit «Cachilo ceja
                                  amarilla» (one look at 94 %)
  kiskadee1..4.jpg, kiskadee.mp4, kiskadee.json
                                  a great kiskadee («Benteveo») at the tray, 35 s, with its four photos
  sparrow.jpg                     the species fixtures' sparrow.jpg: one clear photo of a house sparrow
  sparrow2.jpg                    a house sparrow, side view (the live case)
  yard.jpg                        the species fixtures' yard.jpg: the yard with no bird (1280x720)

Re-check (the visits are put in the app's storage unnamed, as the phone saved them; the app observes, stops, and its
idle re-check looks at their photos and video frames):
  recheck-new      fresh phone (empty history)  odd       stays «Sin identificar» (one picture of the wrong name)
                                                kiskadee  becomes «Benteveo» (2+ clear pictures)
                                                sparrow   stays «Sin identificar»: one photo is one clear picture
  recheck-history  40 «Gorrión común» visits    odd, sparrow  the same answers as the fresh phone
Cards (a phone 320 px wide, four visits in its storage, the list opened):
  cards          unsure, three candidates   «Sin identificar», «¿Qué ave es?» with the three by name (no number),
                                            best first, and «Ninguno»; no «¿Quizás …?»; the bar fits the card
                 tap «Gorrión común»       named «Gorrión común», «elegido por vos», stored as personSpecies; the
                                            model's own species is kept as it was
                 unsure, tap «Ninguno»      stays «Sin identificar», the bar goes, stored as personSpecies {none}
                 sure, with candidates      its name, its scientific name, and the other two small; no bar
                 a reload                   the same names
Live (a camera that shows the empty yard, then a photo of the bird in it for a moment, then the yard again):
  live-odd       fresh phone, odd for 2.5 s (one or two looks)  saved «Sin identificar», its card offers the candidates
  live-kiskadee  fresh phone, the 4 kiskadee photos, 4 s each   saved «Benteveo»
  live-sparrow   fresh phone, sparrow2 for 6 s                  saved «Gorrión común», its first candidate too
Prints what the app said (?diag lines) and ok/FAIL per case; RESULT: PASS or FAIL (exit code 1). Run it on the test computer
against a test copy of the app (never the live Multivista).
The live cases run in Chrome only, unless --only asks for them: headless Firefox has no WebGL on the test computer, so the
finder that comes with the app runs on the processor there and takes seconds per look. The re-check and card cases
run in both.
"""
import argparse, base64, json, pathlib, sys, time
from playwright.sync_api import sync_playwright

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("url")
ap.add_argument("--fixtures", required=True, help="the folder with the files above")
ap.add_argument("--finder", default="basic", help="the finder's id in the app: basic (the one that comes with it), lightweight, tuned...")
ap.add_argument("--browsers", default="chrome,firefox")
ap.add_argument("--only", default="")
ap.add_argument("--wait", type=int, default=240, help="seconds to wait for the idle re-check")
ap.add_argument("--verbose", action="store_true", help="print every ?diag line")
a = ap.parse_args()
FIX = pathlib.Path(a.fixtures)
b64 = lambda name: base64.b64encode((FIX / name).read_bytes()).decode()
area = lambda name: json.loads((FIX / name).read_text()).get("caja")
failures = []


def ok(cond, what, seen=""):
    print(("  ok   " if cond else "  FAIL ") + what + (f"  [{seen}]" if seen != "" else ""), flush=True)
    if not cond:
        failures.append(what)


GENERIC = ("Sin identificar", "Pájaro", "Pajarito")
# The camera: the empty yard (1920x1080, as the phones record); window.__show(photo, x, y, ms) shows a photo of a bird in
# it (its own pixels, as the phone's photos keep the camera's) for a moment.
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
# n visits of house sparrows in the device's history (the app's own format: start, seconds, names, metres, birds)
HISTORY = """n => { const t = Date.now() - 86400e3;
  localStorage.setItem('pajaritos-history', JSON.stringify([...Array(n)].map((_, k) => [t + k * 60e3, 8, ['Gorrión común'], 2, 1]))); }"""
# Visits as the phone stores them (the record's fields are the app's). `guess`: the model's species, already re-checked
# (`sure` says whether it named the visit); `candidates`: its likeliest species with their shares.
SEED = """async visits => {
  const blob = (b, t) => { const s = atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return new Blob([u], {type: t}); };
  const thumb = async b => { const bm = await createImageBitmap(b), c = document.createElement('canvas'); c.width = 320; c.height = 240;
    c.getContext('2d').drawImage(bm, 0, 0, 320, 240); return c.toDataURL('image/jpeg', 0.8); };
  const db = await new Promise(ok => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => ok(r.result); });
  for (const [k, v] of visits.entries()) {
    const photos = v.photos.map(f => blob(f, 'image/jpeg')), t = Date.now() - 20 * 60e3 + k * 60e3;
    const c = {id: t, recordedAt: t, durationSeconds: v.durationSeconds, blob: v.mp4 ? blob(v.mp4, 'video/mp4') : new Blob([new Uint8Array(64)], {type: 'video/mp4'}), thumb: await thumb(photos[0]), photo: photos[0],
      photos: await Promise.all(photos.slice(1).map(async (f, j) => ({photo: f, thumb: await thumb(f), t: t + 1000 * (j + 1), quality: 0.5}))),
      confidence: 0.8, species: v.guess ? {confidence: 0.4, sure: false, ...v.guess} : {i: -1, sci: '', en: '', es: '', confidence: 0, sure: false, none: true},
      ...(v.candidates ? {speciesCandidates: v.candidates} : {}),
      otherSpecies: [], photoName: null, distanceMeters: null, maxBirds: 1, fps: 30, birdBox: v.area, rotationDegrees: 0, rotationFixed: true, extras: [], saved: false, metadataStripped: true,
      source: v.source, ...(v.guess ? {recheckedAt: t, countedAt: t} : {})};
    await new Promise(ok => { const tx = db.transaction('clips', 'readwrite'); tx.objectStore('clips').put(c); tx.oncomplete = ok; });
  }
  db.close(); }"""
# Every stored visit, with the changes kept apart from it since v97 (the «visit-change:» records).
READ = """async () => { const db = await new Promise(ok => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => ok(r.result); });
  const all = await new Promise(ok => { const tx = db.transaction(['clips', 'kv']), o = {}; tx.objectStore('clips').getAll().onsuccess = e => o.c = e.target.result;
    tx.objectStore('kv').getAll(IDBKeyRange.bound('visit-change:', 'visit-change:\\uffff')).onsuccess = e => o.k = e.target.result;
    tx.oncomplete = () => { const m = new Map(o.k.map(x => [String(x.id), x])); ok(o.c.map(c => ({...c, ...(m.get(String(c.id)) || {})}))); }; });
  db.close();
  return all.sort((x, y) => x.id - y.id).map(c => ({source: c.source || null, id: c.id, counted: !!c.countedAt, species: c.species && (c.species.es || c.species.en) || null,
    sure: !!(c.species && c.species.sure), others: (c.otherSpecies || []).map(o => o.es || o.en), person: c.personSpecies || null,
    candidates: (c.speciesCandidates || []).map(o => o.es || o.en)})); }"""
# The cards of the «Visitas» list: the name each shows, the small lines under it, the species choice's buttons, and
# whether that choice fits the card (nothing wider than the card, the card no wider than the screen).
CARDS = """() => [...document.querySelectorAll('#visit-list .visit-card')].map(c => { const sp = c.querySelector('.species-name'), choice = c.querySelector('.species-choice');
  return {name: sp ? [...sp.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim() : '',
    small: sp ? [...sp.querySelectorAll('i')].map(i => i.textContent).join(' | ') : '', thumb: c.querySelector('img').src,
    choice: choice ? [...choice.querySelectorAll('button')].map(b => b.textContent) : null,
    fits: !choice || (choice.scrollWidth <= choice.clientWidth && [...choice.querySelectorAll('button')].every(b => b.getBoundingClientRect().right <= c.getBoundingClientRect().right + 0.5)),
    inside: c.getBoundingClientRect().right <= document.documentElement.clientWidth + 0.5}; })"""
# Clicks the button with that text on the card that shows that thumbnail (the cards carry no id)
CLICK = """([thumb, text]) => { const card = [...document.querySelectorAll('#visit-list .visit-card')].find(el => el.querySelector('img').src === thumb);
  const b = card && [...card.querySelectorAll('button')].find(x => x.textContent === text); if (b) b.click(); return !!b; }"""
THUMBS = "async () => { const db = await new Promise(ok => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => ok(r.result); }); " \
         "const all = await new Promise(ok => { const q = db.transaction('clips').objectStore('clips').getAll(); q.onsuccess = () => ok(q.result); }); db.close(); " \
         "return Object.fromEntries(all.map(c => [c.source, c.thumb])); }"


def visit_name(c):
    """the visit's name, as the app joins it (visitSpeciesNames): a person's choice first, then the model's"""
    person = c.get("person")
    main = ("Sin identificar" if person.get("none") else person.get("es") or person.get("en")) if person \
        else c["species"] if c["sure"] and c["species"] else "Sin identificar"
    names = [main] + list(c["others"])
    names = [n for k, n in enumerate(names) if n not in names[:k]]
    if len(names) > 1 and names[0] in GENERIC:
        names = names[1:]
    return " y ".join(names)


def open_app(p, browser, history, finder, width=393):
    b = p.chromium.launch(headless=True, channel="chrome", args=["--autoplay-policy=no-user-gesture-required"]) if browser == "chrome" \
        else p.firefox.launch(headless=True, firefox_user_prefs={"media.navigator.permission.disabled": True, "media.navigator.streams.fake": True})
    ctx = b.new_context(locale="es-AR", viewport={"width": width, "height": 852}, service_workers="block",
                        **({"permissions": ["camera"]} if browser == "chrome" else {}))
    ctx.add_init_script(CAMERA.replace("FINDER", finder))
    pg = ctx.new_page(); errors, diag = [], []
    pg.on("pageerror", lambda e: errors.append(str(e)[:200]))
    pg.route("**/fixture/yard.jpg", lambda r: r.fulfill(path=str(FIX / "yard.jpg"), content_type="image/jpeg"))

    def route(r):
        if "/_diag" in r.request.url and r.request.post_data:
            diag.append(r.request.post_data[9:])
            if a.verbose:
                print("      ·", r.request.post_data[:200], flush=True)
        r.fulfill(status=204, body="")
    pg.route("**/_*", route)
    pg.goto(a.url + "?diag", wait_until="load"); pg.wait_for_timeout(1200)
    if history:
        pg.evaluate(HISTORY, history)
    return b, pg, errors, diag


def observe(pg, diag, finder):
    """reload (the app reads its storage), get the finder if it is a downloaded one, and start observing the empty yard"""
    pg.reload(wait_until="load"); pg.wait_for_timeout(1500)
    if finder != "basic":
        pg.click("#tab-settings")
        pg.click("#settings-tab-species")
        pg.wait_for_selector(f'.finder-option[data-id="{finder}"]')
        if pg.query_selector(f'.finder-option[data-id="{finder}"] [data-action=download]'):
            pg.click(f'.finder-option[data-id="{finder}"] [data-action=download]')
        pg.wait_for_selector(f'.finder-option[data-id="{finder}"] [data-action=delete]', timeout=180000)
    pg.click("#tab-watch"); pg.wait_for_timeout(500); pg.click("#watch-toggle")
    t0 = time.time()
    while time.time() - t0 < 180 and not any("STARTS watching" in d for d in diag):
        pg.wait_for_timeout(500)
    return any("STARTS watching" in d for d in diag)


def cards_of(pg):
    pg.click("#tab-visits"); pg.wait_for_timeout(1000)
    return pg.evaluate(CARDS)


def recheck(p, browser, history, visits, expected):
    print(f"-- re-check · {browser} · history: {history} «Gorrión común» visits", flush=True)
    b, pg, errors, diag = open_app(p, browser, history, a.finder)
    try:
        pg.evaluate(SEED, visits)
        ok(observe(pg, diag, a.finder), "the app starts observing (finder and species ready)")
        pg.wait_for_timeout(3000); pg.click("#watch-toggle")   # stop: nothing to wait for, the re-check starts at its next turn
        t0 = time.time()
        while time.time() - t0 < a.wait:
            v = pg.evaluate(READ)
            if v and all(x["counted"] for x in v):
                break
            pg.wait_for_timeout(3000)
        for d in diag:
            if "photos rechecked" in d:
                print("     ", d[:330], flush=True)
        v = {x["source"]: x for x in pg.evaluate(READ)}
        for source, want in expected.items():
            x = v.get(source) or {}
            ok(bool(x.get("counted")) and visit_name(x) == want, f"{source}: «{want}»", visit_name(x) if x else "not there")
        ok(not errors, "no page errors", str(errors[:3]) if errors else "")
    finally:
        b.close()


THREE = [{"sci": "Passer domesticus", "en": "House Sparrow", "es": "Gorrión común", "p": 0.62},
         {"sci": "Zonotrichia capensis", "en": "Rufous-collared Sparrow", "es": "Chingolo", "p": 0.21},
         {"sci": "Ammodramus humeralis", "en": "Grassland Sparrow", "es": "Cachilo ceja amarilla", "p": 0.08}]


def cards(p, browser):
    print(f"-- cards · {browser} · 320 px · three unsure visits with candidates and a sure one", flush=True)
    b, pg, errors, diag = open_app(p, browser, 0, a.finder, width=320)
    try:
        # each visit its own photo: the cards are told apart by their thumbnails
        unsure = lambda source, photo: {"source": source, "photos": [b64(photo)], "mp4": None, "area": None, "durationSeconds": 5, "guess": RARE_SPECIES, "candidates": THREE}
        pg.evaluate(SEED, [unsure("unsure", "odd.jpg"), unsure("pick", "sparrow2.jpg"), unsure("none", "kiskadee1.jpg"),
                           {"source": "sure", "photos": [b64("sparrow.jpg")], "mp4": None, "area": None, "durationSeconds": 5,
                            "guess": {**SPARROW_SPECIES, "confidence": 0.95, "sure": True}, "candidates": [{**THREE[0], "p": 0.95}, {**THREE[1], "p": 0.03}, {**THREE[2], "p": 0.01}]}])
        pg.reload(wait_until="load"); pg.wait_for_timeout(1500)
        thumbs = pg.evaluate(THUMBS)
        by_source = lambda: {next(s for s, t in thumbs.items() if t == c["thumb"]): c for c in cards_of(pg)}
        seen = by_source()
        print("     ", json.dumps({s: {k: v for k, v in c.items() if k != "thumb"} for s, c in seen.items()}, ensure_ascii=False), flush=True)
        want = ["Gorrión común", "Chingolo", "Cachilo ceja amarilla", "Ninguno"]
        ok(all(seen[s]["name"] == "Sin identificar" and seen[s]["choice"] == want for s in ("unsure", "pick", "none")),
           "an unsure visit: «Sin identificar», its three candidates best first by name only, and «Ninguno»", [seen[s]["choice"] for s in seen])
        ok(not any("Quizás" in c["small"] for c in seen.values()), "no «¿Quizás …?» line", [c["small"] for c in seen.values()])
        ok(all(c["fits"] and c["inside"] for c in seen.values()), "on a 320-px phone the choice fits its card", [(c["fits"], c["inside"]) for c in seen.values()])
        ok(seen["sure"]["name"] == "Gorrión común" and seen["sure"]["choice"] is None and "Passer domesticus" in seen["sure"]["small"]
           and "puede ser" not in seen["sure"]["small"] and "Chingolo" not in seen["sure"]["small"] and "%" not in seen["sure"]["small"],
           "a sure visit keeps its one name and its scientific name: no other likely species, no number and no choice", seen["sure"])
        ok(pg.evaluate(CLICK, [thumbs["pick"], "Gorrión común"]), "tap «Gorrión común»"); pg.wait_for_timeout(1000)
        ok(pg.evaluate(CLICK, [thumbs["none"], "Ninguno"]), "tap «Ninguno» on another"); pg.wait_for_timeout(1000)
        seen = by_source(); stored = {x["source"]: x for x in pg.evaluate(READ)}
        ok(seen["pick"]["name"] == "Gorrión común" and seen["pick"]["small"] == "elegido por vos" and seen["pick"]["choice"] is None,
           "the tapped one is «Gorrión común», «elegido por vos», and its choice is gone", seen["pick"])
        person = stored["pick"]["person"] or {}
        ok(person.get("sci") == "Passer domesticus" and person.get("p") == 0.62 and person.get("chosenAt") and stored["pick"]["species"] == "Cachilo ceja amarilla" and not stored["pick"]["sure"],
           "stored as the person's choice (personSpecies), apart from the model's own species", (stored["pick"]["person"], stored["pick"]["species"], stored["pick"]["sure"]))
        ok(seen["none"]["name"] == "Sin identificar" and seen["none"]["choice"] is None and (stored["none"]["person"] or {}).get("none") is True,
           "«Ninguno» leaves it «Sin identificar», without the choice, stored as {none}", (seen["none"], stored["none"]["person"]))
        ok(seen["unsure"]["choice"] == want, "the untouched one still offers its choice", seen["unsure"]["choice"])
        pg.reload(wait_until="load"); pg.wait_for_timeout(1500); seen = by_source()
        ok([seen[s]["name"] for s in ("unsure", "pick", "none", "sure")] == ["Sin identificar", "Gorrión común", "Sin identificar", "Gorrión común"],
           "after a reload: the same names", [(s, c["name"]) for s, c in seen.items()])
        ok(not errors, "no page errors", str(errors[:3]) if errors else "")
    finally:
        b.close()


def live(p, browser, history, photos, ms, want, what, offers_choice=False, first_candidate=None):
    print(f"-- live · {browser} · history: {history} «Gorrión común» visits · {what}", flush=True)
    b, pg, errors, diag = open_app(p, browser, history, a.finder)
    try:
        ok(observe(pg, diag, a.finder), "the app starts observing")
        pg.wait_for_timeout(6000)
        n0 = len(diag)
        for f in photos:   # where the phone's birds are: on the floor, left of the middle
            pg.evaluate("([src, x, y, ms]) => window.__show(src, x, y, ms)", ["data:image/jpeg;base64," + b64(f), 620, 560, ms])
        t0 = time.time()
        while time.time() - t0 < 60 and not any("video ends" in d for d in diag[n0:]):
            pg.wait_for_timeout(500)
        pg.wait_for_timeout(5000)
        for d in diag[n0:]:
            if " · distance ~" in d or "video ends" in d or "video starts" in d or "other bird" in d:
                print("     ", d[:200], flush=True)
        v = pg.evaluate(READ)
        ok(len(v) >= 1, "a visit was saved", len(v))
        if v:
            ok(all(visit_name(x) in (want, "Sin identificar") for x in v) and (want == "Sin identificar" or any(visit_name(x) == want for x in v)),
               f"the visit is «{want}»", [visit_name(x) for x in v])
        if v and offers_choice:
            pg.click("#watch-toggle"); pg.wait_for_timeout(500)   # stop observing: the camera view leaves the list alone
            seen = cards_of(pg)
            ok(bool(seen) and all(c["name"] == "Sin identificar" and c["choice"] and c["choice"][-1] == "Ninguno" for c in seen),
               "its card names no species and offers the candidates to choose", [(c["name"], c["choice"]) for c in seen])
        if v and first_candidate:
            ok(all(x["candidates"][:1] == [first_candidate] for x in v if visit_name(x) == want), f"its first candidate is «{first_candidate}»", [x["candidates"] for x in v])
        ok(not errors, "no page errors", str(errors[:3]) if errors else "")
    finally:
        b.close()


SPARROW_SPECIES = {"i": 23, "sci": "Passer domesticus", "en": "House Sparrow", "es": "Gorrión común"}
RARE_SPECIES = {"i": 154, "sci": "Ammodramus humeralis", "en": "Grassland Sparrow", "es": "Cachilo ceja amarilla"}
ODD = {"source": "odd", "photos": [b64("odd.jpg")], "mp4": b64("odd.mp4"), "area": area("odd.json"), "durationSeconds": 9}
KISKADEE = {"source": "kiskadee", "photos": [b64(f"kiskadee{k}.jpg") for k in (1, 2, 3, 4)], "mp4": b64("kiskadee.mp4"), "area": area("kiskadee.json"), "durationSeconds": 35}
SPARROW = {"source": "sparrow", "photos": [b64("sparrow.jpg")], "mp4": None, "area": None, "durationSeconds": 5}
CASES = {
    "recheck-new": lambda p, br: recheck(p, br, 0, [ODD, KISKADEE, SPARROW], {"odd": "Sin identificar", "kiskadee": "Benteveo", "sparrow": "Sin identificar"}),
    "recheck-history": lambda p, br: recheck(p, br, 40, [ODD, SPARROW], {"odd": "Sin identificar", "sparrow": "Sin identificar"}),
    "cards": cards,
    "live-odd": lambda p, br: live(p, br, 0, ["odd.jpg"], 2500, "Sin identificar", "the odd-view sparrow for 2.5 s", offers_choice=True),
    "live-kiskadee": lambda p, br: live(p, br, 0, [f"kiskadee{k}.jpg" for k in (1, 2, 3, 4)], 4000, "Benteveo", "four kiskadee photos, 4 s each"),
    "live-sparrow": lambda p, br: live(p, br, 0, ["sparrow2.jpg"], 6000, "Gorrión común", "a clear sparrow for 6 s on a fresh phone", first_candidate="Gorrión común"),
}
with sync_playwright() as p:
    for browser in a.browsers.split(","):
        for case_name, case in CASES.items():
            if a.only and not any(case_name.startswith(x) for x in a.only.split(",")):
                continue
            if browser == "firefox" and case_name.startswith("live") and not a.only:
                print(f"-- {case_name} · firefox: not run (the live cases are Chrome's, see the top of this file)", flush=True)
                continue
            case(p, browser)
print("RESULT:", "FAIL " + " | ".join(failures) if failures else "PASS")
sys.exit(1 if failures else 0)
