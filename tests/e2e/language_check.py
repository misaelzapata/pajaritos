"""English and Spanish: every screen's text in both languages, the layout in both, and switching while recording.

1. Texts: in English, every tab, Ajustes (with Estadísticas over seeded visits), the welcome, the tour, the sheets and
   the credits page; visible text, aria-labels, titles and select options. Flags any Spanish left (accents, ñ, ¿, ¡,
   «», common Spanish words, the seeded Spanish species names). The same walk in Spanish is compared with the app
   before this change (--base, served beside it): it must say exactly the same, plus the language switch.
2. Layout: 320x640, 390x844 and 844x390, light and dark, both languages: cut text, buttons out of the screen or on
   two lines (the checks of fit_check.py). A screenshot of every screen.
3. The switch: default from the browser's language, the flags (aria-pressed, remembered, no reload, theme-color
   untouched), the news popup never in Spanish for an English user, and switching while a visit is being recorded:
   the visit goes on (one video, started before and ended after the switch) and the diag lines stay in Spanish.

usage: language_check.py --url <the app> --base <the app before the change> --media <folder with bird.png and clip.mp4>
                         --photo <the yard with a sparrow> [--out DIR] [--quick]
Writes <out>/report.json and <out>/shots/*.png (--out: a new temporary folder by default).
"""
import argparse
import base64
import json
import pathlib
import re
import tempfile
import time

from playwright.sync_api import sync_playwright

FAKE_CAMERA = """
// WebKit may drop navigator.mediaDevices, and the stand-in with it, while nothing holds it
window.__heldMediaDevices = navigator.mediaDevices;
navigator.mediaDevices.getUserMedia = async () => {
  const c = document.createElement('canvas'), g = c.getContext('2d');
  const resizeCanvas = () => { const height = innerHeight > innerWidth; c.width = height ? 720 : 1280; c.height = height ? 1280 : 720; };
  resizeCanvas(); addEventListener('resize', resizeCanvas);
  (function draw() { g.fillStyle = '#9db8c8'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#7a9a6a'; g.fillRect(0, c.height * 0.7, c.width, c.height * 0.3); requestAnimationFrame(draw); })();
  return c.captureStream(15);
};
"""

# The yard photo with a sparrow that comes and goes (window.__bird), as in preroll_check.py.
SPARROW_CAMERA = """
// WebKit may drop navigator.mediaDevices, and the stand-in with it, while nothing holds it
window.__heldMediaDevices = navigator.mediaDevices;
navigator.mediaDevices.getUserMedia = async () => {
  const im = new Image(); im.src = 'data:image/jpeg;base64,%s'; await im.decode();
  const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const g = c.getContext('2d');
  let k = 0; (function d() { g.drawImage(im, 0, 0, 1280, 720);
    if (!window.__bird) g.drawImage(im, 430, 295, 120, 100, 290, 295, 120, 100);
    g.fillStyle = 'rgba(0,0,0,0.02)'; g.fillRect(k++ %% 9, 0, 3, 3); requestAnimationFrame(d); })();
  return c.captureStream(15);
};
"""

# A day of visits with real Spanish names (as the app saves them), at fixed times so both copies show the same.
SEED = """async ({mp4, thumb}) => {
  const blob = new Blob([Uint8Array.from(atob(mp4), c => c.charCodeAt(0))], {type: 'video/mp4'});
  const db = await new Promise(r => { const q = indexedDB.open('pajaritos', 2); q.onsuccess = () => r(q.result); });
  const sp = (es, en, sci, sure = true) => ({i: 0, sci, en, es, confidence: 0.91, sure});
  const G = sp('Gorrión común', 'House Sparrow', 'Passer domesticus'), B = sp('Benteveo', 'Great Kiskadee', 'Pitangus sulphuratus'),
    C = sp('Chingolo', 'Rufous-collared Sparrow', 'Zonotrichia capensis'), Z = sp('Zorzal colorado', 'Rufous-bellied Thrush', 'Turdus rufiventris'),
    H = sp('Hornero', 'Rufous Hornero', 'Furnarius rufus'), K = sp('Calandria grande', 'Chalk-browed Mockingbird', 'Mimus saturninus', false);
  const today = new Date(); today.setHours(9, 0, 0, 0); const base = today.getTime();
  const tx = db.transaction('clips', 'readwrite');
  for (let k = 0; k < 30; k++) {
    const t = base - k * 1800e3, e = k === 7 ? null : k === 8 ? K : [G, G, G, B, C, Z, H][k % 7];
    tx.objectStore('clips').put({id: t, recordedAt: t, durationSeconds: k === 2 ? 75 : 4 + k % 20, blob, thumb, confidence: 0.9, species: e,
      otherSpecies: k === 3 ? [B] : [], photoName: k === 3 ? 'Gorrión común' : null, saved: [false, 'folder', 'download', 'shared'][k % 4],
      distanceMeters: k % 5 ? 2.7 : 0.6, maxBirds: k === 3 ? 2 : 1, uncertainBird: k === 5, metadataStripped: true,
      photos: k === 3 ? [{thumb, t: t + 2000, species: ['Gorrión común', 'Benteveo'], birds: 2}] : [],
      extras: k === 3 ? [{sci: B.sci, en: B.en, es: B.es, t: t + 3000, thumb}] : []});
  }
  await new Promise((ok, bad) => { tx.oncomplete = ok; tx.onerror = tx.onabort = () => bad(tx.error); });
  db.close();
}"""

# Everything on screen: text, aria-label/title/alt/placeholder, and the options of visible selects.
VISIBLE_TEXTS = """() => {
  const vis = el => { if (!el || el.closest('[hidden]')) return false; const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none') return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const out = new Set(), w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) { const p = n.parentElement; if (!p || /^(SCRIPT|STYLE|OPTION)$/.test(p.tagName)) continue;
    const x = n.nodeValue.replace(/\\s+/g, ' ').trim(); if (x && vis(p)) out.add(x); }
  for (const el of document.querySelectorAll('[aria-label],[title],[placeholder],img[alt]')) { if (!vis(el)) continue;
    for (const a of ['aria-label', 'title', 'placeholder', 'alt']) { const v = el.getAttribute(a); if (v && v.trim()) out.add('@' + a + ': ' + v.trim()); } }
  for (const s of document.querySelectorAll('select')) if (vis(s)) for (const o of s.options) out.add('option: ' + o.text.trim());
  const c = document.querySelector('#identify-results a[href*="wikipedia"]'); if (c && vis(c)) out.add('href: ' + new URL(c.href).host);
  return [...out]; }"""

# fit_check.py's rules (tests/lib/fit_probe.js) less the icon and notice ones, plus the language flags' touch size: cut
# text, off screen, buttons on two lines.
LAYOUT_PROBE = """() => {
  const vw = innerWidth, out = [];
  const visible = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && !el.closest('[hidden]') && !el.closest('[inert]'); };
  const name = el => (el.id ? '#' + el.id : el.tagName.toLowerCase() + (el.classList[0] ? '.' + el.classList[0] : ''))
    + ' «' + (el.textContent || el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 45) + '»';
  const lines = el => { const tops = new Set(), w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode(); t; t = w.nextNode()) { if (!t.textContent.trim()) continue;
      const r = document.createRange(); r.selectNodeContents(t);
      for (const q of r.getClientRects()) if (q.width > 2 && q.height > 4) tops.add(Math.round((q.top + q.bottom) / 2 / 6)); }
    return tops.size; };
  if (document.documentElement.scrollWidth > vw + 1) out.push(['page wider than the screen', document.documentElement.scrollWidth + ' > ' + vw]);
  for (const el of document.querySelectorAll('button, a, select, label, h1, h2, h3, .chips, nav.tabs, #status')) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect(), inChipRow = el.parentElement && el.parentElement.closest('.chips');
    if (el.scrollWidth > el.clientWidth + 2 && !el.matches('.chips')) out.push(['text cut short', name(el), el.scrollWidth + ' > ' + el.clientWidth]);
    if (!inChipRow && (r.right > vw + 1 || r.left < -1)) out.push(['off the screen', name(el), Math.round(r.left) + '..' + Math.round(r.right)]);
    if (el.tagName === 'BUTTON' && !el.closest('nav.tabs') && lines(el) > 1) out.push(['button on two lines', name(el), lines(el)]);
    if (el.tagName === 'BUTTON' && el.matches('.language-flag') && (r.height < 44 || r.width < 44)) out.push(['flag too small to tap', name(el), Math.round(r.width) + 'x' + Math.round(r.height)]);
  }
  return out; }"""

# What marks a text as Spanish: its letters and signs, and common Spanish words (on-screen words, matched as data).
SPANISH_MARKS = re.compile(r"[áéíóúñ¿¡«»]", re.I)
SPANISH_WORDS = re.compile(r"\b(el|la|los|las|del|que|con|para|por|una|uno|más|pájaros?|aves?|pajaritos?|visitas?|ajustes|guardar|borrar|grabar|"
                         r"grabando|observar|observando|cámara|aparato|especies?|hoy|sin|desde|hasta|cada|muy|también|ver|tu|tus|"
                         r"acá|ahí|está|son|hay|y|foto|fotos|buscador|lista|listo|minutos?|segundos?|lunes|martes|miércoles|jueves|"
                         r"viernes|sábado|domingo|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|"
                         r"diciembre|dic)\b", re.I)  # («Nov» is English too)
SEEDED_NAMES = ["Gorrión común", "Benteveo", "Chingolo", "Zorzal colorado", "Calandria grande", "Pájaro", "Sin identificar"]
# Names every language writes the same: the language switch, the app, its home server, the city of «Acerca de», and the
# names of the people who took the photos (in «photo by …» and «Reference photo: … ·» credits).
SAME_IN_BOTH = re.compile(r"Español|Idioma / Language|Pajaritos|Multivista|Córdoba|photo by [^,·]+|Reference photo: [^·]+")
NEW_TEXTS = {"Idioma / Language", "English", "Español", "日本語", "@aria-label: Idioma / Language"}  # the switch: only in the new app


def is_spanish(x):
    y = SAME_IN_BOTH.sub("", x)
    if y.startswith("href: "):
        return "es." in y
    if SPANISH_MARKS.search(y) or SPANISH_WORDS.search(y):
        return True
    return any(re.search(r"(^|[^\w])" + re.escape(s) + r"($|[^\w])", y) for s in SEEDED_NAMES)


def new_context(browser, language, w, h, dark=False, extra_init=""):
    ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=2, is_mobile=w < 900, has_touch=True,
                              locale="en-US" if language == "en" else "es-AR", color_scheme="dark" if dark else "light",
                              permissions=["camera"])
    ctx.add_init_script("delete window.showDirectoryPicker")  # a phone: saves to the gallery in batches
    ctx.add_init_script(extra_init or FAKE_CAMERA)
    return ctx


def walk(browser, url, language, w, h, dark, a, full, shots, copy):
    """Every screen of one copy of the app; returns {screen: texts} and adds layout problems to a['layout']."""
    ctx = new_context(browser, language, w, h, dark)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    screens = {}

    def capture(screen, full_page=False):
        page.wait_for_timeout(250)
        screens[screen] = page.evaluate(VISIBLE_TEXTS)
        for p in page.evaluate(LAYOUT_PROBE):
            a["layout"].append({"copy": copy, "language": language, "size": f"{w}x{h}", "theme": "dark" if dark else "light",
                                "screen": screen, "problem": p[0], "where": p[1:]})
        if shots:
            page.screenshot(path=str(shots / f"{copy}_{language}_{w}x{h}_{'dark' if dark else 'light'}_{re.sub(r'[^a-z0-9]+', '-', screen)}.png"),
                            full_page=full_page)

    page.goto(url, wait_until="load")
    page.wait_for_timeout(800)
    capture("welcome")
    page.click("#welcome-help")
    for k in range(6):
        page.wait_for_timeout(450)
        capture(f"tour {k + 1}")
        page.click("#tour-next")
    page.evaluate(SEED, {"mp4": a["mp4"], "thumb": a["thumb"]})
    page.reload(wait_until="load")
    page.wait_for_timeout(1500)
    capture("watch")
    page.click("#tab-identify")
    capture("photo")
    if full:
        page.set_input_files("#identify-file", a["photo"])
        page.wait_for_function("() => document.querySelector('#identify-results .identify-result, #identify-results button')", timeout=180000)
        if not page.query_selector("#identify-results .identify-result"):  # the finder saw no bird: «Probar igual»
            capture("photo: no bird")
            page.click("#identify-results button")
            page.wait_for_selector("#identify-results .identify-result", timeout=60000)
        page.wait_for_timeout(600)
        capture("photo: result", True)
    page.click("#tab-visits")
    page.wait_for_timeout(500)
    capture("visits", True)
    page.click("#show-photos")
    capture("visits: photos", True)
    page.click("#show-videos")
    page.click(".visit-card .actions button >> nth=0")
    page.wait_for_timeout(500)
    capture("video of a visit")
    page.keyboard.press("Escape")
    page.click(".visit-card .thumbnail-button >> nth=3")  # the visit with two species and two birds
    capture("photo of a visit")
    page.keyboard.press("Escape")
    page.click("#reel-open")
    capture("summary")
    page.keyboard.press("Escape")
    page.click("#tab-settings")
    if page.locator("#settings-tabs").count():
        for group in ("camera", "species", "privacy", "appearance", "connection", "advanced"):
            page.click("#settings-tab-" + group)
            capture("settings " + group, True)
    else:
        page.evaluate("document.querySelector('#settings-view details').open = true")
        capture("settings", True)
    if full:
        if page.locator("#settings-tab-camera").count():
            page.click("#settings-tab-camera")
        page.click("#device-test-start")
        page.wait_for_selector("#device-test-verdict:not([hidden])", timeout=180000)
        page.evaluate("document.getElementById('device-test-card').scrollIntoView()")
        capture("settings: device test")
    page.click("#show-stats")
    page.wait_for_timeout(400)
    capture("statistics", True)
    page.click("#show-settings")
    # From v111 on, «Novedades» is inside «Acerca de»; an earlier base has it on the settings screen.
    if page.locator("#about-open").count():
        page.click("#about-open")
        capture("about")
        for opener, screen in (("#about-privacy-open", "about privacy"), ("#about-credits-open", "about credits")):
            if page.locator(opener).count():
                page.click(opener)
                capture(screen)
                page.keyboard.press("Escape")
    page.click("#whats-new-open")
    capture("what's new")
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    if full:
        page.click("#tab-watch")
        page.click("#watch-toggle")
        page.wait_for_function("() => document.getElementById('watch-toggle').classList.contains('is-on')", timeout=180000)
        page.wait_for_timeout(2500)
        capture("watching")
        page.click("#watch-toggle")
        page.wait_for_timeout(500)
        capture("paused")
    page.goto(url + "licencias.html", wait_until="load")
    capture("credits", True)
    ctx.close()
    if errors:
        a["errors"].append({"copy": copy, "language": language, "size": f"{w}x{h}", "errors": errors[:5]})
    return screens


def norm(x):
    return re.sub(r"\d+", "#", x)


def switch_while_recording(browser, url, photo):
    """Observing with a sparrow in view: switch to English and back while its visit is being recorded."""
    b64 = base64.b64encode(pathlib.Path(photo).read_bytes()).decode()
    pre = "localStorage.setItem('pajaritos-tour','1'); localStorage.setItem('pajaritos-settings', JSON.stringify({startDelaySeconds: '0', postrollSeconds: '2', language: 'es'}));"
    ctx = new_context(browser, "es", 390, 844, extra_init=SPARROW_CAMERA % b64)
    ctx.add_init_script(pre)
    page = ctx.new_page()
    errors, diag = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))

    def home_server(r):
        if "/_diag" in r.request.url and r.request.post_data:
            diag.append((time.time(), r.request.post_data[9:]))
        r.fulfill(status=204, body="")
    page.route("**/_*", home_server)
    page.goto(url + "?diag", wait_until="load")
    page.wait_for_timeout(2500)
    page.click("#tab-settings")
    if page.locator("#settings-tab-species").count():
        page.click("#settings-tab-species")
    page.wait_for_selector('.finder-option[data-id="lightweight"]')
    if page.query_selector('.finder-option[data-id="lightweight"] [data-action=download]'):
        page.click('.finder-option[data-id="lightweight"] [data-action=download]')
    page.wait_for_selector('.finder-option[data-id="lightweight"] [data-action=delete]', timeout=120000)
    page.click("#tab-watch")
    page.wait_for_timeout(500)
    page.click("#watch-toggle")
    page.wait_for_function("() => document.getElementById('watch-toggle').classList.contains('is-on')", timeout=180000)
    page.wait_for_timeout(8000)
    page.evaluate("window.__bird = true")
    t0 = time.time()
    while time.time() - t0 < 30 and not any("video starts" in d for _, d in diag):
        page.wait_for_timeout(300)
    r = {"started": any("video starts" in d for _, d in diag)}
    page.wait_for_timeout(1500)
    page.click("#tab-settings")
    if page.locator("#settings-tab-appearance").count():
        page.click("#settings-tab-appearance")
    color = page.evaluate("document.querySelector('meta[name=theme-color]').content")
    page.evaluate("window.__mark = 1")
    t_en = time.time()
    page.click("#language-card [data-language=en]")
    page.wait_for_timeout(1500)
    r["en"] = page.evaluate("""() => ({badge: document.getElementById('camera-badge').textContent, go: document.getElementById('watch-toggle').textContent,
      lang: document.documentElement.lang, noReload: window.__mark === 1, watching: document.getElementById('camera-view').classList.contains('is-watching'),
      recording: document.getElementById('camera-badge').classList.contains('is-recording'), title: document.querySelector('#panel-settings h2').textContent,
      notice: (document.getElementById('multivista-banner-text') || {}).textContent,
      pressed: [...document.querySelectorAll('#language-card [data-language]')].map(b => b.dataset.language + '=' + b.getAttribute('aria-pressed')),
      saved: JSON.parse(localStorage.getItem('pajaritos-settings')).language, color: document.querySelector('meta[name=theme-color]').content})""")
    r["en"]["theme color unchanged"] = r["en"].pop("color") == color
    page.click("#tab-watch")
    page.wait_for_timeout(2500)
    page.click("#tab-settings")
    t_es = time.time()
    page.click("#language-card [data-language=es]")
    page.wait_for_timeout(1500)
    r["es"] = page.evaluate("""() => ({badge: document.getElementById('camera-badge').textContent, go: document.getElementById('watch-toggle').textContent,
      lang: document.documentElement.lang, noReload: window.__mark === 1, recording: document.getElementById('camera-badge').classList.contains('is-recording')})""")
    page.click("#tab-watch")
    page.evaluate("window.__bird = false")
    t1 = time.time()
    while time.time() - t1 < 30 and not any("video ends" in d for _, d in diag):
        page.wait_for_timeout(300)
    page.wait_for_timeout(3000)
    starts = [t for t, d in diag if "video starts" in d]
    ends = [t for t, d in diag if "video ends" in d]
    r["videos started"] = len(starts)
    r["videos ended"] = len(ends)
    r["one video through both switches"] = len(starts) == 1 and len(ends) == 1 and starts[0] < t_en and ends[0] > t_es
    r["visits stored"] = page.evaluate("""async () => { const d = await new Promise(ok => { const q = indexedDB.open('pajaritos', 2); q.onsuccess = () => ok(q.result); });
      return await new Promise(ok => { const q = d.transaction('clips').objectStore('clips').getAll(); q.onsuccess = () => ok(q.result.length); }); }""")
    # The log lines are English whatever language the screens show.
    r["log lines in English"] = sorted({m for m in ("STARTS watching", "STARTS recording", "keeps recording", "video starts", "video ends")
                                        if any(m in d for _, d in diag)})
    r["log lines in Spanish (there should be none)"] = [d[:120] for _, d in diag
                                                       if re.search(r"EMPIEZA|grabando|vigilar|video (empieza|termina)|mirada", d)]
    r["errors"] = errors[:5]
    r["diag (last lines)"] = [d[:150] for _, d in diag[-12:]]
    ctx.close()
    return r


def language_switch(browser, url):
    """Default language, the flags, remembering it, the news popup, the welcome and the tour's flags."""
    r = {}
    for loc in ("es-AR", "es", "en-US", "ja-JP", "fr-FR", "pt-BR"):
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, locale=loc)
        ctx.add_init_script("localStorage.setItem('pajaritos-tour','1')")
        page = ctx.new_page(); page.goto(url, wait_until="load"); page.wait_for_timeout(600)
        r[f"default {loc}"] = page.evaluate("[document.documentElement.lang, document.getElementById('watch-toggle').textContent, document.documentElement.classList.contains('is-untranslated')]")
        ctx.close()
    # remembered across a reload, both ways, and chosen on the tour's first step (the welcome follows the browser)
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="es-AR")
    page = ctx.new_page(); page.goto(url, wait_until="load"); page.wait_for_timeout(600)
    r["welcome in Spanish"] = page.evaluate("[document.getElementById('welcome-title').textContent, document.getElementById('welcome-start').textContent]")
    page.click("#welcome-help"); page.wait_for_timeout(400)
    page.click("#tour-languages [data-language=en]"); page.wait_for_timeout(300)
    r["tour step 1 in English"] = page.evaluate("[document.getElementById('tour-step').textContent, document.getElementById('tour-text').textContent, !document.getElementById('tour-languages').hidden]")
    page.click("#tour-languages [data-language=ja]")
    assert page.locator("html").get_attribute("lang") == "ja-JP"
    assert page.locator("#tour-languages [aria-pressed=true]").get_attribute("lang") == "ja"
    page.click("#tour-languages [data-language=es]"); page.wait_for_timeout(300)
    r["tour step 1 back in Spanish"] = page.evaluate("[document.getElementById('tour-step').textContent, document.getElementById('tour-text').textContent]")
    page.click("#tour-next"); page.wait_for_timeout(300)
    r["tour step 2 without flags"] = page.evaluate("document.getElementById('tour-languages').hidden")
    page.keyboard.press("Escape")
    page.click("#tab-settings")
    if page.locator("#settings-tab-appearance").count():
        page.click("#settings-tab-appearance")
    page.click("#language-card [data-language=en]")
    page.reload(wait_until="load"); page.wait_for_timeout(600)
    r["still English after a reload"] = page.evaluate("[document.documentElement.lang, document.getElementById('watch-toggle').textContent]")
    ctx.close()
    # an English person after an update: news only in English (never a Spanish popup)
    for language, seen in (("en", "v10"), ("en", "v79"), ("es", "v79")):
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="en-US" if language == "en" else "es-AR")
        ctx.add_init_script(f"localStorage.setItem('pajaritos-tour','1'); localStorage.setItem('pajaritos-seen-version', '{seen}')")
        page = ctx.new_page(); page.goto(url, wait_until="load"); page.wait_for_timeout(1500)
        texts = page.evaluate("document.getElementById('whats-new-dialog').classList.contains('is-on') ? [...document.querySelectorAll('#whats-new-list li li')].map(x => x.textContent) : null")
        r[f"what's new, {language}, after {seen}"] = {"notes": len(texts or []), "in Spanish": [x for x in (texts or []) if language == "en" and is_spanish(x)],
                                                     "first": (texts or [""])[0][:90]}
        ctx.close()
    return r


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", required=True, help="the app under test")
    ap.add_argument("--base", required=True, help="the app before the change, whose Spanish texts are the reference")
    ap.add_argument("--media", required=True, help="a folder with bird.png and clip.mp4, for the seeded visits")
    ap.add_argument("--photo", required=True, help="the yard with a sparrow, the camera while a visit records")
    ap.add_argument("--out", default=None, help="the report and the screenshots (default: a new temporary folder)")
    ap.add_argument("--quick", action="store_true", help="only the texts at 390x844 (no other sizes, no recording)")
    args = ap.parse_args()
    out = pathlib.Path(args.out or tempfile.mkdtemp(prefix="language_check_")); shots = out / "shots"; shots.mkdir(parents=True, exist_ok=True)
    media = pathlib.Path(args.media)
    a = {"layout": [], "errors": [], "photo": str(media / "bird.png"),
         "mp4": base64.b64encode((media / "clip.mp4").read_bytes()).decode(),
         "thumb": "data:image/png;base64," + base64.b64encode((media / "bird.png").read_bytes()).decode()}
    report = {}
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, channel="chrome")
        t0 = time.time()
        # 1. texts: English (new), Spanish (new) and Spanish (before), every screen at 390x844
        en = walk(b, args.url, "en", 390, 844, False, a, True, shots, "new")
        es = walk(b, args.url, "es", 390, 844, False, a, True, shots, "new")
        before = walk(b, args.base, "es", 390, 844, False, a, True, None, "base")
        report["English: Spanish left"] = {k: [x for x in v if is_spanish(x)] for k, v in en.items() if any(is_spanish(x) for x in v)}
        report["English: texts per screen"] = en
        differences = {}
        for k in before:
            old, new = {norm(x) for x in before[k]}, {norm(x) for x in es.get(k, [])}
            gone, added = sorted(old - new), sorted(new - old - {norm(x) for x in NEW_TEXTS})
            if gone or added:
                differences[k] = {"gone": gone, "added": added}
        report["Spanish: differences from the base"] = differences
        report["Spanish: texts per screen"] = es
        print(f"texts done in {time.time() - t0:.0f} s; Spanish left in English: {sum(len(v) for v in report['English: Spanish left'].values())},"
              f" Spanish screens that differ from the base: {len(differences)}", flush=True)
        # 2. layout and screenshots at the three sizes, light and dark, both languages
        if not args.quick:
            for w, h in ((320, 640), (390, 844), (844, 390)):
                for dark in (False, True):
                    for language in ("es", "en"):
                        walk(b, args.url, language, w, h, dark, a, w == 320 and not dark, shots, "new")
                print(f"  {w}x{h} done ({time.time() - t0:.0f} s)", flush=True)
        report["layout problems"] = a["layout"]
        report["page errors"] = a["errors"]
        # 3. the switch
        report["the language switch"] = language_switch(b, args.url)
        if not args.quick:
            report["switching while recording"] = switch_while_recording(b, args.url, args.photo)
        b.close()
    (out / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=1))
    summary = {k: v for k, v in report.items() if "texts per screen" not in k}
    print(json.dumps(summary, ensure_ascii=False, indent=1)[:12000])


if __name__ == "__main__":
    main()
