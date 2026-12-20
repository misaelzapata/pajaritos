"""The rows of the update matrix (tests/checks/release/update_matrix_check.py): what a phone does while the
release its host serves changes, and what today's app gives for each.

A row names the releases the host serves, each a copy of the older or the newer app, and a function that drives
the phone. The function returns what serves the page at the end (a release_phone.Worker), notes to print, and the
faults it saw itself; the check adds the mixes and whether the phone arrived.

Two kinds of row:
- the release rows (step 0.11): an update, an older tree put back, a release taken back, a release switched in the
  middle of a load;
- the worker rows (step 1.3): a release that lacks a file, a second release switched in during the install, a
  changed file with an older date, and a waiting version taken over with one window, with two, and refused by a
  window that does not answer. A phone asks the waiting version as a page of the update rule does.
"""
import dataclasses

from app_source import PAGE
from release_phone import Worker
from releases import page_paths

# The app reloads by itself once the new service worker is in control: the download of every file comes first.
RELOAD_SECONDS = 180
# After the load an update needs, a second one would follow within this time.
QUIET_SECONDS = 5
# An update that is not coming shows nothing: this long is taken as "it did not come".
NO_UPDATE_SECONDS = 30
# The silent window remains open past the worker's agreement deadline (2 s).
HELD_SECONDS = 6

HOSTS = ("dated", "multivista")
OLDER, NEWER = "the older version", "the newer version"
NEXT, AFTER_NEXT = "the next version", "the version after it"
WHOLE = ()
# The texts of the faults: each is held by the line that shows one.
MIXED_PAGE = "MIX in the page"
MIXED_CACHE = "MIX in the cache"
NOT_ARRIVED = "the phone did not arrive"
WAITING = "a version is waiting"
# Today's known fault: a host that answers by date says unchanged to every copy that is newer than its files.
FALSELY_UNCHANGED = "«unchanged»"


@dataclasses.dataclass(frozen=True)
class Copy:
    """A release a row is made of: which of the two apps it copies, its name in the lines, and how many days ago
    its files are dated. `raised` gives it a version that many steps above both apps'; `stamped` is
    make_release's. `missing` are files taken out of the release after its list was written; `older_files` are
    dated two days before the rest."""

    app: str
    name: str
    days_old: int
    raised: int = 0
    stamped: bool = False
    missing: tuple = ()
    older_files: tuple = ()


@dataclasses.dataclass(frozen=True)
class Row:
    """One row: its name, the releases the host serves in turn, what happens, and what today's app gives for each
    host with and without a service worker, and where one browser differs, for that browser as well: WHOLE, or
    one text for each fault, which the line of that fault holds. `hosts` are the hosts the row can run on;
    `needs_worker` rows say nothing about a phone with no service worker; in `asks_to_take_over` rows the phone
    asks a waiting version to take over, as a page of the update rule does."""

    name: str
    copies: tuple
    run: object
    today: dict
    hosts: tuple = HOSTS
    needs_worker: bool = False
    asks_to_take_over: bool = False


def everywhere(verdict):
    return {(host, has_worker): verdict for host in HOSTS for has_worker in (True, False)}


# ------------------------------------------------------------------------------------------------ release rows
def update_reaches_an_idle_phone(phone, host, first, second):
    """The phone has the first release open and nobody touches it; the host is switched to the second."""
    if phone.open() is Worker.NONE:
        host.serve(second)
        return phone.reload(), ["the page was loaded again by hand"], []
    loads = phone.loads
    host.serve(second)
    phone.look_for_update()
    phone.wait_for_load(loads, RELOAD_SECONDS, unless_a_version_waits=True)
    worker = phone.settle()
    phone.wait_for_load(loads + 1, QUIET_SECONDS)
    again = phone.loads - loads
    faults = [] if again == 1 else [f"the page loaded again by itself {again} times, not once"]
    return worker, [f"the page loaded again by itself {again} time(s)"], faults


def older_tree_is_put_back(phone, host, first, second):
    """The phone has the first release and has asked for every file of it; the host gets the tree of an older
    version back, with the older dates its files had. The phone looks for an update, and then the app is opened
    again."""
    worker = phone.open()
    phone.view()
    host.serve(second)
    if worker is not Worker.NONE:
        phone.look_for_update()
        phone.wait_for_load(phone.loads, NO_UPDATE_SECONDS)
        phone.settle()
    return phone.reload(), [], []


def release_is_switched_in_a_load(phone, host, first, second):
    """Two copies of one version, each stamped in every file of its code; the host is switched from the first to
    the second while the phone loads. Where the phone gets a service worker and the host can switch at a
    request, the switch comes in the middle of the worker's install: when it asks for the page by its name."""
    if host.keeps_answers and phone.allows_service_worker:
        host.serve_when_asked(PAGE, second)
        return phone.open(), ["the host was switched when the service worker's install asked for the page"], []
    phone.open_until_the_page_arrives()
    host.serve(second)
    return phone.settle(), ["the host was switched when the page itself had arrived"], []


# ------------------------------------------------------------------------------------------------- worker rows
def _taken_over(phone, loads, reply):
    """After a phone asked the waiting version: waits for the reload it brings. Returns (worker, notes, faults)."""
    phone.wait_for_load(loads, RELOAD_SECONDS, unless_a_version_waits=True)
    worker = phone.settle()
    phone.wait_for_load(loads + 1, QUIET_SECONDS)
    again = phone.loads - loads
    faults = [] if again == 1 else [f"the page loaded again by itself {again} times, not once"]
    return worker, [f"the waiting version answered {reply}", f"the page loaded again by itself {again} time(s)"], faults


def a_file_is_missing(phone, host, first, second):
    """The next release lists a file it does not hold. Its install must fail, and the phone stay whole on the
    first release."""
    if phone.open() is Worker.NONE:
        return Worker.NONE, [], []
    host.serve(second)
    phone.look_for_update()
    install = phone.install_ends()
    faults = [] if install == "failed" else [f"the install of a release that lacks a file ended {install}"]
    return phone.settle(), [f"the install ended {install}"], faults


def a_release_is_switched_in_during_the_install(phone, host, first, second, third):
    """A second release is published while the phone saves the first one after the release it runs: the host
    switches when the install asks for the page by its name. That install must fail; the next look for an update
    saves the second one whole, and the phone takes it."""
    if phone.open() is Worker.NONE:
        return Worker.NONE, [], []
    loads = phone.loads
    host.serve(second)
    host.serve_when_asked(PAGE, third)
    phone.look_for_update()
    first_install = phone.install_ends()
    phone.look_for_update()
    second_install = phone.install_ends()
    worker, notes, faults = _taken_over(phone, loads, phone.ask_to_take_over())
    if first_install != "failed":
        faults.append(f"the install a release was switched into ended {first_install}")
    return worker, [f"the installs ended {first_install}, then {second_install}", *notes], faults


def a_changed_file_carries_an_older_date(phone, host, first, second):
    """The next release changes files and gives some of them an older date than the copies the phone holds: a host
    that answers by date calls them unchanged when asked by date."""
    if phone.open() is Worker.NONE:
        return Worker.NONE, [], []
    phone.view()
    loads = phone.loads
    host.serve(second)
    phone.look_for_update()
    install = phone.install_ends()
    worker, notes, faults = _taken_over(phone, loads, phone.ask_to_take_over())
    return worker, [f"the install ended {install}", *notes], faults


def a_waiting_version_and_one_window(phone, host, first, second):
    """A version is installed and waits; the one window of the app asks it to take over."""
    if phone.open() is Worker.NONE:
        return Worker.NONE, [], []
    loads = phone.loads
    host.serve(second)
    phone.look_for_update()
    install = phone.install_ends()
    worker, notes, faults = _taken_over(phone, loads, phone.ask_to_take_over())
    return worker, [f"the install ended {install}", *notes], faults


def a_waiting_version_and_two_windows(phone, host, first, second):
    """Two windows of the app; a version is installed and waits; one of them asks it to take over. Both agree, and
    both end on it."""
    if phone.open() is Worker.NONE:
        return Worker.NONE, [], []
    other = phone.open_window()
    loads = phone.loads
    host.serve(second)
    phone.look_for_update()
    phone.install_ends()
    worker, notes, faults = _taken_over(phone, loads, phone.ask_to_take_over())
    other_version = phone.wait_for_version(other, second.version, RELOAD_SECONDS)
    if other_version != second.version:
        faults.append(f"the other window names {other_version}, not {second.version}")
    return worker, [*notes, f"the other window names {other_version}"], faults


def a_window_that_does_not_answer(phone, host, first, second):
    """Two windows; one ignores agreement requests from its opening, before the app can request activation.
    The version must not take over: it waits, and both windows go on with the release they run."""
    if phone.open() is Worker.NONE:
        return Worker.NONE, [], []
    other = phone.open_window(answer_updates=False)
    host.serve(second)
    phone.look_for_update()
    phone.install_ends()
    reply = phone.ask_to_take_over()
    faults = [] if reply and reply.get("type") == "refused" else [f"the version took over: it answered {reply}"]
    other.wait_for_timeout(HELD_SECONDS * 1000)
    return phone.settle(), [f"the waiting version answered {reply}"], faults


# A browser with no service worker keeps a file of a host that names no cache rule for a tenth of the file's age,
# without asking: the page of the next release runs with the files the last one loaded.
KEPT_WITHOUT_ASKING = {("dated", False): (MIXED_PAGE, NOT_ARRIVED)}
# A page from before the update rule cannot ask a waiting version to take over: the newer version installs and
# waits while that page stays open (docs/UPDATES.md, "From a version before this rule"); it comes when the app is
# loaded again (the page row "a worker from before the update rule").
WAITS_FOR_AN_OLD_PAGE = {(host, True): ("the page loaded again by itself 0 times", WAITING, NOT_ARRIVED)
                         for host in HOSTS}
RELEASE_ROWS = (
    Row("an update reaches a phone that is idle",
        (Copy("old", OLDER, days_old=2), Copy("new", NEWER, days_old=1)),
        update_reaches_an_idle_phone, {**everywhere(WHOLE), **KEPT_WITHOUT_ASKING, **WAITS_FOR_AN_OLD_PAGE}),
    # Chrome and Firefox ask for nothing past the unchanged service worker; WebKit installs it and fills its cache
    # with the copies it already holds. Without a worker, the old page arrives with changed same-path scripts
    # still in the browser's HTTP cache. This deliberately unsafe rollback must retain every observed fault.
    Row("an older tree is put back",
        (Copy("new", NEWER, days_old=1), Copy("old", OLDER, days_old=2)),
        older_tree_is_put_back,
        {**everywhere(WHOLE), ("dated", True): (FALSELY_UNCHANGED, NOT_ARRIVED),
         ("dated", True, "webkit"): (MIXED_PAGE, MIXED_CACHE, FALSELY_UNCHANGED, NOT_ARRIVED),
         ("dated", False): (MIXED_PAGE, FALSELY_UNCHANGED, NOT_ARRIVED)}),
    # how a release is taken back: versions and dates only go up
    Row("a release is taken back: the older code under a higher version",
        (Copy("new", NEWER, days_old=2), Copy("old", "the older code, raised", days_old=1, raised=1)),
        update_reaches_an_idle_phone, {**everywhere(WHOLE), **KEPT_WITHOUT_ASKING}),
    # a planted mix: nothing in today's app compares the page with the files that come after it
    Row("the release is switched in the middle of a load",
        (Copy("new", "copy A", days_old=1, stamped=True), Copy("new", "copy B", days_old=1, stamped=True)),
        release_is_switched_in_a_load,
        {**everywhere((MIXED_PAGE, NOT_ARRIVED)), ("dated", True): (MIXED_PAGE, MIXED_CACHE, NOT_ARRIVED)}),
)
# The worker rows run the newer app on both sides, so its own worker is the one that installs and waits.
WORKER_ROWS = (
    # the install fails at the file the host lacks (its 404 is that release's own answer), and the phone stays whole
    # on the release it had: it does not arrive at the broken one
    Row("a file is missing from the release",
        (Copy("new", NEWER, days_old=2),
         Copy("new", NEXT, days_old=1, raised=1, stamped=True, missing=("coco-ssd-worker.js",))),
        a_file_is_missing, everywhere((NOT_ARRIVED,)), needs_worker=True),
    Row("a second release is switched in during the install",
        (Copy("new", NEWER, days_old=3), Copy("new", NEXT, days_old=2, raised=1, stamped=True),
         Copy("new", AFTER_NEXT, days_old=1, raised=2, stamped=True)),
        a_release_is_switched_in_during_the_install, everywhere(WHOLE), hosts=("dated",), needs_worker=True,
        asks_to_take_over=True),
    # Two changed files are backdated. Both the install and the navigation probe need the current bytes.
    Row("a changed file carries an older date",
        (Copy("new", NEWER, days_old=1),
         Copy("new", NEXT, days_old=0, raised=1, stamped=True, older_files=("index.html", "coco-ssd-worker.js"))),
        a_changed_file_carries_an_older_date, everywhere(WHOLE), needs_worker=True, asks_to_take_over=True),
    Row("a waiting version, one window",
        (Copy("new", NEWER, days_old=2), Copy("new", NEXT, days_old=1, raised=1)),
        a_waiting_version_and_one_window, everywhere(WHOLE), needs_worker=True, asks_to_take_over=True),
    Row("a waiting version, two windows",
        (Copy("new", NEWER, days_old=2), Copy("new", NEXT, days_old=1, raised=1)),
        a_waiting_version_and_two_windows, everywhere(WHOLE), needs_worker=True, asks_to_take_over=True),
    Row("a waiting version, a window that does not answer",
        (Copy("new", NEWER, days_old=2), Copy("new", NEXT, days_old=1, raised=1)),
        a_window_that_does_not_answer, everywhere((WAITING, NOT_ARRIVED)), needs_worker=True, asks_to_take_over=True),
)


def accepts_whole_layout_transition(row, releases, findings):
    """A real old/new transition can lose a known caching fault when its saved paths change.

    The old one-file baseline expects some cached-file mixes that cannot occur when those files move. This
    exception accepts only an entirely whole arrival: any finding retains the original exact comparison.
    Stamped, missing-file and misdated planted cases, and worker/page rows, keep their original expectations.
    """
    if findings or row not in RELEASE_ROWS or len(releases) != 2:
        return False
    if {copy.app for copy in row.copies} != {"old", "new"}:
        return False
    if any(copy.stamped or copy.missing or copy.older_files for copy in row.copies):
        return False
    shapes = [frozenset(page_paths((release,), release.digests.get(PAGE))) for release in releases]
    return shapes[0] != shapes[1]
