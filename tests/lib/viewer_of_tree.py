"""This tree's Multivista viewer, opened over a running engine: the page is put together from tools/multivista/viewer
as the engine puts together its own (tools/multivista/viewer.py), its artwork comes from the tree, and the engine
answers everything else. Every request that would change something (all of them are POSTs: a visit seen, a
favourite, a phone's command) is answered here and never reaches the engine, so a check can walk a home's real visits
and leave them as they were. With the made-up days (viewer_made_up_days.py) the engine only gives each status its
base, and the visits, phones and pictures are the made-up ones.
"""
import importlib.util
import json
import pathlib
import ssl
import urllib.request

from viewer_looks import PHONE_WIDTH, stored_look
from viewer_made_up_days import MadeUpStatus, route_made_up_days

TREE = pathlib.Path(__file__).resolve().parents[2]
VIEWER = TREE / "tools" / "multivista" / "viewer"
# the address the page is opened at, on the engine's origin, so its relative requests reach the engine
PAGE_PATH = "/viewer-of-tree"
_UNVERIFIED = ssl.create_default_context()
_UNVERIFIED.check_hostname = False
_UNVERIFIED.verify_mode = ssl.CERT_NONE


def engine_page_id(engine):
    """The id of the engine's own page: the tree's page carries it, so it never reloads itself for being another."""
    with urllib.request.urlopen(engine.rstrip("/") + "/_status?vmax=1", context=_UNVERIFIED, timeout=30) as answer:
        return json.load(answer).get("ver", "")


def tree_page(page_id):
    """The tree's viewer page, with every style sheet and script written into it, as the engine serves its own."""
    spec = importlib.util.spec_from_file_location("tree_viewer", TREE / "tools" / "multivista" / "viewer.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.assemble().replace("__VER_ID__", page_id)


def refuse_change(route):
    """A request that would change the engine's data: answered as done, never sent."""
    if route.request.method == "GET":
        route.fallback()
    else:
        route.fulfill(status=200, content_type="application/json", body="{}")


def without_page_id(state):
    """A status without the engine's page id: the tree's page is another, and must not reload itself into it when
    the engine restarts with another build."""
    state.pop("ver", None)
    return state


def engine_status(route):
    """The engine's own status, its page id left out."""
    try:
        response = route.fetch()
    except Exception:
        return  # the page closed while it asked
    route.fulfill(response=response, json=without_page_id(response.json()))


class MadeUpDays(MadeUpStatus):
    """The made-up days on the engine's status, its page id left out."""

    def answer(self, state, query):
        return without_page_id(super().answer(state, query))


def send_art(route):
    name = route.request.url.split("/_art/", 1)[1].split("?", 1)[0]
    route.fulfill(path=str(VIEWER / "art" / name))


class TreeViewer:
    """Opens the tree's page over `engine` in a look, a language and a size; `made_up` answers from the made-up
    days instead of the engine's visits."""

    def __init__(self, engine, made_up=False):
        self.engine = engine.rstrip("/")
        self.made_up = made_up
        self.html = tree_page(engine_page_id(self.engine))

    def open(self, browser, look, locale, width, height, clock=None):
        """A new context and page, loaded: (page, errors)."""
        phone = width < PHONE_WIDTH
        context = browser.new_context(viewport={"width": width, "height": height}, locale=locale,
                                      ignore_https_errors=True, device_scale_factor=2 if phone else 1,
                                      is_mobile=phone, has_touch=phone)
        context.add_init_script(stored_look(look))
        if not self.made_up:
            # a home's whole history, a heading per day: the engine's today may have no visit yet
            context.add_init_script("localStorage.setItem('ver-vdia', 'todas');")
        if clock:
            context.clock.set_fixed_time(clock)
        page = context.new_page()
        page.route("**/*", refuse_change)
        page.route(self.engine + PAGE_PATH + "*",
                   lambda route: route.fulfill(content_type="text/html; charset=utf-8", body=self.html))
        page.route("**/_art/*", send_art)
        if self.made_up:
            route_made_up_days(page, MadeUpDays())
        else:
            page.route("**/_status?*", engine_status)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(self.engine + PAGE_PATH, wait_until="load")
        return page, errors
