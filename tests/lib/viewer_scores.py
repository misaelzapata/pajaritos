"""A model's probability on Multivista's viewer: where the page shows one, and the older phones' records that carry one.

    install(context)            before the page loads: every text drawn on a canvas is kept
    reader = ScoreReader(page)  the phones' versions, from the page's own /_status answers
    reader.leaks()              what the page shows now with a number and «%»: [(where, what)]
    plant_scores(page)          the engine's answers carry the shapes older phones and viewers wrote
    serve_tree_page(page, url)  the viewer at `url` is this tree's page, over that engine's data

A leak is a shown text (an element's words, aria-label, title, alt or placeholder) or a text drawn on a canvas with a
number and «%», unless it is about a phone's battery or the saved videos' room, or it lies in the debug view (the
«Debug» switch of «Acerca de» shows the phones' raw lines); and a phone's picture from an app before v129, whose marks
carried the finder's score («95 %» beside the bird), shown outside the debug view.
"""
import base64
import json
import re
import ssl
import urllib.parse
import urllib.request

import multivista_source

SCORE = re.compile(r"\d\s?%")
ALLOWED = re.compile(r"bater|battery|usado|used", re.I)
# the first app version whose pictures' marks are words (app/js/multivista/shot-marks.js)
FIRST_VERSION_MARKING_IN_WORDS = 129
# the viewer's requests that change something: answered here, never sent (the check only reads)
WRITES = re.compile(r"/_(?!videos/|shots/|art/|frames/|status\?|where\?)")
# a page that reloaded itself: its first poll and paint
RELOAD_SETTLE_MS = 3000
PIXEL = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=")

CANVAS_TEXTS = """
window.__drawn = [];
for (const name of ['fillText', 'strokeText']) {
  const draw = CanvasRenderingContext2D.prototype[name];
  CanvasRenderingContext2D.prototype[name] = function (text, ...rest) {
    window.__drawn.push([(this.canvas && this.canvas.id) || 'canvas', String(text)]);
    return draw.call(this, text, ...rest);
  };
}
"""

# Every text shown now, with the id nearest to it and whether it lies in the debug view; the phones' pictures shown.
SHOWN = """() => {
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);
  const LABELS = ['aria-label', 'title', 'alt', 'placeholder'];
  const shown = e => e.getClientRects().length > 0 && getComputedStyle(e).visibility === 'visible';
  const where = e => { const named = e.closest('[id]'); return named ? '#' + named.id : e.tagName.toLowerCase(); };
  const texts = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const element = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    if (!element || SKIP.has(element.tagName) || !shown(element)) continue;
    const inDebug = !!element.closest('#debug');
    if (node.nodeType === Node.TEXT_NODE) {
      const words = node.nodeValue.replace(/\\s+/g, ' ').trim();
      if (words) texts.push([where(element), words, inDebug]);
      continue;
    }
    for (const label of LABELS) {
      const words = (node.getAttribute(label) || '').replace(/\\s+/g, ' ').trim();
      if (words) texts.push([where(node) + ' @' + label, words, inDebug]);
    }
  }
  const pictures = [...document.images].filter(i => shown(i) && /(^|\\/)_shots\\//.test(i.getAttribute('src') || ''))
    .map(i => [where(i), i.getAttribute('src'), !!i.closest('#debug')]);
  return {texts, pictures, drawn: (window.__drawn || []).splice(0)};
}"""


def install(context):
    context.add_init_script(CANVAS_TEXTS)


def is_score(words):
    return any(SCORE.search(line) and not ALLOWED.search(line) for line in str(words).splitlines())


def version_number(version):
    found = re.match(r"v(\d+)", str(version or ""))
    return int(found.group(1)) if found else 0


class ScoreReader:
    """Reads what `page` shows; knows each phone picture's phone version from the page's own /_status answers."""

    def __init__(self, page):
        self.page = page
        self.picture_versions = {}
        page.on("response", self._note_status)
        page.route(WRITES, lambda route: route.fulfill(status=200, json={})
                   if route.request.method == "POST" else route.fallback())

    def _note_status(self, response):
        if "/_status?" not in response.url or response.status != 200:
            return
        try:
            for phone in response.json().get("camaras", []):
                self.picture_versions[phone.get("f", "")] = phone.get("version", "")
        except Exception:
            pass

    def shown(self):
        """What the page shows now. A page that reloads itself (its engine restarted with another page) is read
        again once it has loaded."""
        try:
            return self.page.evaluate(SHOWN)
        except Exception as error:
            if "context was destroyed" not in str(error) and "navigat" not in str(error):
                raise
            self.page.wait_for_load_state("load")
            self.page.wait_for_timeout(RELOAD_SETTLE_MS)
            return self.page.evaluate(SHOWN)

    def leaks(self):
        shown = self.shown()
        found = [(where, words) for where, words, in_debug in shown["texts"] if not in_debug and is_score(words)]
        found += [(f"canvas #{canvas}", words) for canvas, words in shown["drawn"] if is_score(words)]
        for where, source, in_debug in shown["pictures"]:
            version = self.picture_versions.get(source.rsplit("/", 1)[-1], "")
            if not in_debug and version_number(version) < FIRST_VERSION_MARKING_IN_WORDS:
                found.append((where, f"the picture of a phone on {version or 'an unnamed version'}, marked with "
                                     f"the finder's score ({source})"))
        return found


# The shapes older phones and viewers wrote beside a species, a level, a detection and a finder
PLANTED_SPECIES = ("Benteveo 91 %", "pájaro 40 %")
PLANTED_PHONES = [
    {"cam": "Patio", "f": "120000_000001.jpg", "t": "bird 95 % · keeps recording", "hace": 3, "version": "v123",
     "bateria": "78", "giro": 0},
    {"cam": "Ventana", "f": "120000_000002.jpg", "hace": 3, "version": "v130", "bateria": "15c", "giro": 0,
     "t": "bird 54 % · below threshold (records from 50 %, or 2 in a row from 35 %)"},
]


def _planted_status(route):
    try:
        response = route.fetch()
    except Exception:
        return  # the page closed while it asked
    state = response.json()
    for index, visit in enumerate(state.get("visitas", [])):
        if index % 3 == 0 and visit.get("nombre"):
            visit["nombre"] = visit["nombre"] + " 62 %"
        elif index % 3 == 1:
            visit["nombre"] = "pájaro 40 %"
        visit["score"] = 0.62
        visit["alternatives"] = [{"name": "Chingolo 21 %", "scientific": "Zonotrichia capensis", "score": 0.21},
                                 {"name": "Gorrión común (8 %)", "scientific": "Passer domesticus", "score": 0.08}]
    summary = state.get("hoy") or {}
    for counts in (summary.get("especies"), summary.get("birdsBySpecies")):
        if isinstance(counts, dict):
            counts.update({name: 1 for name in PLANTED_SPECIES})
    state["camaras"] = list(state.get("camaras", [])) + [dict(phone) for phone in PLANTED_PHONES]
    route.fulfill(response=response, json=state)


def _planted_where(route):
    try:
        response = route.fetch()
        where = response.json()
    except Exception:
        return route.fallback()
    if isinstance(where, dict):
        where.update({"finder": "Rápido 80 %", "score": "0.80"})
    route.fulfill(response=response, json=where)


def plant_scores(page):
    """The answers of the engine behind `page` carry scores where older phones wrote them: species names with their
    score, alternatives with theirs, a phone on v123 whose picture had «95 %», phones' captions, a finder's line."""
    page.route("**/_status?*", _planted_status)
    page.route("**/_where?*", _planted_where)
    page.route(re.compile(r"/_shots/12000\d_00000\d\.jpg"),
               lambda route: route.fulfill(content_type="image/png", body=PIXEL))


def serve_tree_page(page, url):
    """The page at `url` is this tree's viewer (MULTIVISTA_SERVER names another tree's), with the id of the engine's
    own page at the moment it is asked for, so it does not reload itself (an engine restarted with another page makes
    it reload once): a tree's viewer over the data of an engine that runs another release."""
    tls = ssl.create_default_context()
    tls.check_hostname, tls.verify_mode = False, ssl.CERT_NONE
    status = urllib.parse.urljoin(url, "_status?f=todo&vmax=1&det=0")
    assembled = multivista_source.module("viewer").assemble()

    def answer(route):
        page_id = json.load(urllib.request.urlopen(status, context=tls)).get("ver", "")
        route.fulfill(content_type="text/html; charset=utf-8", body=assembled.replace("__VER_ID__", page_id))
    page.route(lambda address: address.split("#")[0] == url, answer)
