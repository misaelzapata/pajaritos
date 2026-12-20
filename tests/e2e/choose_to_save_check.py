"""«Elegir qué guardar» (v107): on a phone, choosing which visits go to the gallery, and seeing which are saved.

A web app cannot put a video in the gallery without a tap: each tap sends one share sheet, of at most 5 videos / 25 MB
on an iPhone and 10 / 40 MB on Android. Before v107 the only way was «Guardar N videos en Fotos», oldest first, every
visit. Since v107 «Visitas» has a filter («Todas», «Sin guardar», «Guardadas») and a mark on each saved visit, and
«Elegir»: tap visits (or a day's «Elegir las N sin guardar») and «Guardar» sends only those, in the same batches.

No server at all: the app is served by this script as plain files (no Multivista, no ?diag), every request the page
makes is recorded, and only GETs of the app's own files are allowed. The share sheet is a stand-in (neither
Playwright browser can show one): it records each call (the files' names and sizes, whether the tap's activation was
still on) and answers «ok» or, for one step, cancels as a person closing the sheet would.

Each case in a fresh profile (WebKit keeps videos in IndexedDB only in a persistent one); the phones with touch:
  webkit    iPhone 15 Pro (393x659, iOS Safari UA): «Guardar N videos en Fotos», 5 videos / 25 MB per sheet
  chrome    Pixel 7 (412x839, Android Chrome UA): «Guardar N videos en la galería», 10 videos / 40 MB per sheet
  computer  Chrome on a computer (1280x800, mouse, no folder picker): «Descargar N videos», all at once, as before;
            «Elegir» downloads only the chosen ones
The visits (29), stored as the app stores them, three days apart:
  C0-C11  three days ago, 12 small ones, none saved
  A0-A5   two days ago: A0 saved to Fotos, A1 downloaded, A2 only shared, A3 a video that can't be read, A4 not saved,
          A5 not saved and big (14 MB)
  B0-B9   yesterday: B0 saved to Fotos, B1 saved to a folder, the rest not saved, B3 and B6 big (14 MB)
  U       an unconfirmed visit (folded at the end of the list)
Steps: the counts on the filter, the badge and the save button; each filter shows exactly its visits, and each card
its mark; «Elegir»: a visit that can't be read can't be chosen, the bar counts what is chosen and how many go now;
«Guardar» sends exactly the chosen ones, oldest first, in the phone's batches (the byte cap binds here: iPhone 4+2+2,
Android 6+2), marks only those saved (a downloaded one chosen goes to Fotos too) and says how many are left of the
chosen ones only; «Cancelar»; a day's «Elegir las 12 sin guardar» (the count cap binds: iPhone 5+5+2, Android 10+2),
a cancelled sheet marks nothing; the visits not chosen are not asked for; the buttons fit a 320-px phone (fit_check's
rules, tests/lib/fit_probe.js); the texts in English. Writes screenshots with --shots.

usage: choose_to_save_check.py [--app DIR] [--media DIR] [--cases webkit,chrome,computer] [--shots DIR]
  --app    the app folder to serve (default: this repository's app/)
  --media  a folder with bird.png, the visits' thumbnail (default: the bundled hornero photo)
Prints «ok»/«FAIL» per check and «RESULT:» at the end.
"""
import argparse, base64, functools, http.server, os, pathlib, re, shutil, sys, tempfile, threading
from playwright.sync_api import sync_playwright

LIB = pathlib.Path(__file__).resolve().parents[1] / "lib"
# fit_check's rules: text cut short, off the screen, a button on two lines
FIT_PROBE = (LIB / "fit_probe.js").read_text(encoding="utf-8")
ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--app", default=str(pathlib.Path(__file__).resolve().parents[2] / "app"))
ap.add_argument("--media", default=None, help="a folder with bird.png")
ap.add_argument("--cases", default="webkit,chrome,computer")
ap.add_argument("--shots", default="", help="a folder for screenshots of «Visitas»")
a = ap.parse_args()
failures = []


def ok(cond, what, seen=""):
    print(("  ok   " if cond else "  FAIL ") + what + (f"  [{seen}]" if seen != "" else ""), flush=True)
    if not cond:
        failures.append(what)
    return cond


# ---------------------------------------------------------------- the app, as plain files
requests_seen = []  # (method, path) of every request the server got


class AppFiles(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        requests_seen.append(("GET", self.path)); super().do_GET()

    def do_POST(self):
        requests_seen.append(("POST", self.path)); self.send_error(405)


file_server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(AppFiles, directory=os.path.abspath(a.app)))
threading.Thread(target=file_server.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{file_server.server_address[1]}/"

# ---------------------------------------------------------------- the visits
BIG, SMALL = 14_000_000, 60_000
VISITS = ([(f"C{k}", 3, 8 * 60 + 3 * k, SMALL, False, {}) for k in range(12)]
           + [("A0", 2, 600, SMALL, "photos", {}), ("A1", 2, 605, SMALL, "download", {}), ("A2", 2, 610, SMALL, "shared", {}),
              ("A3", 2, 615, SMALL, False, {"unreadable": True}), ("A4", 2, 620, SMALL, False, {}), ("A5", 2, 625, BIG, False, {})]
           + [(f"B{k}", 1, 720 + 5 * k, BIG if k in (3, 6) else SMALL, {0: "photos", 1: "folder"}.get(k, False),
               {"kiskadee": k in (7, 8)}) for k in range(10)]
           + [("U", 1, 800, SMALL, False, {"unconfirmed": True})])
SIZE = {k: s for k, _, _, s, _, _ in VISITS}
SAVED0 = {k: g for k, _, _, _, g, _ in VISITS}
LISTED = [k for k, *_, o in VISITS if not o.get("unconfirmed")]
SAVED_KEYS0 = {"A0", "A1", "B0", "B1"}
UNSAVED0 = {k for k in LISTED if SAVED0[k] in (False, "shared") and k != "A3"}
OLDEST_FIRST = sorted(LISTED, key=lambda k: next((-d, m) for kk, d, m, *_ in VISITS if kk == k))  # oldest first

SEED = """async ({vis, thumb}) => {
  // a stand-in MP4 of n bytes: ftyp, moov and mdat boxes (the app reads only its top-level boxes before sharing it)
  const birdBox = (t, n) => { const b = new Uint8Array(n); new DataView(b.buffer).setUint32(0, n); for (let i = 0; i < 4; i++) b[4 + i] = t.charCodeAt(i); return b; };
  const ftyp = new Uint8Array([0,0,0,24, 102,116,121,112, 105,115,111,109, 0,0,2,0, 105,115,111,109, 109,112,52,49]);
  const mp4 = n => new Blob([ftyp, birdBox('moov', 1000), birdBox('mdat', n - 1024)], {type: 'video/mp4'});
  const sp = b => b ? {i: 0, sci: 'Pitangus sulphuratus', en: 'Great Kiskadee', es: 'Benteveo común', confidence: 0.9, sure: true}
                    : {i: 0, sci: 'Passer domesticus', en: 'House Sparrow', es: 'Gorrión común', confidence: 0.9, sure: true};
  const db = await new Promise(ok => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => ok(r.result); });
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const p = n => String(n).padStart(2, '0'), stamp = t => { const d = new Date(t);
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`; };
  const out = {}, tx = db.transaction('clips', 'readwrite'), st = tx.objectStore('clips');
  for (const [k, days, min, size, saved, o] of vis) {
    const d = new Date(today); d.setDate(d.getDate() - days); const t = d.getTime() + min * 60000 + 7000;
    const blob = o.unreadable ? new Blob([new Uint8Array(4096).fill(65)], {type: 'video/mp4'}) : mp4(size);
    st.put({id: t, recordedAt: t, durationSeconds: 6, blob, thumb, species: sp(o.kiskadee), otherSpecies: [], extras: [], photos: [], saved, metadataStripped: true,
      distanceMeters: 2.5, maxBirds: 1, countedAt: Date.now(), recheckedAt: Date.now(), ...(o.unconfirmed ? {unconfirmed: true} : {})});
    out[k] = {id: t, stamp: stamp(t), clock: new Date(t).toLocaleTimeString('es-AR', {hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'})}; }
  await new Promise((ok, mal) => { tx.oncomplete = ok; tx.onerror = tx.onabort = () => mal(tx.error); });
  db.close(); return out; }"""
# what is stored now: each record with its «visit-change:» laid over it, as the app reads them back
SAVED_STATES = """async () => { const d = await new Promise(ok => { const r = indexedDB.open('pajaritos'); r.onsuccess = () => ok(r.result); });
  const tx = d.transaction(['clips', 'kv']), all = q => new Promise(ok => { q.onsuccess = () => ok(q.result); });
  const [cs, changes] = await Promise.all([all(tx.objectStore('clips').getAll()), all(tx.objectStore('kv').getAll(IDBKeyRange.bound('visit-change:', 'visit-change:\uffff')))]);
  d.close(); const g = Object.fromEntries(cs.map(c => [String(c.id), c.saved]));
  for (const x of changes) if (x && String(x.id) in g) g[String(x.id)] = x.saved;
  return g; }"""
START = """localStorage.setItem('pajaritos-tour', '1'); localStorage.setItem('pajaritos-install-dismissed', '1');
  window.__sheets = [];
  navigator.canShare = () => true;
  navigator.share = async d => {
    const active = navigator.userActivation ? navigator.userActivation.isActive : null;
    const mode = localStorage.getItem('share-answer') || 'ok';
    window.__sheets.push({mode, active, files: d.files.map(f => [f.name, f.size])});
    await new Promise(ok => setTimeout(ok, 300));
    if (mode === 'cancel') throw new DOMException('Share canceled', 'AbortError'); };
  try { delete Window.prototype.showDirectoryPicker; delete window.showDirectoryPicker; } catch(e){}"""
TEXTS = """() => { const $ = id => document.getElementById(id), txt = id => $(id) && !$(id).hidden ? $(id).textContent.trim() : null;
  return {button: $('save-pending').hidden ? null : $('save-pending').textContent.trim(), note: txt('save-pending-notice'), status: txt('save-status'),
    selection: $('selection-row') && !$('selection-row').hidden ? $('selection-text').textContent.trim() : null, finish: txt('finish-selection'),
    badge: $('pending-count').hidden ? null : $('pending-count').textContent, choose: $('choose-visits') ? $('choose-visits').getAttribute('aria-pressed') : null,
    chips: $('saved-state-chips') && !$('saved-state-chips').hidden ? [...$('saved-state-chips').children].map(b => b.textContent.trim() + (b.getAttribute('aria-pressed') === 'true' ? ' *' : '')) : null}; }"""
# the visit cards on screen (outside the unconfirmed fold), each known by the time its caption starts with
CARDS = """() => [...document.querySelectorAll('#visit-list > .visit-grid > .visit-card')].map(el => ({clock: el.querySelector('.visit-info small').textContent.split(' · ')[0],
  mark: el.querySelector('.saved-badge') ? el.querySelector('.saved-badge').textContent.trim() : '', chosen: el.classList.contains('is-chosen'),
  pressed: el.querySelector('.thumbnail-button').getAttribute('aria-pressed'), actions: !!(el.querySelector('.actions') && el.querySelector('.actions').offsetParent)}))"""


def batches(keys, nmax, bmax):
    """The app's share batches: oldest first, at most nmax videos and bmax bytes, at least one."""
    out, i = [], 0
    while i < len(keys):
        n, b = 0, 0
        while i + n < len(keys) and n < nmax and (n == 0 or b + SIZE[keys[i + n]] <= bmax):
            b += SIZE[keys[i + n]]; n += 1
        out.append(keys[i:i + n]); i += n
    return out


PHONES = {"webkit": ("iPhone 15 Pro", (5, 25e6), "Fotos"), "chrome": ("Pixel 7", (10, 40e6), "la galería")}
STAMP = re.compile(r"_(\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d)\.\w+$")  # the visit's time in a file's name


class Session:
    """One case: a fresh browser profile with the visits stored, «Visitas» open, and what the page and its server saw."""

    def __init__(self, pw, kind):
        self.kind, self.profile = kind, tempfile.mkdtemp(prefix=f"choose_to_save_{kind}_")
        if kind in PHONES:
            opts = dict(pw.devices[PHONES[kind][0]]); opts.pop("default_browser_type", None)
        else:
            opts = {"viewport": {"width": 1280, "height": 800}}
        launcher = pw.webkit if kind == "webkit" else pw.chromium
        self.ctx = launcher.launch_persistent_context(self.profile, headless=True, locale="es-AR", service_workers="block", accept_downloads=True,
                                                      **({} if kind == "webkit" else {"channel": "chrome"}), **opts)
        self.outside, self.errors, self.downloads = [], [], []  # requests to anything but the app's own files; page errors; downloads
        self.ctx.on("request", lambda r: self.outside.append(f"{r.method} {r.url}") if not r.url.startswith(("blob:", "data:")) and (
            r.method != "GET" or not r.url.startswith(URL) or re.match(r"/_", r.url[len(URL) - 1:])) else None)
        self.ctx.add_init_script(START)
        pg = self.pg = self.ctx.pages[0] if self.ctx.pages else self.ctx.new_page()
        pg.set_default_timeout(10000)
        pg.on("pageerror", lambda e: self.errors.append(str(e)[:200]))
        pg.on("download", lambda d: self.downloads.append(d.suggested_filename))
        thumb, bird = "img/examples/rufous-hornero-573966082.webp", os.path.join(a.media or "", "bird.png")
        if a.media and os.path.exists(bird):
            thumb = "data:image/png;base64," + base64.b64encode(open(bird, "rb").read()).decode()
        pg.goto(URL, wait_until="load"); pg.wait_for_timeout(800)
        v = pg.evaluate(SEED, {"vis": [list(x) for x in VISITS], "thumb": thumb})
        self.key = {str(x["id"]): k for k, x in v.items()}
        self.stamp = {x["stamp"]: k for k, x in v.items()}
        self.clock = {k: x["clock"] for k, x in v.items()}
        self.by_clock = {x: k for k, x in self.clock.items()}
        pg.reload(wait_until="load"); pg.wait_for_timeout(1000)
        ok(pg.evaluate("!document.getElementById('multivista-banner')"), f"{kind}: no Multivista mode (no ?diag): the device alone")
        self.tap(pg.locator("#tab-visits"))
        # the app checks every stored video at start: the unreadable one says so on its card when that is done
        pg.wait_for_function("[...document.querySelectorAll('#visit-list .visit-card small')].some(s => /no se pudo leer/.test(s.textContent))", timeout=60000)
        pg.wait_for_timeout(1500)

    def tap(self, loc):
        """A tap with a finger on the phones, a click on the computer."""
        if self.kind in PHONES:
            loc.tap()
        else:
            loc.click()

    def texts(self):
        return self.pg.evaluate(TEXTS)

    def cards(self):
        return [dict(c, k=self.by_clock.get(c["clock"])) for c in self.pg.evaluate(CARDS)]

    def all_cards(self):
        """Collect the complete fixture and restore the current page with the same filters."""
        if self.pg.locator("#visit-pages").is_hidden():
            return self.cards()
        pages = self.pg.locator("#visit-page")
        original = pages.input_value()
        cards = []
        for index in range(pages.locator("option").count()):
            self.open_page(str(index))
            cards.extend(self.cards())
        self.open_page(original)
        return cards

    def open_page(self, value):
        self.pg.locator("#visit-page").select_option(value=value)
        self.pg.wait_for_function("""n => document.querySelector('#visit-range-label').textContent ===
            document.querySelector('#visit-page').options[Number(n)].textContent""", arg=value)

    def saved_states(self):
        return {self.key[i]: v for i, v in self.pg.evaluate(SAVED_STATES).items() if i in self.key}

    def chip(self, name):
        compact = self.pg.locator("#visit-filters").is_visible()
        self.tap(self.pg.locator("#visit-filters" if compact else "#visit-open-saved"))
        self.tap(self.pg.locator("#saved-state-chips button", has_text=name))
        if compact:
            self.tap(self.pg.locator("#filter-apply"))
        self.pg.wait_for_timeout(400)

    def tap_visit(self, k):
        i = [c["k"] for c in self.cards()].index(k)
        self.tap(self.pg.locator("#visit-list > .visit-grid > .visit-card").nth(i).locator(".visit-info")); self.pg.wait_for_timeout(150)

    def wait_until_ready(self, seconds=30):
        """Until the save button says what one tap saves (the batch is checked and, on an iPhone, copied in memory)."""
        try:
            self.pg.wait_for_function("() => { const b = document.getElementById('save-pending'); "
                                      "return !b.hidden && /^(Guardar|Descargar) \\d+ videos?/.test(b.textContent.trim()); }", timeout=seconds * 1000)
        except Exception:
            pass
        return self.texts()

    def save(self):
        """«Guardar …» once; the visits its share sheet got (or its downloads), oldest first, and the sheet's record."""
        n0, b0 = self.pg.evaluate("window.__sheets.length"), len(self.downloads)
        self.tap(self.pg.locator("#save-pending"))
        if self.kind in PHONES:
            self.pg.wait_for_function(f"window.__sheets.length > {n0}", timeout=15000)
        self.pg.wait_for_timeout(2600)  # the sheet's answer, and the app's 2 s guard against a double tap
        sheet = self.pg.evaluate(f"window.__sheets[{n0}] || null")
        names = [f for f, _ in sheet["files"]] if sheet else self.downloads[b0:]
        return [self.stamp.get((STAMP.search(f) or [None, ""])[1], f) for f in names], sheet

    def shot(self, name):
        if a.shots:
            self.pg.screenshot(path=os.path.join(a.shots, f"{self.kind}_{name}.png"))

    def close(self):
        ok(not self.outside, f"{self.kind}: the page asked nothing of any server: only GETs of the app's own files", self.outside[:4])
        ok(not self.errors, f"{self.kind}: no page errors", self.errors[:3])
        self.ctx.close(); shutil.rmtree(self.profile, ignore_errors=True)



def phone(s):
    kind, pg = s.kind, s.pg
    dev, (nmax, bmax), gallery = PHONES[kind]
    unsaved0, all0 = len(UNSAVED0), len(LISTED)

    # ---- what is saved, at a glance
    x = s.texts()
    ok(x["chips"] == [f"Todas · {all0} *", f"Sin guardar · {unsaved0}", f"Guardadas · {len(SAVED_KEYS0)}"],
       f"{kind}: the filter counts every visit: «Todas · {all0}», «Sin guardar · {unsaved0}», «Guardadas · {len(SAVED_KEYS0)}»", x["chips"])
    ok(x["badge"] == ("9+" if unsaved0 > 9 else str(unsaved0)), f"{kind}: the tab's badge counts the same visits as «Sin guardar»", x["badge"])
    first_batch = batches([k for k in OLDEST_FIRST if k in UNSAVED0], nmax, bmax)[0]
    x = s.wait_until_ready()
    ok(x["button"] == f"Guardar {len(first_batch)} videos en {gallery}" and x["note"] == f"Después quedan {unsaved0 - len(first_batch)} sin guardar.",
       f"{kind}: outside «Elegir», «Guardar» is as before and agrees with the filter", f"«{x['button']}» · «{x['note']}»")
    cards = s.all_cards()
    ok(len(cards) == len(LISTED) and {c["k"] for c in cards} == set(LISTED),
       f"{kind}: «Todas» shows every listed visit across pages exactly once", len(cards))
    marks = {c["k"]: c["mark"] for c in cards if c["mark"]}
    ok(marks == {"A0": "✓ Guardado", "B0": "✓ Guardado", "B1": "✓ Guardado", "A1": "Descargado"},
       f"{kind}: a mark on each saved visit, «Descargado» on the downloaded one, none on the others", marks)
    for chip, want in (("Sin guardar", UNSAVED0), ("Guardadas", SAVED_KEYS0)):
        s.chip(chip); got = {c["k"] for c in s.all_cards()}
        ok(got == want, f"{kind}: «{chip}» shows exactly its visits", sorted(got ^ want) or len(got))
    s.chip("Todas"); s.shot("visits")

    # ---- «Elegir»: choose, then «Guardar» sends exactly those in the phone's batches
    s.tap(pg.locator("#choose-visits")); pg.wait_for_timeout(400)
    x, cards = s.texts(), s.all_cards()
    ok(x["choose"] == "true" and x["selection"] == "Tocá las visitas que querés guardar." and x["button"] is None and x["finish"] == "Cancelar",
       f"{kind}: «Elegir» on: «Tocá las visitas que querés guardar.», no save button yet, «Cancelar»", x)
    ok(not any(c["actions"] for c in cards) and all(c["pressed"] == "false" for c in cards),
       f"{kind}: while choosing, a card is one button to choose it (no «Ver», «Guardar», «Borrar»)")
    s.tap_visit("A3")
    ok(not pg.evaluate("document.querySelector('#visit-list .visit-card.is-chosen')"), f"{kind}: a visit whose video can't be read can't be chosen")
    s.tap(pg.locator("#visit-select-results"))
    everything = s.all_cards()
    ok({c["k"] for c in everything if c["chosen"]} == set(LISTED) - {"A3"},
       f"{kind}: selection spans pages, includes saved visits and skips the unreadable one")
    s.tap(pg.locator("#visit-select-results"))
    ok(not any(c["chosen"] for c in s.all_cards()), f"{kind}: unselect across all pages")
    chosen = ["A1", "A4", "A5", "B2", "B3", "B5", "B6", "B9"]
    for k in chosen:
        s.tap_visit(k)
    s.tap_visit("B7"); s.tap_visit("B7")  # chosen and taken back
    cards = s.cards(); got = {c["k"] for c in cards if c["chosen"]}
    ok(got == set(chosen) and all((c["pressed"] == "true") == c["chosen"] for c in cards),
       f"{kind}: the tapped visits are chosen (aria-pressed with them), one tapped twice is not", sorted(got ^ set(chosen)) or len(got))
    n = len(chosen)
    for i, batch in enumerate(batches([k for k in OLDEST_FIRST if k in chosen], nmax, bmax)):
        x = s.wait_until_ready(); q = n - len(batch)
        want = f"{n} elegidas." if not q else f"{n} elegidas: ahora van {len(batch)} y {'queda 1' if q == 1 else f'quedan {q}'}."
        ok(x["selection"] == want and x["button"] == f"Guardar {len(batch)} {'videos' if len(batch) > 1 else 'video'} en {gallery}",
           f"{kind}: batch {i + 1}: the bar says how many go now and how many are left", f"«{x['selection']}» · «{x['button']}»")
        if i == 0:
            pg.evaluate("scrollTo(0, 420)"); pg.wait_for_timeout(300); s.shot("choose"); pg.evaluate("scrollTo(0, 0)")
        sent, sheet = s.save()
        ok(sent == batch and sheet["active"] is not False, f"{kind}: batch {i + 1}: the sheet gets exactly {batch}, straight from the tap",
           f"got {sent}, activation {sheet['active']}")
        n -= len(sent); x = s.texts()
        want = f"Listo: {len(sent)} videos guardados." + ("" if not n else " Queda 1 de las elegidas: tocá el botón otra vez." if n == 1
                                                         else f" Quedan {n} de las elegidas: tocá el botón otra vez.")
        ok(x["status"] == want, f"{kind}: batch {i + 1}: «{want}»", x["status"])
    g = s.saved_states(); changed = {k for k in g if g[k] != SAVED0[k]}
    ok(changed == set(chosen) and all(g[k] == "photos" for k in chosen),
       f"{kind}: exactly the chosen visits are marked saved (the downloaded one chosen is now in {gallery} too)", sorted(changed ^ set(chosen)) or "")
    x = s.texts()
    ok(x["selection"] == "Tocá las visitas que querés guardar." and x["button"] is None and x["finish"] == "Listo",
       f"{kind}: all the chosen ones went: no button left, «Listo», nothing asks for the rest", x)
    unsaved1, saved1 = unsaved0 - len(set(chosen) - {"A1"}), len(SAVED_KEYS0) + len(set(chosen) - {"A1"})
    ok(x["chips"] == [f"Todas · {all0} *", f"Sin guardar · {unsaved1}", f"Guardadas · {saved1}"], f"{kind}: the filter counts follow", x["chips"])
    s.tap(pg.locator("#finish-selection")); pg.wait_for_timeout(400)
    x = s.wait_until_ready()
    first_batch = batches([k for k in OLDEST_FIRST if k in UNSAVED0 - set(chosen)], nmax, bmax)[0]
    ok(x["selection"] is None and x["choose"] == "false" and x["button"] == f"Guardar {len(first_batch)} videos en {gallery}"
       and x["note"] == f"Después quedan {unsaved1 - len(first_batch)} sin guardar.",
       f"{kind}: «Listo» leaves «Elegir»; «Guardar» counts the visits not saved yet, as the filter", f"«{x['button']}» · «{x['note']}»")

    # ---- «Cancelar» sends nothing
    s.tap(pg.locator("#choose-visits")); pg.wait_for_timeout(300); s.tap_visit("B4"); s.tap_visit("B8")
    n0 = pg.evaluate("window.__sheets.length"); s.tap(pg.locator("#finish-selection")); pg.wait_for_timeout(600)
    ok(pg.evaluate("window.__sheets.length") == n0 and s.saved_states() == g and s.texts()["selection"] is None,
       f"{kind}: «Cancelar» leaves «Elegir» and sends nothing")

    # ---- a day's «Elegir las N sin guardar», with «Sin guardar» on; a cancelled sheet marks nothing
    s.tap(pg.locator("#choose-visits")); pg.wait_for_timeout(300); s.chip("Sin guardar")
    day_c = [f"C{k}" for k in range(12)]
    i = pg.evaluate(f"""[...document.querySelectorAll('#visit-list .choose-day')].findIndex(b => b.nextElementSibling
      && [...b.nextElementSibling.querySelectorAll('.visit-info small')].some(s => s.textContent.startsWith('{s.clock['C0']}')))""")
    button = pg.locator("#visit-list .choose-day").nth(i)
    ok(button.inner_text().strip() == "Elegir las 12 sin guardar", f"{kind}: the day's button: «Elegir las 12 sin guardar»", button.inner_text())
    s.tap(button); pg.wait_for_timeout(300); s.tap_visit("C5")
    x = s.texts()
    ok(x["selection"].startswith("11 elegidas") and button.get_attribute("aria-pressed") == "false",
       f"{kind}: one taken back: 11 chosen, the day's button no longer pressed", f"«{x['selection']}»")
    s.tap(button); pg.wait_for_timeout(300)
    ok(button.get_attribute("aria-pressed") == "true" and {c["k"] for c in s.cards() if c["chosen"]} == set(day_c),
       f"{kind}: the day's button again: all 12 chosen")
    s.tap(button); pg.wait_for_timeout(300)
    ok(s.texts()["selection"] == "Tocá las visitas que querés guardar.", f"{kind}: and once more: none chosen")
    s.tap(button); pg.wait_for_timeout(300)
    expected = batches(day_c, nmax, bmax)
    x = s.wait_until_ready()
    want = f"12 elegidas: ahora van {len(expected[0])} y quedan {12 - len(expected[0])}."
    ok(x["selection"] == want, f"{kind}: «{want}»", x["selection"])
    s.shot("choose_day")
    pg.evaluate("localStorage.setItem('share-answer', 'cancel')")
    sent, _ = s.save()
    ok(sent == expected[0] and s.saved_states() == g and s.texts()["selection"] == want,
       f"{kind}: a sheet closed without saving marks nothing, and the chosen stay chosen", sent)
    pg.evaluate("localStorage.setItem('share-answer', 'ok')")
    done = []
    for _ in expected:
        s.wait_until_ready(); done.append(s.save()[0])
    ok(done == expected, f"{kind}: the day goes in the phone's batches: {[len(l) for l in expected]}", [len(h) for h in done])
    g2 = s.saved_states()
    ok({k for k in g2 if g2[k] != g[k]} == set(day_c), f"{kind}: exactly the day's 12 are marked saved")
    x = s.texts(); left = unsaved1 - 12
    ok(x["status"] == f"Listo: {len(expected[-1])} videos guardados.",
       f"{kind}: the last batch says only that it is done: the {left} visits not chosen are not asked for", x["status"])
    got = {c["k"] for c in s.cards()}
    ok(got == UNSAVED0 - set(chosen) - set(day_c) and x["chips"][1] == f"Sin guardar · {left} *",
       f"{kind}: «Sin guardar» now shows the {left} left", sorted(got))
    ok(x["badge"] == str(left), f"{kind}: the badge too", x["badge"])

    # ---- a 320-px phone: everything fits (fit_check's rules), while choosing and not
    s.chip("Todas"); s.tap_visit("B4"); s.tap_visit("A2"); s.tap_visit("B8")
    x = s.texts()
    ok(x["selection"] == "3 elegidas." and x["finish"] == "Cancelar" and not x["status"],
       f"{kind}: choosing again after a save: «Cancelar» (not «Listo», which would drop them), and the last batch's line goes", x)
    pg.set_viewport_size({"width": 320, "height": 568}); pg.wait_for_timeout(600)
    problems = pg.evaluate(FIT_PROBE)
    ok(not problems, f"{kind}: 320x568 while choosing: every button fits on one line", problems[:4])
    s.shot("choose_320")
    s.tap(pg.locator("#finish-selection")); pg.wait_for_timeout(400)
    problems = pg.evaluate(FIT_PROBE)
    ok(not problems, f"{kind}: 320x568 outside «Elegir»: every button fits on one line", problems[:4])

    # ---- English
    s.tap(pg.locator("#tab-settings")); pg.wait_for_timeout(300); s.tap(pg.locator('[data-language="en"]').first); pg.wait_for_timeout(500)
    s.tap(pg.locator("#tab-visits")); pg.wait_for_timeout(500); s.tap(pg.locator("#choose-visits")); pg.wait_for_timeout(400)
    s.tap(pg.locator("#visit-list > .visit-grid > .visit-card").first.locator(".visit-info")); pg.wait_for_timeout(150)  # (its caption's time is in English now)
    x = s.texts()
    en = [pg.inner_text("#choose-visits").strip(), x["selection"], x["finish"], x["chips"], sorted({c["mark"] for c in s.cards() if c["mark"]})]
    want = ["Select", "1 selected.", "Cancel", [f"All · {all0} *", f"Not saved · {left}", f"Saved · {saved1 + 12}"], ["✓ Saved"]]
    ok(en == want, f"{kind}: in English: «Select», «1 selected.», «Cancel», the filter and the marks", en)


def computer(s):
    """A computer that downloads (no folder picker): «Descargar N videos» as before; «Elegir» downloads the chosen ones."""
    kind, pg = s.kind, s.pg
    unsaved0 = len(UNSAVED0)
    x = s.wait_until_ready()
    ok(x["button"] == f"Descargar {unsaved0} videos" and not x["note"], f"{kind}: outside «Elegir», «Descargar {unsaved0} videos», as before", x["button"])
    s.tap(pg.locator("#choose-visits")); pg.wait_for_timeout(300)
    for k in ("B2", "A4"):
        s.tap_visit(k)
    x = s.wait_until_ready()
    ok(x["selection"] == "2 elegidas." and x["button"] == "Descargar 2 videos", f"{kind}: «2 elegidas.», «Descargar 2 videos»", x)
    sent, _ = s.save()
    ok(sorted(sent) == ["A4", "B2"], f"{kind}: exactly the two chosen are downloaded", sent)
    g = s.saved_states(); changed = {k for k in g if g[k] != SAVED0[k]}
    ok(changed == {"A4", "B2"} and g["A4"] == g["B2"] == "download", f"{kind}: and only they are marked downloaded", {k: g[k] for k in changed})
    x = s.texts()
    ok(x["status"] == "Listo: 2 videos guardados." and x["finish"] == "Listo" and x["button"] is None, f"{kind}: «Listo: 2 videos guardados.»", x)
    marks = {c["k"]: c["mark"] for c in s.cards() if c["k"] in ("A4", "B2")}
    ok(marks == {"A4": "Descargado", "B2": "Descargado"}, f"{kind}: their cards say «Descargado»", marks)
    s.tap(pg.locator("#finish-selection")); pg.wait_for_timeout(400)
    x = s.wait_until_ready()
    ok(x["button"] == f"Descargar {unsaved0 - 2} videos" and x["chips"][1] == f"Sin guardar · {unsaved0 - 2}",
       f"{kind}: back outside «Elegir»: «Descargar {unsaved0 - 2} videos», as «Sin guardar»", f"«{x['button']}» · {x['chips']}")
    s.shot("visits")


if a.shots:
    os.makedirs(a.shots, exist_ok=True)
with sync_playwright() as pw:
    for kind in a.cases.split(","):
        print(f"== {kind}: {PHONES[kind][0] if kind in PHONES else 'Chrome, 1280x800'}", flush=True)
        s = None
        try:
            s = Session(pw, kind)
            (phone if kind in PHONES else computer)(s)
        except Exception as e:
            ok(False, f"{kind}: the steps ran to the end", repr(e)[:300])
        finally:
            if s:
                s.close()
posts = [p for p in requests_seen if p[0] != "GET"]
ok(not posts, "the file server got only GETs", posts[:3])
file_server.shutdown()
print("RESULT:", "FAIL " + " | ".join(failures) if failures else "PASS")
sys.exit(1 if failures else 0)
