"""What one app shows, deletes and sends when it opens a carried profile, and how two apps differ in it.

A carried profile is a browser profile written by old versions of the app (tests/fixtures/profiles). Four
copies of it are opened by the app under test:
  opened            the state at start, each stored video as the player gets it, what is sent to the home
                    server, then one change written by the app (a visit saved by download);
  reopened_by_base  the same copy opened again by the base app, which reads that change and then deletes the
                    saved visits;
  delete_saved      a fresh copy, where the saved visits are deleted;
  little_space      a fresh copy opened with little room on the device, where the app makes room.

Rules: nothing is asked of the app's code. The screen is read from the document, the stored state from the
       browser and the requests from the stand-in home server, so one observation fits the one-file app and
       the rebuilt one.
       A copy is opened at the clock time its manifest names, with an empty yard in front of the camera: no
       visit is recorded while the app is observed.
       An observation states facts and judges nothing; `compare` is the only place where two are held
       against each other.
       One thing an app stores and shows is a measurement of the computer it runs on, the time the finder
       takes for a look, written again every twenty seconds of watching. Which finders have one is observed;
       the time itself is replaced by a mark, in the stored state and in the list of finders on the screen.
       An app that has its finder loaded and is idle looks at its visits of the last three days again, one after
       another, and from v106 on that look may fold or unfold a visit. Whenever the app has watched and is idle
       again (it took the watch up again by itself, or it made room), the observation waits until every such
       visit has had its second look; the two times each look writes on the visit are replaced by a mark,
       whether they were written or not being observed.
       An app that does not get through a scenario stops the observation (ObservationFailed): half an
       observation is never compared.
"""
import hashlib
import json
import pathlib
import re
import shutil
import time

from browser_errors import Error as PlaywrightError
from browser_errors import TimeoutError as PlaywrightTimeoutError
from profile_browser import LITTLE_SPACE, PLENTY_OF_SPACE, open_profile
from recording_home_server import (INSTRUCTIONS_PATH, PHOTO_UPLOAD_PATH, SERVER_COPY_PATH, STORED_VISITS_PATH,
                                   VISIT_DETAILS_PATH, VISIT_UPLOAD_PATH, RecordingHomeServer)
from served_sides import app_version
from stored_visits import (ABSENT, FINDER_SPEED_KEY, SECOND_LOOK_BEGAN_FIELD, SECOND_LOOK_DONE_FIELD,
                           VISIT_TIME_FIELD, VISITS_STORE, WAITING_TO_BE_SAVED, newest_first, save_states, visit_fields)
from structure_diff import differences

PAGE_PATH = "/"
UPLOAD_PATHS = (VISIT_UPLOAD_PATH, PHOTO_UPLOAD_PATH, VISIT_DETAILS_PATH, SERVER_COPY_PATH)
# A page asks for its instructions four seconds after it starts, and a command that reloads it does so within
# two more: what a page shows before this many seconds may still be replaced by a reload.
SETTLED_AFTER_LOAD_SECONDS = 9
QUIET_SECONDS = 4
WATCH_START_SECONDS = 120
STORAGE_FLUSH_SECONDS = 6
TABS = {"watch": "vigilar", "visits": "visitas", "identify": "foto", "settings": "ajustes"}
MEASURED = "<measured>"
SECOND_LOOK_TIME = "<time of the second look>"
# The visits an idle app looks at again are the ones of the last three days; it takes one every 20 s, the next one
# 5 s after the last.
SECOND_LOOK_DAYS = 3
SECOND_LOOKS_SECONDS = 300
DAY_MS = 86400 * 1000

# The ids and classes of the one-file app. They are the only names of the page this module knows.
LEGACY_SELECTORS = {
    "tab": "#ir-{name}",
    "watch_toggle": "#go",
    "news": "#novedades .hoja",
    "news_close": "#novOk",
    "visit_card": "#lista .clip",
    "folded_visits": "#lista details.unconfirmed",
    "visit_open": ".acc button",
    "player": "#ver",
    "player_note": "#verNota",
    "player_caption": "#verPie",
    "visit_save": "#bajar",
    "dialog_close": "#cerrar",
    "delete_saved": "#liberar",
    "storage_notice": "#usoApp",
    "finder_list": "#buscadores",
}

# Every element a person can see, in document order, with its own text, the attributes that carry text or
# state, the value of a control, the bytes behind a picture and the style the script gave it. A time written
# inside the list of finders is the finder's speed on this computer: the mark stands in its place.
SCREEN_SCRIPT = """async ([finderListSelector, measuredMark]) => {
  const NAMED = ['aria-label', 'aria-pressed', 'aria-selected', 'aria-checked', 'title', 'placeholder', 'alt'];
  const A_TIME = /\\d+(?:[.,]\\d+)?\\s?(?:ms|s)(?![\\p{L}\\d])/gu;
  const hex = buffer => [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  const sha256 = async bytes => hex(await crypto.subtle.digest('SHA-256', bytes));
  const isShown = element => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
  async function picture(source) {
    if (!source) return '';
    if (source.startsWith('data:')) return 'inline ' + await sha256(new TextEncoder().encode(source));
    if (!source.startsWith('blob:')) return new URL(source, location.href).pathname;
    try {
      return 'stored ' + await sha256(await (await fetch(source)).arrayBuffer());
    } catch (error) {
      return 'stored, unreadable';
    }
  }
  function control(element, item) {
    if (element instanceof HTMLInputElement) {
      item.type = element.type;
      if (['checkbox', 'radio'].includes(element.type)) item.checked = element.checked;
      else item.value = element.value;
    }
    if (element instanceof HTMLSelectElement) {
      item.value = element.value;
      item.options = [...element.options].map(option => option.textContent.trim());
    }
    if (element instanceof HTMLTextAreaElement) item.value = element.value;
    if ('disabled' in element && element.disabled) item.disabled = true;
  }
  const skipped = element => /^(SCRIPT|STYLE|TEMPLATE)$/.test(element.tagName) || !(element instanceof HTMLElement);
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT,
    {acceptNode: element => skipped(element) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT});
  const items = [];
  for (let element = walker.nextNode(); element; element = walker.nextNode()) {
    if (!isShown(element)) continue;
    const item = {};
    const text = [...element.childNodes].filter(node => node.nodeType === Node.TEXT_NODE)
      .map(node => node.nodeValue).join(' ').replace(/\\s+/g, ' ').trim();
    if (text) item.text = element.closest(finderListSelector) ? text.replace(A_TIME, measuredMark) : text;
    for (const name of NAMED) if (element.hasAttribute(name)) item[name] = element.getAttribute(name);
    control(element, item);
    if (element instanceof HTMLImageElement) item.picture = await picture(element.currentSrc || element.src);
    if (element.hasAttribute('style')) item.style = element.getAttribute('style').replace(/\\s+/g, ' ').trim();
    if (!Object.keys(item).length) continue;
    items.push({tag: element.tagName.toLowerCase(), ...(element.id ? {id: element.id} : {}), ...item});
  }
  return items;
}"""

PLAYER_SCRIPT = """([playerSelector, noteSelector, captionSelector, saveSelector]) => {
  const player = document.querySelector(playerSelector);
  const note = document.querySelector(noteSelector);
  const seconds = Number.isFinite(player.duration) ? player.duration.toFixed(1) : String(player.duration);
  return {
    has_video: !!player.getAttribute('src'),
    plays: player.readyState >= 2,
    error: player.error ? player.error.code : 0,
    width: player.videoWidth,
    height: player.videoHeight,
    seconds,
    note: note && !note.hidden ? note.textContent.trim() : '',
    caption: document.querySelector(captionSelector).textContent.trim(),
    can_be_saved: !document.querySelector(saveSelector).disabled,
  };
}"""

PLAYER_BYTES_SCRIPT = """async playerSelector => {
  const hex = buffer => [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  const bytes = await (await fetch(document.querySelector(playerSelector).src)).arrayBuffer();
  return {bytes: bytes.byteLength, sha256: hex(await crypto.subtle.digest('SHA-256', bytes))};
}"""


class ObservationFailed(RuntimeError):
    """An app did not get through a scenario on a profile: there is nothing to compare."""


class CarriedProfile:
    """One kept copy of the profile: its folder and its manifest."""

    def __init__(self, folder):
        self.folder = pathlib.Path(folder)
        self.manifest = json.loads((self.folder / "manifest.json").read_text(encoding="utf-8"))
        self.name = self.manifest["name"]
        self.visit_ids = sorted(self.manifest["visits"], key=int)
        self.empty_camera = self.folder.parent / self.manifest["empty_camera"]

    def copy_to(self, target):
        shutil.rmtree(target, ignore_errors=True)
        shutil.copytree(self.folder / "profile", target, symlinks=True)
        return target

    def visit_to_change(self):
        """The oldest visit that still waits to be saved: the one a person would save next."""
        states = self.manifest["visits"]
        return next(visit for visit in self.visit_ids if states[visit]["save_state"] in WAITING_TO_BE_SAVED)

    def card_order(self):
        """The visits in the order of their cards: the listed ones newest first, then the ones folded at the end
        of the list as unconfirmed (from v106 on), newest first."""
        folded = [visit for visit in self.visit_ids if self.manifest["visits"][visit].get("unconfirmed")]
        return newest_first(set(self.visit_ids) - set(folded)) + newest_first(folded)


def carried_profiles(folder, only=None):
    """The kept copies of a build, the one that saw the fewest versions first."""
    found = [CarriedProfile(manifest.parent) for manifest in pathlib.Path(folder).glob("*/manifest.json")]
    found.sort(key=lambda profile: len(profile.manifest["versions"]))
    return [profile for profile in found if not only or profile.name in only]


class AppPage:
    """The app under test in one browser, used the way a person and the home server use it."""

    def __init__(self, session, server, selectors=None):
        self.session = session
        self.page = session.page
        self.server = server
        self.selectors = selectors or LEGACY_SELECTORS
        self.idle_toggle_text = ""

    def open(self):
        # The toggle is read before the page can have resumed the watch by itself: what it says then is what
        # it says while the app does not watch, in whatever words.
        self.page.goto(self.server.url + "?diag", wait_until="domcontentloaded")
        self.idle_toggle_text = self.page.inner_text(self.selectors["watch_toggle"])
        self.settle()

    def reload(self):
        self.page.reload(wait_until="load")
        self.settle()

    def settle(self):
        """Waits until the page has its instructions, has asked which visits the server has and has sent what
        it sends, and until a reload that a command could cause has had its time."""
        def is_settled():
            loads = self.server.requests_since(path=PAGE_PATH)
            later = [request for request in self.server.requests_since() if loads and request["at"] >= loads[-1]["at"]]
            paths = {request["path"] for request in later}
            if not {INSTRUCTIONS_PATH, STORED_VISITS_PATH} <= paths:
                return False
            sent = [request["at"] for request in later if request["path"] in UPLOAD_PATHS + (STORED_VISITS_PATH,)]
            now = time.monotonic()
            return now - loads[-1]["at"] > SETTLED_AFTER_LOAD_SECONDS and now - max(sent) > QUIET_SECONDS
        self.session.wait_until(is_settled, 180, "the page settled")
        self.page.wait_for_load_state("load")

    def page_loads(self):
        return len(self.server.requests_since(path=PAGE_PATH))

    def camera_openings(self):
        return self.page.evaluate("window.__cameraOpenings")

    def is_watching(self):
        return self.page.inner_text(self.selectors["watch_toggle"]) != self.idle_toggle_text

    def resumed_watching(self):
        """Whether the page started the watch by itself. It opens the camera first and then loads the finder,
        which takes its time on a busy computer: the watch has started when the toggle says so."""
        if not self.camera_openings():
            return False
        deadline = time.monotonic() + WATCH_START_SECONDS
        while not self.is_watching() and time.monotonic() < deadline:
            self.session.wait(0.5)
        return self.is_watching()

    def wait_for_second_looks(self):
        """Waits until every visit of the last three days has had its second look, as an idle app with its finder
        gives it: from v106 on that look may fold or unfold a visit, and what the app shows is read after it."""
        def due():
            now = self.page.evaluate("Date.now()")
            fields = visit_fields(self.page, [VISIT_TIME_FIELD, SECOND_LOOK_DONE_FIELD])
            return [visit for visit, field in fields.items()
                    if isinstance(field[VISIT_TIME_FIELD], (int, float))
                    and field[VISIT_TIME_FIELD] > now - SECOND_LOOK_DAYS * DAY_MS
                    and field[SECOND_LOOK_DONE_FIELD] in (ABSENT, None)]
        self.session.wait_until(lambda: not due(), SECOND_LOOKS_SECONDS, "every recent visit had its second look")
        self.session.wait(1)

    def toggle_watch(self):
        self.open_tab("watch")
        was_watching = self.is_watching()
        self.page.click(self.selectors["watch_toggle"])
        self.session.wait_until(lambda: self.is_watching() != was_watching, WATCH_START_SECONDS, "the watch toggled")
        self.session.wait(1)

    def close_news(self):
        """The text of the news dialog a page shows after an update, closed as a person closes it."""
        news = self.page.locator(self.selectors["news"])
        if not news.is_visible():
            return []
        lines = [line.strip() for line in news.inner_text().splitlines() if line.strip()]
        self.page.click(self.selectors["news_close"])
        self.session.wait(0.5)
        return lines

    def open_tab(self, tab):
        self.page.click(self.selectors["tab"].format(name=TABS[tab]))
        self.session.wait(0.8)

    def screens(self, tabs=TABS):
        shown = {}
        for tab in tabs:
            self.open_tab(tab)
            shown[tab] = self.page.evaluate(SCREEN_SCRIPT, [self.selectors["finder_list"], MEASURED])
        return shown

    def open_folded_visits(self):
        """Opens the group of visits folded as unconfirmed, when the list has one, so that their cards exist."""
        folded = self.page.locator(self.selectors["folded_visits"])
        if folded.count() and not folded.first.evaluate("element => element.open"):
            folded.first.locator("summary").click()
            self.session.wait(0.4)

    def _open_visit(self, visit_id, card_order):
        self.open_folded_visits()
        cards = self.page.locator(self.selectors["visit_card"])
        cards.nth(card_order.index(visit_id)).locator(self.selectors["visit_open"]).first.click()

    def _player(self):
        names = ("player", "player_note", "player_caption", "visit_save")
        return self.page.evaluate(PLAYER_SCRIPT, [self.selectors[name] for name in names])

    def videos(self, card_order):
        """Each visit opened in turn: what its player got, and the SHA-256 of those bytes. `card_order` is the
        visits in the order of their cards."""
        self.open_tab("visits")
        self.open_folded_visits()
        cards = self.page.locator(self.selectors["visit_card"]).count()
        if cards != len(card_order):
            return {"cards": cards, "visits": len(card_order)}
        seen = {}
        for visit in sorted(card_order, key=int):
            self._open_visit(visit, card_order)
            deadline = time.monotonic() + 20
            facts = self._player()
            while not (facts["plays"] or facts["error"] or facts["note"]) and time.monotonic() < deadline:
                self.session.wait(0.3)
                facts = self._player()
            if facts["has_video"]:
                facts.update(self.page.evaluate(PLAYER_BYTES_SCRIPT, self.selectors["player"]))
            seen[visit] = facts
            self.page.click(self.selectors["dialog_close"])
            self.session.wait(0.4)
        return seen

    def sent(self, mark):
        """What went to the home server since `mark`: the uploads in order, the questions as a set."""
        requests = self.server.requests_since(mark)
        uploads = [{key: request[key] for key in ("method", "path", "query", "body_bytes", "body_sha256")}
                   for request in requests if request["path"] in UPLOAD_PATHS]
        questions = {json.dumps([request["path"], request["query"]], ensure_ascii=False, sort_keys=True)
                     for request in requests if request["path"] in (INSTRUCTIONS_PATH, STORED_VISITS_PATH)}
        return {"uploads": uploads, "questions": sorted(questions)}

    def save_by_download(self, visit_id, card_order):
        """One visit saved from its dialog. The browser has no share sheet, so the app downloads the video."""
        self.open_tab("visits")
        self._open_visit(visit_id, card_order)
        save = self.page.locator(self.selectors["visit_save"])
        self.session.wait_until(save.is_enabled, 30, "the visit's video is ready to be saved")
        state_before = save_states(self.page).get(visit_id)
        facts = {"visit": visit_id, "file_name": None}
        try:
            with self.page.expect_download(timeout=30000) as download:
                save.click()
            content = pathlib.Path(download.value.path()).read_bytes()
            facts.update({"file_name": download.value.suggested_filename, "bytes": len(content),
                          "sha256": hashlib.sha256(content).hexdigest()})
        except PlaywrightTimeoutError:
            pass
        deadline = time.monotonic() + 10
        while save_states(self.page).get(visit_id) == state_before and time.monotonic() < deadline:
            self.session.wait(0.3)
        self.page.click(self.selectors["dialog_close"])
        facts["save_state"] = save_states(self.page).get(visit_id)
        return facts

    def delete_saved(self, visit_ids):
        """The two taps on the button that deletes the visits already saved, and which visits went."""
        self.open_tab("settings")
        button, notice = self.selectors["delete_saved"], self.selectors["storage_notice"]

        def texts():
            return {"button": self.page.inner_text(button), "notice": self.page.inner_text(notice)}
        steps = {"offered": texts()}
        self.page.click(button)
        self.session.wait(0.6)
        steps["asked"] = texts()
        self.page.click(button)
        self.session.wait(2)
        steps["done"] = texts()
        left = save_states(self.page)
        return {**steps, "deleted": [visit for visit in visit_ids if visit not in left], "left": sorted(left, key=int)}

    def visits_left_when_steady(self, steady_seconds=5, timeout_seconds=60):
        seen, steady_since, deadline = None, time.monotonic(), time.monotonic() + timeout_seconds
        while time.monotonic() - steady_since < steady_seconds and time.monotonic() < deadline:
            now = sorted(save_states(self.page), key=int)
            if now != seen:
                seen, steady_since = now, time.monotonic()
            self.session.wait(0.5)
        return seen


class Observer:
    """Opens the copies of one profile with one app and writes down what happens."""

    def __init__(self, playwright, app_dir, base_app_dir, profile, work_dir, overlay_dir=None):
        self.playwright = playwright
        self.app_dir = pathlib.Path(app_dir)
        self.base_app_dir = pathlib.Path(base_app_dir)
        self.profile = profile
        self.work = pathlib.Path(work_dir)
        self.overlay_dir = overlay_dir
        self.answers = profile.manifest["home_server"]

    def observe(self):
        copy = self.work / "copy"
        observation = {}
        try:
            for scenario, steps in (("opened", self._opened), ("reopened_by_base", self._reopened_by_base),
                                    ("delete_saved", self._delete_saved), ("little_space", self._make_room)):
                # The base reopens the copy the app has just changed; every other scenario starts from a
                # fresh one.
                if scenario != "reopened_by_base":
                    self.profile.copy_to(copy)
                try:
                    observation[scenario] = steps(copy)
                except (TimeoutError, PlaywrightError) as error:
                    reason = str(error).splitlines()[0]
                    raise ObservationFailed(f"{self.app_dir} on {self.profile.name}, {scenario}: {reason}") from error
        finally:
            shutil.rmtree(self.work, ignore_errors=True)
        return without_version(observation, app_version(self.app_dir))

    def _in_app(self, app_dir, copy, steps, stored_visits_answer=None, space=PLENTY_OF_SPACE):
        server = RecordingHomeServer(app_dir, self.profile.manifest["port"], self.overlay_dir)
        server.instructions = self.answers["instructions"]
        server.stored_visits_answers = [stored_visits_answer or self.answers["stored_visits"]["some_missing"]]
        with server:
            session = open_profile(self.playwright, copy, clock_ms=self.profile.manifest["open_at_ms"], space=space,
                                   camera_file=self.profile.empty_camera, downloads_dir=self.work / "downloads")
            try:
                app = AppPage(session, server)
                app.open()
                facts = steps(app)
                facts["page_errors"] = list(session.page_errors)
                session.wait(STORAGE_FLUSH_SECONDS)
                facts.update(_store_writes(session))
                return facts
            finally:
                session.close()

    def _start_facts(self, app, keeps_watching=False):
        facts = {"page_loads": app.page_loads(), "camera_openings": app.camera_openings(), "news": app.close_news(),
                 "resumed_watching": app.resumed_watching()}
        if facts["resumed_watching"] and not keeps_watching:
            app.toggle_watch()
            # the finder is loaded now, and the app is idle
            app.wait_for_second_looks()
        return facts

    def _opened(self, copy):
        def steps(app):
            facts = self._start_facts(app)
            facts["screens"] = app.screens()
            facts["videos"] = app.videos(self.profile.card_order())
            facts["stored"] = without_measurements(app.session.stored_state())
            facts["sent"] = app.sent(0)
            mark = app.server.mark()
            app.server.stored_visits_answers = [self.answers["stored_visits"]["all_wanted"]]
            app.reload()
            facts["sent_when_all_are_wanted"] = app.sent(mark)
            facts["change"] = app.save_by_download(self.profile.visit_to_change(), self.profile.card_order())
            return facts
        return self._in_app(self.app_dir, copy, steps)

    def _reopened_by_base(self, copy):
        def steps(app):
            facts = self._start_facts(app)
            facts["screens"] = app.screens(["visits", "settings"])
            facts["stored"] = without_measurements(app.session.stored_state())
            facts["delete_saved"] = app.delete_saved(self.profile.visit_ids)
            return facts
        everything_listed = {"ids": list(self.profile.visit_ids), "quiero": [], "horas": [], "horasSinId": [],
                             "sinFoto": [], "nfotos": {}}
        return self._in_app(self.base_app_dir, copy, steps, stored_visits_answer=everything_listed)

    def _delete_saved(self, copy):
        def steps(app):
            facts = self._start_facts(app)
            facts.update(app.delete_saved(self.profile.visit_ids))
            return facts
        return self._in_app(self.app_dir, copy, steps)

    def _make_room(self, copy):
        """The app looks at the room left while it watches; it deletes the oldest visits kept in a folder."""
        def steps(app):
            facts = self._start_facts(app, keeps_watching=True)
            if not facts["resumed_watching"]:
                app.toggle_watch()
            left = app.visits_left_when_steady()
            app.toggle_watch()
            # idle now with its finder loaded: what its second looks write belongs to the scenario's writes
            app.wait_for_second_looks()
            facts.update({"deleted": [visit for visit in self.profile.visit_ids if visit not in left], "left": left})
            return facts
        return self._in_app(self.app_dir, copy, steps, space=LITTLE_SPACE)


def _store_writes(session):
    """Which records the page wrote or deleted, each named once (how often a list or a note is written again
    depends on timing), and the visits whose own record, the one with the video, was written: none is meant
    to be, since writing a stored visit again makes Safari delete its video."""
    writes = session.store_writes
    return {"stores_written": sorted({f"{write['store']} {write['method']} {write['key']}" for write in writes}),
            "visit_records_written": sorted(write["key"] for write in writes
                                            if write["store"] == VISITS_STORE and write["method"] in ("put", "add"))}


def without_measurements(stored):
    """The same stored state with each finder's measured speed replaced by the mark: the finders that have
    one stay, and so does a value that is not a number. The times of a visit's second look are replaced by a mark
    of their own, in every record of the database."""
    for records in ((stored.get("database") or {}).get("stores") or {}).values():
        for value in records.values():
            for field in (SECOND_LOOK_BEGAN_FIELD, SECOND_LOOK_DONE_FIELD):
                if isinstance(value, dict) and type(value.get(field)) in (int, float):
                    value[field] = SECOND_LOOK_TIME
    local = stored["local_storage"]
    try:
        speeds = json.loads(local.get(FINDER_SPEED_KEY, ""))
    except ValueError:
        return stored
    if isinstance(speeds, dict):
        marked = {finder: MEASURED if type(speed) in (int, float) else speed for finder, speed in speeds.items()}
        local[FINDER_SPEED_KEY] = json.dumps(marked, ensure_ascii=False, sort_keys=True)
    return stored


def without_version(value, version):
    """The same observation with the app's own version name taken out, so that two versions can be compared.
    An app that names no version is left as it is."""
    if not version:
        return value
    if isinstance(value, dict):
        return {key: without_version(item, version) for key, item in value.items()}
    if isinstance(value, list):
        return [without_version(item, version) for item in value]
    if isinstance(value, str):
        return re.sub(rf"\b{re.escape(version)}\b", "<version>", value)
    return value


def compare(base_observation, candidate_observation, allowed=()):
    """The differences between two observations of one profile, as (path, base, candidate), in two lists:
    those that count and those that match a pattern of `allowed`."""
    found = differences(base_observation, candidate_observation)

    def is_allowed(difference):
        return any(re.search(pattern, difference[0]) for pattern in allowed)
    return [item for item in found if not is_allowed(item)], [item for item in found if is_allowed(item)]


def app_fingerprint(app_dir):
    """A SHA-256 over every file of an app folder: two folders with the same one are the same app."""
    digest = hashlib.sha256()
    for path in sorted(pathlib.Path(app_dir).rglob("*")):
        if path.is_file():
            digest.update(str(path.relative_to(app_dir)).encode())
            digest.update(path.read_bytes())
    return digest.hexdigest()


def observation_of(playwright, app_dir, base_app_dir, profile, work_dir, kept_file=None, overlay_dir=None):
    """Observes `app_dir` on `profile`. With `kept_file`, an observation of the same app and profile that was
    kept there is read instead, and a new one is kept. `overlay_dir` holds the files the apps lack in the
    repository (models), served for whichever app is open."""
    built_at_ms = profile.manifest["built_at_ms"]
    identity = {"app": app_fingerprint(app_dir), "profile": profile.name, "built_at_ms": built_at_ms}
    kept_file = pathlib.Path(kept_file) if kept_file else None
    if kept_file and kept_file.is_file():
        kept = json.loads(kept_file.read_text(encoding="utf-8"))
        if kept["identity"] == identity:
            return kept["observation"]
    observation = Observer(playwright, app_dir, base_app_dir, profile, work_dir, overlay_dir).observe()
    if kept_file:
        kept_file.parent.mkdir(parents=True, exist_ok=True)
        kept = {"identity": identity, "observation": observation}
        kept_file.write_text(json.dumps(kept, ensure_ascii=False, indent=1), encoding="utf-8")
    return observation
