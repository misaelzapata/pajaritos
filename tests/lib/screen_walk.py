"""Every screen of the app, one after another: each tab and each dialog, as a person would open them.

The text walk (D4) and the computed style check (D5) look at the base and at the candidate on each of these
screens. walk() is one side's walk; walk_both() takes two pages through it in step.

Rules: a walk shows the same on any day and in every run. The page's clock starts at one instant
       (steady_environment.js), chance always answers the same and the browser always reports the same room
       (still_page.js), the camera is a still picture (still_camera.js), and the visits are seeded
       (seeded_day_of_visits.js). Nothing here waits for a text of the screen, which a later version may word
       differently: the walk waits for elements, and for the page to stop changing (quiet_page.js).

Left out, because what they show depends on what the computer measures in that minute: the device test of the
settings tab, and a visit being recorded (the scripted visit of D6 covers its log lines). Watching comes after the
settings for the same reason: once the app has watched, the settings show how long a look took.
"""
import base64
import dataclasses
import pathlib

import walk_devices
from browser_errors import Error as PlaywrightError
from memory_guard import stop_if_memory_is_low
from page_starts import STEADY_START

LIB = pathlib.Path(__file__).resolve().parent
QUIET_PAGE = (LIB / "quiet_page.js").read_text(encoding="utf-8")

SELECTORS = {
    "version shown": '#app-version:not(:empty), #version:not(:empty)',
    # The welcome's «¿Cómo se usa?»; before the brand welcome, its start button opened the tour.
    "tour, start": '#welcome-help, #welcome-start, #tSig',
    "tour, next": '#tour-next, #gSig',
    "watch tab": '#tab-watch, #ir-vigilar',
    "photo tab": '#tab-identify, #ir-foto',
    "visits tab": '#tab-visits, #ir-visitas',
    "settings tab": '#tab-settings, #ir-ajustes',
    "zone": '#zone-toggle, #zona',
    "start or stop watching": '#watch-toggle, #go',
    "watching": '#watch-toggle.is-on, #go.on',
    "photo, take one": '#identify-shoot, #fotoSacar',
    "photo, camera open": '#identify-camera:not([hidden]), #fotoCamara:not([hidden])',
    "photo, close the camera": '#identify-cancel, #fotoCancelar',
    "photo, chosen file": '#identify-file, #fotoIn',
    "photo, bird named": '#identify-results .identify-result, #fotoResultados .resultado',
    "photo, name it anyway": '#identify-results button, #fotoResultados button',
    "visit card": '#visit-list .visit-card, #lista .clip',
    "visits, photos": '#show-photos, #verFotos',
    "visits, videos": '#show-videos, #verVideos',
    "visit, play": '.visit-card .actions button, .clip .acc button',
    "visit, photo": '.visit-card .thumbnail-button, .clip .miniatura',
    "summary": '#reel-open, #resumenBtn',
    "settings, more": '#settings-view details, #panelAjustes details',
    "settings, statistics": '#show-stats, #verStats',
    "settings, settings": '#show-settings, #verAjustes',
    "settings, about": '#about-open',
    "settings, what is new": '#whats-new-open, #verNov',
}
LICENSES_PAGE = "licencias.html"
# With this in the address, and from a home address, the app reports to Multivista and says so in a banner.
MULTIVISTA_MODE = "?diag"
MULTIVISTA_REQUESTS = "**/_*"
# The seeded visit that has two species and a second photo.
VISIT_WITH_TWO_SPECIES = 3

AFTER_LOAD_MS = 2500         # the app reviews its stored videos two seconds after it has read them
WATCHING_SETTLES_MS = 14000  # the ten seconds the app counts down before it looks, then the first look
PATIENCE_MS = 180000         # a finder or the species model loading for the first time
# While the app gets the next videos to save ready it paints their button again every 1100 ms, and between two of
# those nothing changes: a screen is still when nothing has changed for longer than that.
STILL_AFTER_MS = 1300
STILL_PATIENCE_MS = 10000


@dataclasses.dataclass(frozen=True)
class Media:
    """The two files a walk needs: a short MP4 for the seeded visits, and a photo of a bird (PNG)."""

    clip: pathlib.Path
    bird_photo: pathlib.Path

    @classmethod
    def in_folder(cls, folder):
        """The files as the test computer's fixtures name them."""
        media = cls(pathlib.Path(folder) / "clip.mp4", pathlib.Path(folder) / "bird.png")
        for path in (media.clip, media.bird_photo):
            if not path.is_file():
                raise FileNotFoundError(f"the screen walk needs {path}")
        return media

    def for_seeding(self):
        photo = base64.b64encode(self.bird_photo.read_bytes()).decode("ascii")
        return {"video": base64.b64encode(self.clip.read_bytes()).decode("ascii"),
                "thumbnail": "data:image/png;base64," + photo}


class WalkStopped(Exception):
    """One side could not go on to the next screen, or went on to another one."""

    def __init__(self, side, after, error):
        self.side, self.after, self.error = side, after, str(error).splitlines()[0]
        super().__init__(f"the walk of the {side} stopped after [{after}]: {self.error}")


def prepare(context):
    """What every page of a walk gets before the app's own scripts."""
    context.add_init_script(f"window.__steadyStart = {STEADY_START};")
    for script in ("steady_environment.js", "still_page.js", "still_camera.js"):
        context.add_init_script(path=str(LIB / script))


def settle(page, quiet_ms=STILL_AFTER_MS, patience_ms=STILL_PATIENCE_MS):
    """Waits until the page has stopped changing, and no longer than `patience_ms`: a page that is watching
    never stops."""
    stop_if_memory_is_low()
    page.evaluate(QUIET_PAGE, {"quietMs": quiet_ms, "patienceMs": patience_ms})


def walk(page, app, media, device):
    """Takes `page` through the screens of the app at the address `app`; yields each screen's name once it is still."""
    def loaded(address, is_app=True):
        page.goto(address, wait_until="load")
        if is_app:
            page.wait_for_selector(SELECTORS["version shown"], state="attached")
        page.wait_for_timeout(AFTER_LOAD_MS)

    def still(name):
        settle(page)
        return name

    def click(name, nth=0):
        page.locator(SELECTORS[name]).nth(nth).click()

    def close_dialog():
        page.keyboard.press("Escape")
        settle(page)

    loaded(app)
    yield still("welcome")
    click("tour, start")
    yield still("tour, step 1")
    for step in range(2, 7):
        click("tour, next")
        yield still(f"tour, step {step}")
    click("tour, next")
    yield still("watch, nothing stored yet")
    click("visits tab")
    yield still("visits, none yet")

    page.evaluate((LIB / "seeded_day_of_visits.js").read_text(encoding="utf-8"), media.for_seeding())
    loaded(app)
    yield still("watch")
    click("photo tab")
    yield still("photo")
    if device.shows_camera and device.kind == "computer":
        click("photo, take one")
        page.wait_for_selector(SELECTORS["photo, camera open"])
        yield still("photo, camera open")
        click("photo, close the camera")
    if device.names_birds:
        page.set_input_files(SELECTORS["photo, chosen file"], str(media.bird_photo))
        answered = f'{SELECTORS["photo, bird named"]}, {SELECTORS["photo, name it anyway"]}'
        page.wait_for_selector(answered, timeout=PATIENCE_MS)
        if not page.query_selector(SELECTORS["photo, bird named"]):
            yield still("photo, no bird found")
            click("photo, name it anyway")
            page.wait_for_selector(SELECTORS["photo, bird named"], timeout=PATIENCE_MS)
        yield still("photo, bird named")

    click("visits tab")
    page.wait_for_selector(SELECTORS["visit card"])
    yield still("visits")
    click("visits, photos")
    yield still("visits, photos")
    click("visits, videos")
    if device.keeps_videos:
        click("visit, play")
        yield still("visit video")
        close_dialog()
    click("visit, photo", VISIT_WITH_TWO_SPECIES)
    yield still("visit photo")
    close_dialog()
    click("summary")
    yield still("summary")
    close_dialog()

    click("settings tab")
    if page.locator("#settings-tab-advanced").count():
        page.click("#settings-tab-advanced")
    else:
        page.locator(SELECTORS["settings, more"]).evaluate("more => { more.open = true; }")
    yield still("settings")
    click("settings, statistics")
    yield still("statistics")
    click("settings, settings")
    # From v111 on, the release notes and the credits are reached through «Acerca de».
    about = page.locator(SELECTORS["settings, about"]).count() > 0
    if about:
        click("settings, about")
        yield still("about")
    click("settings, what is new")
    yield still("what is new")
    close_dialog()
    if about:
        close_dialog()

    if device.shows_camera:
        click("watch tab")
        click("zone")
        yield still("watch, marking the zone")
        click("zone")
        click("start or stop watching")
        page.wait_for_selector(SELECTORS["watching"], timeout=PATIENCE_MS)
        page.wait_for_timeout(WATCHING_SETTLES_MS)
        yield still("watching")
        click("photo tab")
        yield still("photo, while watching")
        click("watch tab")
        click("start or stop watching")
        yield still("watch, stopped")

    loaded(app + LICENSES_PAGE, is_app=False)
    yield still("licenses")

    page.route(MULTIVISTA_REQUESTS, lambda route: route.fulfill(status=204, body=""))
    loaded(app + MULTIVISTA_MODE)
    yield still("watch, served by Multivista")


@dataclasses.dataclass
class TwoPages:
    """The base and the candidate, each open in a fresh profile of the same device."""

    contexts: dict     # by side name: "base", "candidate"
    pages: dict
    page_errors: dict  # filled as the pages throw them

    def close(self):
        for context in self.contexts.values():
            context.close()

    def errors_of_one_side_only(self):
        """(side, error) for every error one side's page threw and the other's did not."""
        return [(side, error) for side, other in (("base", "candidate"), ("candidate", "base"))
                for error in sorted(set(self.page_errors[side]) - set(self.page_errors[other]))]


def open_both(browser, device, language="es"):
    both = TwoPages({}, {}, {"base": [], "candidate": []})
    for side in both.page_errors:
        both.contexts[side] = walk_devices.new_context(browser, device, language)
        prepare(both.contexts[side])
        both.pages[side] = both.contexts[side].new_page()
        both.pages[side].on("pageerror", lambda error, side=side: both.page_errors[side].append(str(error)))
    return both


def walk_both(both, sides, media, device):
    """Takes the two pages through the walk in step; yields each screen's name when both show it.

    `sides` is {"base": its Side, "candidate": its Side} (served_sides.py). Raises WalkStopped when one side
    cannot go on.
    """
    walks = {name: walk(page, sides[name].url, media, device) for name, page in both.pages.items()}
    screen = "the start"
    while True:
        reached = {}
        for name, steps in walks.items():
            try:
                reached[name] = next(steps, None)
            except PlaywrightError as error:
                raise WalkStopped(name, screen, error) from error
        if reached["base"] != reached["candidate"]:
            parted = f"it came to [{reached['candidate']}] where the base came to [{reached['base']}]"
            raise WalkStopped("candidate", screen, parted)
        if reached["base"] is None:
            return
        screen = reached["base"]
        yield screen
