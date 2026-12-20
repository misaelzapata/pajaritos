"""A scripted stay of the app at home: it watches, records three visits of a bird, and follows the home server's
instructions, while a stand-in for that server answers and keeps every request.

The camera is the browser's own stand-in for one, fed from a clip of a feeder (ten seconds of empty yard, then
a sparrow for eight, over and over); the finder, the species model and the recorder are the app's own.

The stay, in order:
  1. the phone already holds settings, two marked spots and one older visit whose video cannot be read. Every
     chosen setting is away from its default, so a setting the app does not restore changes what is stored;
  2. the home server answers with a spot marked for people, one marked "not a bird", a time until which the
     guard for people is off, and two orders: forget the marked spots, and use the built-in finder;
  3. the person switches "say which bird it is" on (it was stored off), so the visits get their species only
     when the stored choice was restored; watching starts and goes on until three visits have reached the home
     server with their photos; it stops;
  4. the app looks at the visits' photos again, which it does when idle;
  5. the home server orders an update: the page reloads once, and not again while the order stays.

Rules: nothing here waits for a log line or a text on screen, which a later version may word differently. The
       script waits for requests reaching the stand-in and for records in the database, whose names are formats.
"""
import collections
import dataclasses
import json
import pathlib
import time
import urllib.parse

from memory_guard import stop_if_memory_is_low
from page_starts import ANDROID, HOUR, TIME_ZONE, UNREADABLE_VIDEO, VIEWPORT, stored_visit
from recording_home_server import INSTRUCTIONS_PATH, PHOTO_UPLOAD_PATH, VISIT_UPLOAD_PATH

LIB = pathlib.Path(__file__).resolve().parent
# Every request of the app to the home server starts with this; the stand-in also records the page's own loads.
TO_HOME_SERVER = "/_"
# The ids of the page this script touches.
START_OR_STOP = '#watch-toggle, #go'
HOME_SERVER_NOTICE = '#multivista-banner-text, #modoPruebaTexto'
WATCH_TAB, SETTINGS_TAB = '#tab-watch, #ir-vigilar', '#tab-settings, #ir-ajustes'
SAY_THE_SPECIES = '#setting-name-species, #especie'
# Three visits, so that what a single one may lack (a sure species, a second photo) is seen at least once.
VISITS_WANTED = 3
# When the home server issued each order: an order runs when its time is later than the one the phone kept.
FORGET_ORDERED, FINDER_ORDERED, UPDATE_ORDERED = 1790000000001, 1790000000002, 1790000000003
MARKED_FOR_PEOPLE = {"x": 0.02, "y": 0.02, "w": 0.1, "h": 0.1, "pos": "h", "tipo": "gente", "id": "marked-for-people"}
MARKED_NOT_A_BIRD = {"x": 0.85, "y": 0.02, "w": 0.1, "h": 0.1, "pos": "v", "id": "marked-not-a-bird"}
# The settings a person chooses, each away from the default of its control, and still fit for recording a bird
# quickly: no wait before watching, more sensitive, a shorter tail. The finder is one the phone does not hold, so
# the order to use the built-in finder changes something. "say which bird it is" is stored off and switched on
# during the stay (step 3); "full screen" is on by default on Android, the device of the stay.
CHOSEN_SETTINGS = {
    "sens": "75", "post": "3", "max": "60", "ini": "0", "conf": "45", "modeloEsp": "aiy", "buscador": "liviano",
    "tema": "oscuro", "idioma": "en",
    "arg": False, "especie": False, "debug": False, "auto": False, "mascotas": False, "completa": False,
    "lenta": True, "conDatos": True, "soloZona": False, "nitida": True, "revisarFin": True}
SECONDS_FOR_FIRST_ANSWER = 60
SECONDS_FOR_THE_VISITS = 300
SECONDS_FOR_THE_SECOND_LOOK = 180
SECONDS_FOR_THE_RELOAD = 90
# After a load the app's own timers run for five seconds (stored videos checked, older visits sent, orders asked).
SECONDS_AFTER_A_LOAD = 12

SEED = (LIB / "seeded_profile.js").read_text(encoding="utf-8")
STORED = (LIB / "stored_data_probe.js").read_text(encoding="utf-8")
CHANGES_STORED = """async (ids) => {
  const database = await new Promise((resolve, reject) => { const request = indexedDB.open('pajaritos');
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  const keys = await new Promise(resolve => { const request = database.transaction('kv').objectStore('kv').getAllKeys();
    request.onsuccess = () => resolve(request.result); });
  database.close();
  return ids.every(id => keys.includes('cambio:' + id));
}"""


class VisitFailed(Exception):
    """The scripted stay did not get to its end: there is nothing to compare."""


@dataclasses.dataclass
class Stay:
    """What one scripted stay left behind."""

    requests: list        # every request the stand-in got: method, path, query, body_bytes
    held_before: list     # the ids of the visits the phone held before the stay
    content_types: dict   # {"POST /_video": ["video/mp4"]}
    stored: dict          # localStorage, databases and cache names, as stored_data_probe.js returns them
    notice: str           # what the home server's notice says at the end
    reloads: int          # how many times the page loaded again after the order to update
    page_errors: list


def camera_arguments(clip):
    """Chrome's switches for a camera that shows `clip` (a .y4m file) and is granted without a question."""
    return ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
            f"--use-file-for-fake-video-capture={clip}", "--autoplay-policy=no-user-gesture-required"]


def _phone(version, now):
    """What the phone holds before the stay."""
    area = {"x": 0.0, "y": 0.42, "w": 0.8, "h": 0.5}
    settings = {
        **CHOSEN_SETTINGS, "zonas": {"h": area, "v": area},
        "ignoradas": {"v": [], "h": [{"x": 0.9, "y": 0.9, "w": 0.05, "h": 0.05}]},
        "noAves": {"v": [{"x": 0.9, "y": 0.9, "w": 0.05, "h": 0.05, "id": "marked-before"}], "h": []}}
    older = now - 80 * HOUR
    return {
        "localStorage": {"pajaritos": json.dumps(settings), "pajaritos-tutorial": "1", "pajaritos-aparato": "f0f0",
                         "pajaritos-sin-instalar": "1", "pajaritos-visto": version,
                         "pajaritos-release-notes": version},
        "visits": [stored_visit(older, video={"type": "video/mp4", "bytes": list(UNREADABLE_VIDEO)})],
        "keyValues": {}}


def _instructions(now, update):
    orders = {"olvidar": FORGET_ORDERED, "buscador-basico": FINDER_ORDERED}
    if update:
        orders["actualizar"] = UPDATE_ORDERED
    return {"cajas": [MARKED_FOR_PEOPLE, MARKED_NOT_A_BIRD], "sinGuardia": now + 6 * HOUR, "ordenes": orders}


def _held_by_server(requests, wanted_back):
    """The stand-in's answer about the visits it has: the ones uploaded during the stay."""
    uploads = {request["query"]["id"]: request for request in requests if request["path"] == VISIT_UPLOAD_PATH}
    photos = collections.Counter(request["query"].get("id") for request in requests if request["path"] == PHOTO_UPLOAD_PATH)
    return {"ids": list(uploads), "quiero": [str(wanted_back)],
            "horas": [upload["query"].get("hora", "") for upload in uploads.values()], "horasSinId": [],
            "sinFoto": [visit for visit in uploads if not photos[visit]],
            "nfotos": {visit: photos[visit] for visit in uploads}}


def _wait(page, condition, seconds, what):
    deadline = time.monotonic() + seconds
    while not condition():
        stop_if_memory_is_low()
        if time.monotonic() > deadline:
            raise VisitFailed(f"{what}: not within {seconds} s")
        page.wait_for_timeout(500)


def stay(browser, side):
    """Runs the stay on `side` in a fresh profile and returns its Stay. `browser` has the clip as its camera."""
    server, now = side.server, int(time.time() * 1000)
    server.instructions = _instructions(now, update=False)
    begun = server.mark()
    got = lambda path: server.requests_since(begun, path)
    context = browser.new_context(viewport=VIEWPORT, timezone_id=TIME_ZONE, locale="es-AR", user_agent=ANDROID,
                                  permissions=["camera"])
    content_types = collections.defaultdict(set)

    def note_content_type(request):
        path = urllib.parse.urlparse(request.url).path
        if path.startswith(TO_HOME_SERVER) and request.method == "POST":
            content_types[f"POST {path}"].add(request.headers.get("content-type", "none"))

    try:
        context.on("request", note_content_type)
        page = context.new_page()
        page_errors, loads = [], []
        page.on("pageerror", lambda error: page_errors.append(str(error).splitlines()[0][:200]))
        page.on("load", lambda _: loads.append(time.monotonic()))
        phone = _phone(side.version, now)
        older_visit = phone["visits"][0]["id"]
        page.goto(side.blank_page)
        page.evaluate(SEED, phone)
        page.goto(side.url + "?diag", wait_until="load")
        _wait(page, lambda: got(INSTRUCTIONS_PATH), SECONDS_FOR_FIRST_ANSWER, "the first question about instructions")
        page.wait_for_timeout(1500)

        page.click(SETTINGS_TAB)
        if page.locator("#settings-tab-species").count():
            page.click("#settings-tab-species")
        page.click(SAY_THE_SPECIES)
        page.click(WATCH_TAB)
        page.click(START_OR_STOP)
        uploaded = lambda: {request["query"]["id"] for request in got(VISIT_UPLOAD_PATH)}
        with_photo = lambda: uploaded() & {request["query"].get("id") for request in got(PHOTO_UPLOAD_PATH)}
        _wait(page, lambda: len(with_photo()) >= VISITS_WANTED, SECONDS_FOR_THE_VISITS,
              f"{VISITS_WANTED} visits reaching the home server with a photo")
        page.click(START_OR_STOP)
        visits = sorted(uploaded())
        _wait(page, lambda: page.evaluate(CHANGES_STORED, visits), SECONDS_FOR_THE_SECOND_LOOK,
              "the second look at the visits' photos")

        server.stored_visits_answers = [_held_by_server(server.requests_since(begun), older_visit)]
        loads_before = len(loads)
        server.instructions = _instructions(now, update=True)
        _wait(page, lambda: len(loads) > loads_before, SECONDS_FOR_THE_RELOAD, "the reload the update order asks for")
        page.wait_for_timeout(SECONDS_AFTER_A_LOAD * 1000)

        notice = page.locator(HOME_SERVER_NOTICE)
        requests = [request for request in server.requests_since(begun) if request["path"].startswith(TO_HOME_SERVER)]
        return Stay(requests=requests, held_before=[older_visit],
                    content_types={request: sorted(types) for request, types in sorted(content_types.items())},
                    stored=page.evaluate(STORED), notice=notice.inner_text() if notice.count() else "",
                    reloads=len(loads) - loads_before, page_errors=list(page_errors))
    finally:
        context.close()
