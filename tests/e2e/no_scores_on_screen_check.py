"""No model's probability on screen: the app and Multivista's viewer show species and detections in words, never «N %».

People never see a percentage for a species or a detection: the species card says how sure it is in words, the other
likely species are names, a visit's card shows its scientific name and its other candidates without numbers, the species
choice's buttons are names, the camera's labels name the bird or the person, and «Qué tan seguro…» in Ajustes is a
word. Battery, storage and download progress keep their percentages.

The app (--url), for each language (es-AR, en-US), at a phone's size:
  watch     a camera that shows the photo watches for a while; every label drawn on the camera's overlay is read
            (Chrome only)
  visits    four seeded visits (sure with candidates, unsure with candidates, chosen by the person, unnamed): the list's
            cards and the species choice
  photo     «Foto» with the photo: the species card and the labels on the photo
  settings  the slider «Qué tan seguro tiene que estar para grabar» at its three levels
Every text found is scanned for a number followed by «%»; a line about the battery, storage or a download is allowed.
The cards and the species card are also scanned for what was removed from the phone app (tests/gate/owner_removed.json,
the items marked 'phoneApp': «También puede ser», «¿Quizás…?»).

The viewer (--viewer), in each of its four looks and both languages: every screen and filter combination
(tests/lib/viewer_screens_walk.py: Inicio, each phone's screen, Visitas by day, species, «Sin identificar», «Nuevas»,
«Sin confirmar» and camera, Favoritas, Estadísticas by day, Ajustes, Acerca de, and in each list its visits' photo,
video with its track and «Dónde lo vio»). On each screen every shown text, label and canvas text is read, and every
phone picture shown (tests/lib/viewer_scores.py says what counts); only the debug view may show the phones' raw lines.
All combinations and visits in --full-look, each screen once in the others. The viewer only reads: its requests that
would change something are answered by the check.
  --plant      the engine's answers carry the scores older phones wrote (names, alternatives, captions, a v123 phone's
               picture, a finder's line): the fixture run, on a test Multivista's seeded visits
  --tree-page  the viewer is this tree's page over that engine's data: a real engine that runs another release
  --screenshots DIR  a picture of every screen of the full look

usage: no_scores_on_screen_check.py --url <the app> --photo <a photo with a bird> [--browser chrome|webkit]
       no_scores_on_screen_check.py --viewer <a Multivista's viewer> [--plant] [--tree-page] [--browser chrome|webkit]
                                    [--looks calma-light,calma-dark,vidrio,diario] [--full-look calma-light]
                                    [--visits N] [--screenshots DIR]
Prints ok/FAIL per screen (the viewer: per look and language, and each place found) and RESULT: PASS or FAIL N (exit
code 1).
"""
import argparse, base64, json, pathlib, re, sys
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))
from guarded_browser import browser as guarded_browser  # noqa: E402
import viewer_looks  # noqa: E402
import viewer_scores  # noqa: E402
from viewer_screens_walk import walk as walk_viewer_screens  # noqa: E402

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", help="the app")
ap.add_argument("--photo", help="a photo with a bird in it (the yard with a sparrow), for the app")
ap.add_argument("--viewer", help="a Multivista's viewer")
ap.add_argument("--plant", action="store_true", help="the viewer's answers carry older phones' scores")
ap.add_argument("--tree-page", action="store_true", help="this tree's viewer page over the engine's data")
ap.add_argument("--looks", default=",".join(viewer_looks.LOOKS))
ap.add_argument("--full-look", default="calma-light")
ap.add_argument("--visits", type=int, default=2, help="visits opened in each list of the full look")
ap.add_argument("--width", type=int, default=1369)
ap.add_argument("--screenshots")
ap.add_argument("--browser", default="chrome", choices=["chrome", "chromium", "webkit"])
ap.add_argument("--watch-seconds", type=int, default=20)
A = ap.parse_args()
if not A.viewer and not (A.url and A.photo):
    ap.error("give --url and --photo (the app), or --viewer")
A.browser = "chrome" if A.browser == "chromium" else A.browser
PHOTO = pathlib.Path(A.photo) if A.photo else None
PHOTO_DATA = "data:image/jpeg;base64," + base64.b64encode(PHOTO.read_bytes()).decode() if PHOTO else ""

# A number with a percent sign, and the lines that may carry one (battery, storage, a download's progress).
SCORE = re.compile(r"\d\s?%")
ALLOWED = re.compile(r"bater|battery|bajando|downloading|descargando|usado|used", re.I)

# The camera shows the photo; every string drawn on a canvas is kept with that canvas's id.
INIT = """
window.__drawn = [];
const fillText = CanvasRenderingContext2D.prototype.fillText;
CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) {
  window.__drawn.push([(this.canvas && this.canvas.id) || '', String(text)]);
  return fillText.call(this, text, ...rest);
};
window.__heldMediaDevices = navigator.mediaDevices;
if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => {
  const photo = new Image(); photo.src = PHOTO_DATA; await photo.decode();
  const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const g = c.getContext('2d'); let k = 0;
  (function draw() { g.drawImage(photo, 0, 0, 1280, 720); g.fillStyle = 'rgba(0,0,0,0.02)'; g.fillRect(k++ % 9, 0, 3, 3);
    requestAnimationFrame(draw); })();
  return c.captureStream(15);
};
localStorage.setItem('pajaritos-tour', '1'); localStorage.setItem('pajaritos-install-dismissed', '1');
if (!localStorage.getItem('pajaritos-settings')) localStorage.setItem('pajaritos-settings', JSON.stringify({startDelaySeconds: '0'}));
"""

# Visits as the phone stores them: sure with candidates, unsure with candidates (the species choice), chosen by the
# person, and unnamed.
SEED = """async photo => {
  const blob = await (await fetch(photo)).blob();
  const db = await new Promise(ok => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => ok(r.result); });
  const sparrow = {sci: 'Passer domesticus', en: 'House Sparrow', es: 'Gorrión común'},
    sparrowFinch = {sci: 'Zonotrichia capensis', en: 'Rufous-collared Sparrow', es: 'Chingolo'},
    kiskadee = {sci: 'Pitangus sulphuratus', en: 'Great Kiskadee', es: 'Benteveo común'};
  const candidates = [{...sparrow, p: 0.62}, {...sparrowFinch, p: 0.21}, {...kiskadee, p: 0.08}];
  const visits = [
    {species: {i: 1, ...sparrow, confidence: 0.95, sure: true}, speciesCandidates: [{...sparrow, p: 0.95}, {...sparrowFinch, p: 0.03}, {...kiskadee, p: 0.01}]},
    {species: {i: 2, ...kiskadee, confidence: 0.4, sure: false}, speciesCandidates: candidates},
    {species: {i: 2, ...kiskadee, confidence: 0.4, sure: false}, speciesCandidates: candidates, personSpecies: {...sparrow, p: 0.62, chosenAt: Date.now()}},
    {species: {i: -1, sci: '', en: '', es: '', confidence: 0, sure: false, none: true}},
  ];
  // WebKit's test sessions refuse Blobs in IndexedDB: there the visits keep only their thumbnail
  const store = withBlobs => { const tx = db.transaction('clips', 'readwrite');
    visits.forEach((v, k) => { const t = Date.now() - 3600e3 + k * 60e3;
      tx.objectStore('clips').put({id: t, recordedAt: t, durationSeconds: 6,
        blob: withBlobs ? new Blob([new Uint8Array(64)], {type: 'video/mp4'}) : null, thumb: photo, photo: withBlobs ? blob : null,
        photos: [], confidence: 0.8, otherSpecies: [], distanceMeters: 2.4, maxBirds: 1, fps: 30, rotationDegrees: 0,
        rotationFixed: true, extras: [], saved: false, metadataStripped: true, recheckedAt: t, countedAt: t, ...v}); });
    return new Promise((ok, bad) => { tx.oncomplete = ok; tx.onerror = tx.onabort = () => bad(tx.error); }); };
  try { await store(true); } catch (error) { await store(false); }
  db.close(); }"""

failures = []


def ok(cond, what, seen=""):
    print(("  ok   " if cond else "  FAIL ") + what + (f"  [{seen}]" if seen != "" else ""), flush=True)
    if not cond:
        failures.append(what)


# The removed list: its items marked for the phone app never show there (tests/gate/owner_removed.json).
REMOVED = [item for item in json.loads((pathlib.Path(__file__).resolve().parents[1] / "gate" / "owner_removed.json")
                                       .read_text(encoding="utf-8"))["items"] if item.get("phoneApp")]


def removed_in(texts):
    """The lines of `texts` that show something removed from the phone app, each with the item's id."""
    found = []
    for item in REMOVED:
        shown, allowed = re.compile(item["text"], re.I), re.compile(item["except"], re.I) if item.get("except") else None
        found += [item["id"] + ": " + line for text in texts for line in str(text).splitlines()
                  if shown.search(line) and not (allowed and allowed.search(line))]
    return found


def scores_in(texts):
    """The lines of `texts` that show a number with «%» and are not about the battery, storage or a download."""
    return [line for text in texts for line in str(text).splitlines() if SCORE.search(line) and not ALLOWED.search(line)]


def visible_text(page, selector):
    return page.evaluate("s => [...document.querySelectorAll(s)].map(e => e.innerText).join('\\n')", selector)


def drawn_on(page, canvas_ids):
    return [text for canvas, text in page.evaluate("() => window.__drawn") if canvas in canvas_ids]


def run(browser, locale):
    language = locale[:2]
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, locale=locale, ignore_https_errors=True,
                              **({"permissions": ["camera"]} if A.browser == "chrome" else {}))
    ctx.add_init_script(INIT.replace("PHOTO_DATA", repr(PHOTO_DATA)))
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(A.url, wait_until="load")
    page.wait_for_timeout(1200)
    if page.locator("#welcome-dialog.is-on").count():
        page.click("#welcome-skip")

    # watch: the camera shows the photo; the overlay's labels are read while the app watches (Chrome: Linux WebKit's
    # test sessions cannot show a canvas's stream in a <video>)
    if A.browser == "chrome":
        page.click("#watch-toggle")
        # the first labels wait for the finder to load; then the app watches a while longer
        try:
            page.wait_for_function("() => window.__drawn.some(([canvas]) => canvas === 'camera-overlay')", timeout=120000)
        except Exception:
            pass
        page.wait_for_timeout(A.watch_seconds * 1000)
        labels = drawn_on(page, ("camera-overlay",))
        if page.locator("#watch-toggle.is-on").count():
            page.click("#watch-toggle")
            page.wait_for_timeout(800)
        ok(bool(labels) and not scores_in(labels), f"{language} watch: the camera's labels carry no score ({len(labels)} drawn)",
           sorted(set(labels))[:8])

    # visits: the seeded cards and the species choice
    page.evaluate(SEED, PHOTO_DATA)
    page.reload(wait_until="load")
    page.wait_for_timeout(1500)
    page.click("#tab-visits")
    page.wait_for_timeout(800)
    cards = visible_text(page, "#visit-list .visit-card")
    choice = visible_text(page, "#visit-list .species-choice")
    ok(bool(choice.strip()) and not scores_in([cards]), f"{language} visits: cards and the species choice carry no score",
       scores_in([cards])[:4] or choice.replace("\n", " · ")[:120])
    ok(not removed_in([cards, choice]), f"{language} visits: nothing removed shows on the cards",
       removed_in([cards, choice])[:4])

    # photo: the species card, its badges and the labels drawn on the photo
    page.click("#tab-identify")
    page.wait_for_timeout(400)
    page.set_input_files("#identify-file", str(PHOTO))
    page.wait_for_function("() => document.querySelector('#identify-results .identify-result') || "
                           "document.querySelector('#identify-results button.button-accent')", timeout=180000)
    if not page.locator("#identify-results .identify-result").count():
        page.click("#identify-results button.button-accent")
        page.wait_for_selector("#identify-results .identify-result", timeout=180000)
    page.wait_for_timeout(800)
    card = visible_text(page, "#panel-identify")
    photo_labels = drawn_on(page, ("identify-canvas",))
    ok(not scores_in([card]) and not scores_in(photo_labels),
       f"{language} photo: the species card, its badges and the photo's labels carry no score",
       (scores_in([card]) + scores_in(photo_labels))[:4] or card.replace("\n", " · ")[:120])
    ok(not removed_in([card]), f"{language} photo: nothing removed shows on the species card", removed_in([card])[:4])

    # settings: «Qué tan seguro…» at its three levels
    page.click("#tab-settings")
    page.wait_for_timeout(400)
    page.click("#settings-tab-advanced")
    levels = []
    for value in (30, 50, 70):
        page.evaluate("v => { const s = document.getElementById('setting-min-score'); s.value = v; "
                      "s.dispatchEvent(new Event('input', {bubbles: true})); }", value)
        page.wait_for_timeout(150)
        levels.append(page.evaluate("() => document.getElementById('min-score-value').textContent"))
    settings = visible_text(page, "#panel-settings")
    ok(len(set(levels)) == 3 and all(level.strip() for level in levels) and not scores_in(levels + [settings]),
       f"{language} settings: the record threshold is a word at each level, and no score shows", levels)
    ok(not errors, f"{language}: no page errors", errors[:3])
    ctx.close()


def walk_viewer(browser, look, locale):
    """One look and language of the viewer: every screen, and what each showed with a score."""
    full = look == A.full_look
    context = browser.new_context(viewport={"width": A.width, "height": viewer_looks.HEIGHTS.get(A.width, 900)},
                                  locale=locale, ignore_https_errors=True)
    context.add_init_script(viewer_looks.stored_look(look))
    viewer_scores.install(context)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    reader = viewer_scores.ScoreReader(page)
    if A.plant:
        viewer_scores.plant_scores(page)
    if A.tree_page:
        viewer_scores.serve_tree_page(page, A.viewer)
    page.goto(A.viewer, wait_until="load")
    page.wait_for_selector("#visits", state="attached", timeout=30000)
    page.wait_for_timeout(2500)
    found, screens = {}, []
    folder = pathlib.Path(A.screenshots) if A.screenshots and full else None

    def on_screen(name):
        screens.append(name)
        for where, words in reader.leaks():
            found.setdefault((where, words), name)
        if folder:
            folder.mkdir(parents=True, exist_ok=True)
            slug = re.sub(r"[^a-z0-9]+", "-", f"{look} {locale[:2]} {len(screens):03d} {name}".lower()).strip("-")
            page.screenshot(path=str(folder / f"{slug[:120]}.png"))

    walk_viewer_screens(page, on_screen, combinations=full, visits_per_list=A.visits if full else 1)
    ok(not found, f"viewer {look} {locale[:2]}: {len(screens)} screens, {len(found)} places with a score",
       f"{len(set(found.values()))} screens" if found else "")
    for (where, words), screen in sorted(found.items(), key=lambda item: item[1]):
        print(f"    {screen}  |  {where}  |  {words[:150]}", flush=True)
    ok(not errors, f"viewer {look} {locale[:2]}: no page errors", errors[:3])
    context.close()
    return len(found)


with sync_playwright() as p, guarded_browser(p, A.browser) as browser:
    if A.url:
        for locale in ("es-AR", "en-US"):
            run(browser, locale)
    if A.viewer:
        places = 0
        for look in A.looks.split(","):
            for locale in viewer_looks.LANGUAGES:
                places += walk_viewer(browser, look, locale)
        print(f"viewer: {places} places with a score in all", flush=True)
print("RESULT: " + ("PASS" if not failures else "FAIL " + str(len(failures))), flush=True)
sys.exit(1 if failures else 0)
