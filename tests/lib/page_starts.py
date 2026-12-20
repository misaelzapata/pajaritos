"""The eight starts of the app that the equivalence checks open, and how each is prepared.

Five things decide what the app does while it loads: whether the phone holds settings and visits, the language,
whether the page reports to the home server (`?diag`), iPhone or Android, and whether the welcome was closed
before. Eight starts cover every pair of those choices (an orthogonal table), so a setting that is read before
it is restored shows up in at least two of them.

Rules: every start is a fresh browser profile. Storage is filled on a page of the same origin that is not the
       app, before the app is opened, so the app finds it the way it finds a phone's. The stored names used
       here (keys, fields, the database) are formats: they are the same for every version of the app.
"""
import base64
import dataclasses
import datetime
import json
import pathlib

LIB = pathlib.Path(__file__).resolve().parent
VIEWPORT = {"width": 393, "height": 852}
TIME_ZONE = "America/Argentina/Cordoba"
ANDROID = ("Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 "
           "Mobile Safari/537.36")
IPHONE = ("Mozilla/5.0 (iPhone; CPU iPhone OS 17_7_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) "
          "Version/17.8 Mobile/15E148 Safari/604.1")
# Five seconds past the minute: a start that lasts under a minute never shows two different clock times.
STEADY_START = int(datetime.datetime(2026, 11, 20, 18, 0, 5, tzinfo=datetime.timezone.utc).timestamp() * 1000)
HOUR = 3600 * 1000

SMALL_JPEG = base64.b64decode(
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP////////////////////////////////////////////////////////////////////////"
    "//////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=")
SMALL_JPEG_URL = "data:image/jpeg;base64," + base64.b64encode(SMALL_JPEG).decode()
# The first box of an MP4 and an empty media box: the app takes it for a video it can read.
READABLE_VIDEO = (b"\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2" b"\x00\x00\x00\x08mdat")
UNREADABLE_VIDEO = b"not a video"
# A stored name with two accented letters: a stored text must reach the screen letter by letter.
SPARROW_IN_SPANISH = "Gorri\u00f3n com\u00fan"


@dataclasses.dataclass(frozen=True)
class Start:
    seeded: bool
    english: bool
    multivista: bool
    iphone: bool
    welcome_closed: bool

    @property
    def name(self):
        return " · ".join([
            "used phone" if self.seeded else "new phone", "English" if self.english else "Spanish",
            "home server" if self.multivista else "public site", "iPhone" if self.iphone else "Android",
            "welcome closed" if self.welcome_closed else "first opening"])


def _eight_starts():
    starts = []
    for seeded in (False, True):
        for english in (False, True):
            for multivista in (False, True):
                starts.append(Start(seeded, english, multivista, iphone=seeded ^ english ^ multivista,
                                    welcome_closed=seeded ^ english))
    return starts


EIGHT_STARTS = _eight_starts()


def stored_visit(started, **fields):
    """A stored visit with the fields the app writes; `fields` replace the defaults."""
    record = {
        "id": started, "fecha": started, "dur": 12, "thumb": SMALL_JPEG_URL, "fotos": [], "conf": 0.87,
        "especie": {"i": 0, "sci": "Passer domesticus", "en": "House Sparrow", "es": SPARROW_IN_SPANISH, "conf": 0.91,
                    "seguro": True},
        "otras": [], "fotoNombre": None, "distancia": 1.4, "maxAves": 1, "fps": 30,
        "caja": {"x": 0.31, "y": 0.42, "w": 0.12, "h": 0.1, "pos": "h"}, "giro": 0, "giroBien": True, "extras": [],
        "guardado": False, "limpio": True,
        "congelado": {"n": 0, "ms": 0, "maxMs": 0, "llegadaMs": 0, "n150": 0, "fuera150": 0, "huecos": [],
                      "fuente": "mp4", "tareas": 0, "tareaMax": 0, "camara": None, "dur": 12.1, "grab": []},
        "video": {"type": "video/mp4", "bytes": list(READABLE_VIDEO)},
        "photo": {"type": "image/jpeg", "bytes": list(SMALL_JPEG)},
    }
    record.update(fields)
    return record


def chosen_settings(start):
    """The settings a person chose on the used phone, each away from the default of its control, so that a
    setting the app does not restore shows in the page. "Full screen" is on by default on Android and off on an
    iPhone; the finder is one the phone does not hold."""
    return {
        "sens": "35", "post": "7", "max": "300", "ini": "0", "conf": "65", "modeloEsp": "aiy", "buscador": "liviano",
        "tema": "oscuro", "idioma": "en" if start.english else "es",
        "arg": False, "especie": False, "debug": False, "auto": False, "mascotas": False, "completa": start.iphone,
        "lenta": True, "conDatos": True, "soloZona": False, "nitida": True, "revisarFin": True}


def _used_phone(start, version):
    """What a phone that has used the app for a while holds."""
    recent, older = STEADY_START - HOUR, STEADY_START - 72 * HOUR
    area = {"x": 0.1, "y": 0.4, "w": 0.7, "h": 0.5}
    settings = {
        "zonas": {"v": area, "h": area}, "posZona": "h", "camara": "camera-1",
        "ignoradas": {"v": [], "h": [{"x": 0.6, "y": 0.1, "w": 0.2, "h": 0.5}]},
        "noAves": {"v": [{"x": 0.2, "y": 0.2, "w": 0.1, "h": 0.1, "id": "100"}], "h": []},
        **chosen_settings(start)}
    local_storage = {
        "pajaritos": json.dumps(settings, ensure_ascii=False),
        "pajaritos-aparato": "a1b2",
        "pajaritos-visto": version,
        "pajaritos-release-notes": version,
        "pajaritos-sin-instalar": "1",
        "pajaritos-ordenes": json.dumps({"olvidar": 1000, "actualizar": 1000}),
        "pajaritos-vigia": json.dumps({"basico": {"on": False, "limpias": 2}}),
        "pajaritos-vel": json.dumps({"basico": 60}),
        "pajaritos-historial": json.dumps(
            [[older, 20, ["Benteveo"], None, 1], [recent, 12, [SPARROW_IN_SPANISH], 1.4, 1]], ensure_ascii=False),
        "pajaritos-uno-por-hoja": "1",
        "pajaritos-4k-iphone": "1"}
    visits = [
        stored_visit(recent),
        stored_visit(older, dur=20, guardado="fotos", distancia=None,
               especie={"i": 1, "sci": "Pitangus sulphuratus", "en": "Great Kiskadee", "es": "Benteveo", "conf": 0.8,
                        "seguro": True},
               video={"type": "video/mp4", "bytes": list(UNREADABLE_VIDEO)})]
    # What changed in a visit after it was stored is kept apart from its video, under "cambio:" and its id.
    changed = {name: value for name, value in stored_visit(recent).items() if name not in ("video", "photo")}
    key_values = {"multivista-tuvo": {"ids": [str(older)]}, "cambio:" + str(recent): {**changed, "maxAves": 2}}
    return {"localStorage": local_storage, "visits": visits, "keyValues": key_values}


def profile_for(start, version):
    """What the origin's storage holds before the app is opened."""
    profile = _used_phone(start, version) if start.seeded else {"localStorage": {}, "visits": [], "keyValues": {}}
    if start.welcome_closed:
        profile["localStorage"]["pajaritos-tutorial"] = "1"
    return profile


def open_start(browser, side, start, init_scripts=()):
    """Opens `side`'s app in a fresh profile prepared for `start`. Returns (context, page, page_errors).

    `init_scripts` are files that run in the app's page before its own scripts. The page is returned when its
    `load` event has fired; the caller closes the context.
    """
    # A used phone's language is the one chosen in its settings, with the browser saying the other one, so a
    # start decides the language from the browser only when nothing is stored.
    browser_says_english = start.english != start.seeded
    context = browser.new_context(
        viewport=VIEWPORT, timezone_id=TIME_ZONE, locale="en-US" if browser_says_english else "es-AR",
        user_agent=IPHONE if start.iphone else ANDROID)
    page = context.new_page()
    page_errors = []
    page.on("pageerror", lambda error: page_errors.append(str(error).splitlines()[0][:200]))
    page.goto(side.blank_page)
    page.evaluate((LIB / "seeded_profile.js").read_text(encoding="utf-8"), profile_for(start, side.version))
    context.add_init_script(f"window.__steadyStart = {STEADY_START};")
    context.add_init_script(path=str(LIB / "steady_environment.js"))
    for script in init_scripts:
        context.add_init_script(path=str(script))
    page.goto(side.url + ("?diag" if start.multivista else ""), wait_until="load")
    return context, page, page_errors
