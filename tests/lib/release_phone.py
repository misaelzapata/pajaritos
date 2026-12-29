"""A phone of the update checks: one browser profile with one page of the app, opened at a host.

It keeps the SHA-256 of the page of every load as the browser was given it, and reads what the page holds at a
moment (held_files_probe.js): the files it is given when it asks, and what every cache keeps. All of it is marked with
its release (release_marks.py).

Rules: nobody touches the page unless a row says so, so the app is idle and updates by itself when it can. The
       tour of a first visit is off: an open dialog counts as busy. A certificate nobody signed is accepted, as on
       a home phone that accepted Multivista's; whether the browser then allows a service worker is the browser's
       own rule, and a check reads it from `settle()`, which also says when a version is installed and waits.
"""
import base64
import dataclasses
import enum
import pathlib
import re
import time
import urllib.parse

from playwright.sync_api import Error

from app_source import PAGE
from canvas_video import CANVAS_VIDEO
from fixture_recorder import FIXTURE_RECORDER
from memory_guard import stop_if_memory_is_low
from release_marks import Marked, common_releases, releases_holding, releases_listing
from releases import digest, page_paths

PROBE = (pathlib.Path(__file__).resolve().parent / "held_files_probe.js").read_text(encoding="utf-8")
WORKER_STATE = """async () => {
  const registration = navigator.serviceWorker ? await navigator.serviceWorker.getRegistration() : null;
  return {
    registered: !!registration,
    installing: !!registration && !!registration.installing,
    waiting: !!registration && !!registration.waiting,
    settled: !!registration && !!registration.active && !registration.installing && !registration.waiting,
    controls: !!(navigator.serviceWorker && navigator.serviceWorker.controller),
  };
}"""
LOOK_FOR_UPDATE = ("navigator.serviceWorker.getRegistration()"
                   ".then(registration => registration && registration.update()).then(() => null, () => null)")
NO_TOUR = "try { localStorage.setItem('pajaritos-tutorial', '1'); } catch (error) {}"
# Every change of controller a page sees, said on its console (the phone keeps what pages say).
CONTROLLER_CHANGES = """navigator.serviceWorker && navigator.serviceWorker.addEventListener('controllerchange',
  () => console.log('the controller changed'));"""
NOTICE_NOW = """() => document.getElementById('toast').classList.contains('is-on')
  ? `${document.getElementById('toast-text').textContent} [${document.getElementById('toast-action').textContent}]` : ''"""
# A page of the update rule answers its waiting service worker whether it is busy. For a page that does not yet,
# a phone can answer for it as an idle page would.
STAND_IN_ANSWER = """(() => {
  if (!navigator.serviceWorker) return;
  navigator.serviceWorker.addEventListener('message', event => {
    if (event.data && event.data.type === 'may-update?' && event.ports[0]) {
      event.ports[0].postMessage({type: 'may-update', busy: false});
    }
  });
  if (navigator.serviceWorker.startMessages) navigator.serviceWorker.startMessages();
})();"""
# What a page of the update rule does to take a waiting version: it asks the waiting worker, which answers.
ASK_TO_TAKE_OVER = """() => new Promise(async resolve => {
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration || !registration.waiting) return resolve(null);
  const channel = new MessageChannel();
  const timer = setTimeout(() => resolve({type: 'no answer'}), 10000);
  channel.port1.onmessage = event => { clearTimeout(timer); resolve(event.data); };
  registration.waiting.postMessage({type: 'activate-update'}, [channel.port2]);
})"""
# Installed before the app's listeners: this window stays silent for the worker's agreement request.
SILENT_WINDOW = """navigator.serviceWorker && navigator.serviceWorker.addEventListener('message', event => {
  if (event.data && event.data.type === 'may-update?') event.stopImmediatePropagation();
});"""
PAGE_VERSION_NOW = "() => document.documentElement.dataset.version || null"
# The camera: a picture of the yard with a sparrow, painted over while window.__ave is not set (as preroll_check does).
BIRD_CAMERA = """((picture, videoReader) => {
  if (!navigator.mediaDevices) return;
  let canvas;
  if (videoReader) videoReader(() => canvas);
  window.__heldMediaDevices = navigator.mediaDevices;
  navigator.mediaDevices.getUserMedia = async () => {
    const image = new Image(); image.src = picture; await image.decode();
    canvas = document.createElement('canvas'); canvas.width = 1280; canvas.height = 720;
    const pen = canvas.getContext('2d');
    let frame = 0;
    (function draw() {
      pen.drawImage(image, 0, 0, 1280, 720);
      pen.drawImage(image, 430, 295, 120, 100, 290, 295, 120, 100);
      if (window.__ave) {
        const shift = Math.round(12 * Math.sin(frame / 8));
        pen.drawImage(image, 290, 295, 120, 100, 290 + shift, 295, 120, 100);
      }
      pen.fillStyle = 'rgba(0,0,0,0.02)'; pen.fillRect(frame++ % 9, 0, 3, 3);
      requestAnimationFrame(draw);
    })();
    return canvas.captureStream(15);
  };
})"""
WATCHING = "() => document.getElementById('watch-toggle').classList.contains('is-on')"
RECORDING = "() => document.getElementById('camera-badge').classList.contains('is-recording')"
NOTICE_SHOWN = ("() => document.getElementById('toast').classList.contains('is-on')"
                " && !document.getElementById('toast-action').hidden")
# The visits the app has stored: the records of its database's visit store.
STORED_VISITS = """() => new Promise(resolve => {
  const request = indexedDB.open('pajaritos');
  request.onsuccess = () => {
    const database = request.result;
    if (!database.objectStoreNames.contains('clips')) { database.close(); return resolve(0); }
    const counted = database.transaction('clips').objectStore('clips').count();
    counted.onsuccess = () => { database.close(); resolve(counted.result); };
  };
  request.onerror = () => resolve(-1);
})"""
# A watch starts once the camera and the finder are ready: slow on a loaded computer.
START_SECONDS = 180
VERSION_CACHE = re.compile(r"pajaritos-(v\d+(?:\.\d+(?:\.\d+(?:-rc\.\d+)?)?)?)$")
THE_PAGE = "the page"
# A page registers its service worker while it loads: one that has none after this long gets none.
NO_WORKER_SECONDS = 8
# A page that takes a waiting version asks for it within a few seconds of the install: one still waiting after
# this long is left waiting.
WAITING_SECONDS = 15
# After a look for an update, an install that has not begun in this long is not coming.
NO_INSTALL_SECONDS = 5
# A navigation that destroyed the context of a script has loaded its document within this long.
NEW_DOCUMENT_SECONDS = 60
POLL_MILLISECONDS = 500


def _is_waiting(state):
    """Whether a worker state read from the page shows a version installed and waiting, with none installing."""
    return bool(state and state["waiting"] and not state["installing"])


class Worker(enum.Enum):
    """What serves a page once its phone has settled."""

    NONE = "no service worker"
    IN_CONTROL = "a service worker in control, with none behind it"
    WAITING = "a version is waiting: a service worker is installed and does not control the page"


@dataclasses.dataclass(frozen=True)
class View:
    """What a phone holds at one moment. `page_releases` names the releases the page and every file it is given
    are of: empty when they are mixed."""

    marked: tuple
    page_releases: frozenset
    host_version: str
    cache_names: tuple
    worker_controls: bool


class Phone:
    """One profile and one page. `service_worker=False` is a browser that allows none. `stand_in_answers` answers
    the waiting service worker for every page, as an idle page of the update rule would."""

    def __init__(self, browser, host, releases, service_worker=True, stand_in_answers=False, bird_picture=None,
                 recording_fixture=None, profile=None):
        self.host, self.releases, self.allows_service_worker = host, releases, service_worker
        context_options = dict(viewport={"width": 390, "height": 844}, locale="es-AR", ignore_https_errors=True,
                               service_workers="allow" if service_worker else "block")
        self.context = (browser.browser_type.launch_persistent_context(profile, headless=True, **context_options)
                        if profile else browser.new_context(**context_options))
        self.context.add_init_script(NO_TOUR)
        self.context.add_init_script(CONTROLLER_CHANGES)
        if stand_in_answers:
            self.context.add_init_script(STAND_IN_ANSWER)
        self.films_a_bird = bool(bird_picture)
        if bird_picture:
            picture = "data:image/jpeg;base64," + base64.b64encode(pathlib.Path(bird_picture).read_bytes()).decode()
            webkit = browser.browser_type.name == "webkit"
            video_reader = CANVAS_VIDEO if webkit else "null"
            self.context.add_init_script(f"{BIRD_CAMERA}({picture!r}, {video_reader});")
            if webkit and recording_fixture:
                video = "data:video/mp4;base64," + base64.b64encode(recording_fixture.read_bytes()).decode()
                self.context.add_init_script(f"({FIXTURE_RECORDER})({video!r});")
        self.reports = []
        self.context.on("request", self._keep_report)
        # what the pages said: printed when a row is not as today
        self.said = []
        self._page_digests = []
        self.page = None
        self._new_page()

    def _new_page(self):
        self.page = self.context.new_page()
        # the documents this page has finished loading: one a reload brings is counted once its load event fires
        self._documents = 0
        self.page.on("load", self._count_document)
        self.page.on("response", self._keep_page)
        self.page.on("console", lambda message: self.said.append(f"console {message.type}: {message.text}"))
        self.page.on("pageerror", lambda error: self.said.append(f"page error: {error}"))

    def go_offline(self):
        """The connection goes: from now on the phone holds only what it saved."""
        self.context.set_offline(True)

    def _keep_report(self, request):
        """Keeps the address of every log line the page sends to Multivista: its parameters name the phone, its
        version and the version of its service worker."""
        if "/_diag?" in request.url:
            self.reports.append(urllib.parse.parse_qs(urllib.parse.urlsplit(request.url).query))

    def _keep_page(self, answer):
        """Keeps the SHA-256 of each page in navigation order, even when a reload overtakes the body read."""
        request = answer.request
        if not request.is_navigation_request() or request.frame != self.page.main_frame:
            return
        if answer.status in (200, 304):
            index = len(self._page_digests)
            self._page_digests.append(None)
            try:
                self._page_digests[index] = digest(answer.body())
            except Error:
                # the browser did not keep the bytes: this page is marked with no release
                pass

    def _count_document(self, _page):
        self._documents += 1

    def _loaded_since(self, documents):
        """After a script's context was destroyed: waits until the page has loaded a document after the
        `documents` it had when the script began. A navigation destroys the context as its document arrives, and
        the browser may report that before the page's own load state changes, so the load event is what is waited
        for. Returns whether a document loaded within NEW_DOCUMENT_SECONDS."""
        deadline = time.monotonic() + NEW_DOCUMENT_SECONDS
        while self._documents <= documents and time.monotonic() < deadline:
            stop_if_memory_is_low()
            self.page.wait_for_timeout(POLL_MILLISECONDS)
        return self._documents > documents

    @property
    def loads(self):
        """How many times the page was loaded, the first time included."""
        return len(self._page_digests)

    def close(self):
        self.context.close()

    def _go(self, until):
        answer = self.page.goto(self.host.url, wait_until=until)
        if not answer or not answer.ok:
            raise RuntimeError(f"{self.host.url} did not answer with the page: {answer and answer.status}")

    def open(self):
        self._go("load")
        return self.settle()

    def open_until_the_page_arrives(self):
        """Starts a load and returns when the host has answered the page itself: nothing else has been asked."""
        self._go("commit")

    def reload(self):
        self.page.reload(wait_until="load")
        return self.settle()

    def look_for_update(self):
        """What the app does every 30 minutes and when it comes back to the screen."""
        self._evaluate_update(LOOK_FOR_UPDATE)

    def _evaluate_update(self, script):
        """An activation can reload the page before its pending update promise returns.

        Only a destroyed context followed by a loaded document is that successful transition; other JavaScript
        and browser errors remain findings of the row.
        """
        documents = self._documents
        try:
            return self.page.evaluate(script)
        except Error as error:
            if "Execution context was destroyed" not in str(error) or not self._loaded_since(documents):
                raise
            return None

    def load_again(self):
        """The app loaded again, as a person or Multivista does, with nothing waited for after the load."""
        documents = self._documents
        try:
            self.page.reload(wait_until="load")
        except Error as error:
            # Firefox can abort this navigation if the newly activated app starts its own reload.
            if "NS_BINDING_ABORTED" not in str(error) or not self._loaded_since(documents):
                raise

    def reopen(self):
        """The app closed and opened again: its page goes, and a new one opens."""
        self.page.close()
        self._new_page()
        return self.open()

    def touch(self):
        """A person's hand on the page: a key, which no control of the page acts on."""
        self.page.keyboard.press("Shift")

    def notice_shown(self):
        return self.page.evaluate(NOTICE_SHOWN)

    def notice_now(self):
        """The text of the notice on screen, with its button, or an empty text."""
        try:
            return self.page.evaluate(NOTICE_NOW)
        except Error:
            return ""

    def stored_visits(self):
        return self.page.evaluate(STORED_VISITS)

    def watching(self):
        try:
            return self.page.evaluate(WATCHING)
        except Error:
            # the page is being loaded again
            return False

    def tap_start(self):
        """Taps "Empezar a observar" (or "Dejar de observar" while watching)."""
        self.page.click("#watch-toggle")

    def wait_until(self, script, seconds):
        """Waits until a script of the page says yes. Returns whether it did."""
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            stop_if_memory_is_low()
            try:
                if self.page.evaluate(script):
                    return True
            except Error:
                # the page is being loaded again
                pass
            self.page.wait_for_timeout(POLL_MILLISECONDS)
        return False

    def start_watching(self):
        self.tap_start()
        return self.wait_until(WATCHING, START_SECONDS)

    def prepare_bird_finder(self):
        """Use the finder that sees the sparrow in the camera fixture."""
        self.page.click("#tab-settings")
        if self.page.locator("#settings-tab-species").count():
            self.page.click("#settings-tab-species")
        finder = self.page.locator('.finder-option[data-id="lightweight"]')
        finder.wait_for()
        download = finder.locator('button[data-action="download"]')
        if download.count():
            download.click()
        finder.locator('button[data-action="delete"]').wait_for(timeout=120000)
        finder.locator("input").check()
        self.page.click("#tab-watch")

    def show_bird(self, shown):
        self.page.evaluate(f"window.__ave = {'true' if shown else 'false'}")

    def recording_begins(self, seconds):
        return self.wait_until(RECORDING, seconds)

    def camera_name(self):
        """The name the phone reports itself by to Multivista, from its last log line."""
        for report in reversed(self.reports):
            names = report.get("deviceName") or report.get("cam")
            if names:
                return names[0]
        return None

    def reported_worker(self):
        """The service worker version the phone named in its last report, or None."""
        for report in reversed(self.reports):
            versions = report.get("serviceWorker") or report.get("sw")
            if versions:
                return versions[0]
        return None

    def install_ends(self, seconds=240):
        """Waits for the install that a look for an update started. Returns "waiting" when a version is installed
        and waits, "failed" when an install began and left nothing waiting, and "none" when none began."""
        started = time.monotonic()
        began = False
        while time.monotonic() - started < seconds:
            stop_if_memory_is_low()
            state = self._worker_state()
            if state and state["installing"]:
                began = True
            elif state and state["waiting"]:
                return "waiting"
            elif state and (began or time.monotonic() - started > NO_INSTALL_SECONDS):
                return "failed" if began else "none"
            self.page.wait_for_timeout(POLL_MILLISECONDS)
        raise TimeoutError(f"the install did not end in {seconds} s")

    def ask_to_take_over(self, page=None):
        """Asks the waiting version to take over, as a page of the update rule does. Returns its answer, or None
        when no version waits."""
        if page is not None and page != self.page:
            return page.evaluate(ASK_TO_TAKE_OVER)
        return self._evaluate_update(ASK_TO_TAKE_OVER)

    def open_window(self, answer_updates=True):
        """A second page of the app, in the same profile."""
        window = self.context.new_page()
        if not answer_updates:
            window.add_init_script(SILENT_WINDOW)
        window.goto(self.host.url, wait_until="load")
        return window

    @staticmethod
    def version_of(page):
        """The version a page names, or None while it loads."""
        try:
            return page.evaluate(PAGE_VERSION_NOW)
        except Error:
            return None

    def wait_for_version(self, page, version, seconds):
        """Waits until a page names `version`: a window reloads into a new version in its own time. Returns the
        version it names when it does, or when `seconds` have passed."""
        deadline = time.monotonic() + seconds
        while self.version_of(page) != version and time.monotonic() < deadline:
            stop_if_memory_is_low()
            page.wait_for_timeout(POLL_MILLISECONDS)
        return self.version_of(page)

    def _worker_state(self):
        try:
            return self.page.evaluate(WORKER_STATE)
        except Error:
            # the page is being loaded again: it has no state to read at this moment
            return None

    def settle(self, seconds=240):
        """Waits until the page's service worker, if the browser gives it one, is in control with none behind it,
        or until an installed version has waited WAITING_SECONDS without taking over. Returns a Worker."""
        started = time.monotonic()
        waiting_since = None
        while True:
            stop_if_memory_is_low()
            state = self._worker_state()
            now = time.monotonic()
            if state and state["settled"] and state["controls"]:
                return Worker.IN_CONTROL
            if state and not state["registered"] and now - started > NO_WORKER_SECONDS:
                return Worker.NONE
            waiting_since = (waiting_since or now) if _is_waiting(state) else None
            if waiting_since and now - waiting_since >= WAITING_SECONDS:
                return Worker.WAITING
            if now - started > seconds:
                raise TimeoutError(f"the service worker did not settle in {seconds} s: {state}")
            self.page.wait_for_timeout(POLL_MILLISECONDS)

    def wait_for_load(self, after, seconds, unless_a_version_waits=False):
        """Waits until the page has been loaded more than `after` times. Returns whether it was. With
        `unless_a_version_waits`, it also stops once a version has waited WAITING_SECONDS: no load is coming."""
        deadline = time.monotonic() + seconds
        waiting_since = None
        while self.loads <= after and time.monotonic() < deadline:
            stop_if_memory_is_low()
            if unless_a_version_waits:
                now = time.monotonic()
                waiting_since = (waiting_since or now) if _is_waiting(self._worker_state()) else None
                if waiting_since and now - waiting_since >= WAITING_SECONDS:
                    return False
            self.page.wait_for_timeout(POLL_MILLISECONDS)
        if self.loads <= after:
            return False
        self.page.wait_for_load_state("load")
        return True

    def view(self):
        """Reads what the phone holds now. The page asks for every file its own release saves (every file of that
        release for workers with path-only lists). Files introduced only by a different release are not requested:
        an old page did not suddenly begin using the new module graph. Unknown page bytes retain all paths."""
        for attempt in range(2):
            self.page.wait_for_load_state("load")
            documents = self._documents
            page_digest = self._page_digests[-1]
            paths = page_paths(self.releases, page_digest)
            try:
                held = self.page.evaluate(PROBE, paths)
                break
            except Error as error:
                if attempt or "Execution context was destroyed" not in str(error) or not self._loaded_since(documents):
                    raise
                # Hashing a whole release can outlast automatic activation. Read the new page from the start;
                # a second lost context or any error without a loaded document remains a row failure.
        marked = [Marked(THE_PAGE, "the page itself",
                         releases_holding(PAGE, page_digest, self.releases))]
        marked += [Marked(THE_PAGE, f"{given['path']} as the page is given it",
                          releases_holding(given["path"], given["digest"], self.releases))
                   for given in held["given"]]
        cache_names = tuple(dict.fromkeys(kept["cache"] for kept in held["kept"]))
        for name in cache_names:
            holder = f"the cache {name}"
            version = VERSION_CACHE.match(name)
            if version:
                # a version's cache says by its name which release it keeps
                named = frozenset(release.name for release in self.releases if release.version == version[1])
                marked.append(Marked(holder, "its name", named))
            # An old worker may keep new modules requested while the new page's guard changes controllers.
            # Only paths belonging to that cache's release participate in its own-version assertion.
            owners = [release for release in self.releases if not version or release.version == version[1]]
            marked += [Marked(holder, kept["path"] or "./", releases_holding(kept["path"], kept["digest"],
                                                                             self.releases))
                       for kept in held["kept"]
                       if kept["cache"] == name and releases_listing(kept["path"], owners)]
        return View(tuple(marked), common_releases(marked, THE_PAGE), held["hostVersion"] or "", cache_names,
                    held["workerControls"])
