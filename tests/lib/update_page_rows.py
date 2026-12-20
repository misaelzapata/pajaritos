"""The page rows of the update matrix (step 1.4): what a page of the update rule does when a version is installed and
waits, while it is idle, touched, watching, starting to watch, ordered by Multivista, and under a worker from before
the rule.

The facts a row must keep, learned on the home phones: a page that is watching is never reloaded by an update by
itself (an iPhone asks for the camera again after a reload), and a visit stopped by hand is stored before any
reload (it is written up to 1.5 s after the tap). The rows that watch need a picture of a bird for the camera
(update_matrix_check.py --bird-picture); without one they say they do not apply.
"""
from release_phone import Worker
from update_rows import (NEWER, NEXT, OLDER, QUIET_SECONDS, RELOAD_SECONDS, WHOLE, Copy, Row, everywhere,
                         update_reaches_an_idle_phone)

# A page that a person touched is left alone this long: no reload comes, the notice is shown.
TOUCHED_SECONDS = 20
# A page that records a visit is left recording this long with a version waiting: no reload comes.
RECORDING_SECONDS = 60
# A recording begins within this long of a bird coming into the picture.
BIRD_SECONDS = 90
# Multivista's order: the page asks for orders every 15 s, looks for the version 60 s at most, stores the visit
# (15 s at most) and waits for the change of controller (10 s at most).
ORDER_SECONDS = 15 + 60 + 15 + 10 + 30
# After a reload by Multivista, the watch starts again by itself 1.5 s after the guard agrees, once the camera and
# the finder are ready.
RESUME_SECONDS = 180


class NotApplicable(Exception):
    """The row needs something this phone does not have."""


def _reloads(phone, loads):
    again = phone.loads - loads
    return [] if again == 1 else [f"the page loaded again by itself {again} times, not once"]


def a_page_that_was_touched(phone, host, first, second):
    """A person touched the page; a version is installed and waits. No reload under their hand, the notice; the
    version comes the next time the app is opened."""
    if phone.open() is Worker.NONE:
        return Worker.NONE, [], []
    phone.touch()
    loads = phone.loads
    host.serve(second)
    phone.look_for_update()
    install = phone.install_ends()
    phone.page.wait_for_timeout(TOUCHED_SECONDS * 1000)
    faults = []
    if phone.loads != loads:
        faults.append("the page loaded again under a person's hand")
    if not phone.notice_shown():
        faults.append("the page showed no notice of the waiting version")
    return phone.reopen(), [f"the install ended {install}", "the app was closed and opened again"], faults


def a_visit_being_recorded(phone, host, first, second):
    """The page watches and records a visit; a version is installed and waits. For 60 s nothing reloads and the
    watch goes on; then the watch is stopped by hand, the visit is stored, and the version comes with one reload."""
    if not phone.films_a_bird:
        raise NotApplicable("no picture of a bird for the camera (--bird-picture)")
    if phone.open() is Worker.NONE:
        return Worker.NONE, [], []
    phone.prepare_bird_finder()
    faults = [] if phone.start_watching() else ["the watch did not start"]
    phone.page.wait_for_timeout(3000)
    phone.show_bird(True)
    if not phone.recording_begins(BIRD_SECONDS):
        faults.append("no visit began")
    visits = phone.stored_visits()
    loads = phone.loads
    host.serve(second)
    phone.look_for_update()
    install = phone.install_ends()
    phone.page.wait_for_timeout(RECORDING_SECONDS * 1000)
    if phone.loads != loads or not phone.watching():
        faults.append("the page stopped watching, or loaded again, while it recorded")
    phone.show_bird(False)
    phone.tap_start()
    phone.wait_for_load(loads, RELOAD_SECONDS, unless_a_version_waits=True)
    worker = phone.settle()
    phone.wait_for_load(loads + 1, QUIET_SECONDS)
    stored = phone.stored_visits()
    if stored <= visits:
        faults.append(f"the visit being recorded was not stored: {visits} visits before, {stored} after the reload")
    return worker, [f"the install ended {install}", f"visits stored: {visits} before, {stored} after"], \
        faults + _reloads(phone, loads)


def a_tap_on_start_while_the_install_completes(phone, host, first, second):
    """A person taps "Empezar a observar" as a version installs: starting is busy, so the watch starts and the version
    waits; when the watch is stopped, the version comes with one reload."""
    if not phone.films_a_bird:
        raise NotApplicable("no picture of a bird for the camera (--bird-picture)")
    if phone.open() is Worker.NONE:
        return Worker.NONE, [], []
    loads = phone.loads
    host.serve(second)
    phone.look_for_update()
    phone.tap_start()
    install = phone.install_ends()
    faults = [] if phone.wait_until("() => document.getElementById('watch-toggle').classList.contains('is-on')", 180) \
        else ["the watch did not start"]
    phone.page.wait_for_timeout(QUIET_SECONDS * 1000)
    if phone.loads != loads or not phone.watching():
        faults.append("the page loaded again, or stopped watching, while it started to watch")
    phone.tap_start()
    phone.wait_for_load(loads, RELOAD_SECONDS, unless_a_version_waits=True)
    worker = phone.settle()
    phone.wait_for_load(loads + 1, QUIET_SECONDS)
    return worker, [f"the install ended {install}"], faults + _reloads(phone, loads)


def multivista_orders_an_update_while_watching(phone, host, first, second=None):
    """Multivista orders "Actualizar ahora" while the phone watches, with a new version to get (two releases) or none
    (one). The phone keeps watching while it looks for the version, reloads once, and watches again by itself."""
    if not phone.films_a_bird:
        raise NotApplicable("no camera for the watch (--bird-picture)")
    phone.open()
    faults = [] if phone.start_watching() else ["the watch did not start"]
    loads = phone.loads
    if second:
        host.serve(second)
    camera = phone.camera_name()
    if not camera or not host.order(camera, "actualizar"):
        faults.append(f"Multivista did not take the order for {camera}")
    phone.wait_for_load(loads, ORDER_SECONDS)
    worker = phone.settle()
    if not phone.wait_until("() => document.getElementById('watch-toggle').classList.contains('is-on')", RESUME_SECONDS):
        faults.append("the watch did not start again by itself after the reload")
    reported = phone.reported_worker()
    notes = [f"the phone reports itself as {camera}, its service worker as {reported}"]
    return worker, notes, faults + _reloads(phone, loads)


def a_worker_from_before_the_rule(phone, host, first, second):
    """The phone runs a version from before the update rule, whose worker takes over by itself and whose page cannot
    ask. The new version installs and waits; when the app is loaded again, the old worker serves the new page, whose
    guard asks the waiting version to take over and reloads once."""
    worker = phone.open()
    host.serve(second)
    if worker is Worker.NONE:
        phone.load_again()
        return phone.settle(), ["the page was loaded again by hand; no worker needs to take over"], []
    notes = []
    phone.look_for_update()
    notes.append(f"the install ended {phone.install_ends()}")
    loads = phone.loads
    phone.load_again()
    phone.wait_for_load(loads + 1, RELOAD_SECONDS, unless_a_version_waits=True)
    worker = phone.settle()
    phone.wait_for_load(loads + 2, QUIET_SECONDS)
    again = phone.loads - loads - 1
    notes.append(f"after the app was loaded again, the page loaded again by itself {again} time(s)")
    return worker, notes, []


def the_next_version_is_switched_in_a_load(phone, host, first, second):
    """The host is switched to the next version when the page itself has arrived: the page is of one version and
    whoever serves the rest of the load is of the next. The guard sees it and reloads, onto the next: at once with
    no service worker, after the first install (20 s at most) with one."""
    phone.open_until_the_page_arrives()
    host.serve(second)
    arrived = phone.wait_until(f"() => document.documentElement.dataset.version === {second.version!r}",
                               RELOAD_SECONDS)
    worker = phone.settle()
    return worker, [f"the page {'named' if arrived else 'did not name'} {second.version} within {RELOAD_SECONDS} s"], []


def offline_right_after_the_new_page(phone, host, first, second):
    """The version comes as on a page just opened; then the connection goes, and the app is opened again: it is the
    new version, whole, from what the phone holds."""
    worker, notes, faults = update_reaches_an_idle_phone(phone, host, first, second)
    if worker is Worker.NONE:
        return worker, notes, faults
    phone.go_offline()
    phone.load_again()
    return phone.settle(), [*notes, "then opened again with no connection"], faults


# The rows that have a phone of the update rule on both sides run the newer app on both.
PAGE_ROWS = (
    Row("the next version reaches a page just opened and not touched",
        (Copy("new", NEWER, days_old=2), Copy("new", NEXT, days_old=1, raised=1)),
        update_reaches_an_idle_phone, everywhere(WHOLE)),
    Row("the next version reaches a page a person touched",
        (Copy("new", NEWER, days_old=2), Copy("new", NEXT, days_old=1, raised=1)),
        a_page_that_was_touched, everywhere(WHOLE), needs_worker=True),
    Row("the next version reaches a page that records a visit",
        (Copy("new", NEWER, days_old=2), Copy("new", NEXT, days_old=1, raised=1)),
        a_visit_being_recorded, everywhere(WHOLE), needs_worker=True),
    Row("a tap on start while the next version installs",
        (Copy("new", NEWER, days_old=2), Copy("new", NEXT, days_old=1, raised=1)),
        a_tap_on_start_while_the_install_completes, everywhere(WHOLE), needs_worker=True),
    Row("Multivista orders an update while the phone watches",
        (Copy("new", NEWER, days_old=2), Copy("new", NEXT, days_old=1, raised=1)),
        multivista_orders_an_update_while_watching, everywhere(WHOLE), hosts=("multivista",)),
    Row("Multivista orders an update while the phone watches, with no version to get",
        (Copy("new", NEWER, days_old=2),),
        multivista_orders_an_update_while_watching, everywhere(WHOLE), hosts=("multivista",)),
    Row("a worker from before the update rule, and the app loaded again",
        (Copy("old", OLDER, days_old=2), Copy("new", NEWER, days_old=1)),
        a_worker_from_before_the_rule, everywhere(WHOLE)),
    Row("the next version is switched in while a page loads",
        (Copy("new", NEWER, days_old=2), Copy("new", NEXT, days_old=1, raised=1)),
        the_next_version_is_switched_in_a_load, everywhere(WHOLE)),
    Row("no connection right after the next version came",
        (Copy("new", NEWER, days_old=2), Copy("new", NEXT, days_old=1, raised=1)),
        offline_right_after_the_new_page, everywhere(WHOLE)),
)
