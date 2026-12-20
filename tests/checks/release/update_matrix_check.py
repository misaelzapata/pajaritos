"""The update matrix: what a phone holds after the release its host serves has changed.

The default host serves copies of the app as releases and answers by date. A phone (one browser profile)
opens the app, the host is switched to another release, and everything the phone then
holds is marked with the release its bytes belong to. A row is whole when the phone ends on the release the host
serves, the way the row says, and nothing is mixed (tests/lib/release_marks.py: the one assertion).

The rows are in tests/lib/update_rows.py. Each row carries what today's app does with it. A row that is whole
today must stay whole. A row that is not whole today holds faults this check is known to find, one text for each
line that shows one; the whole set of findings is compared with them, so a second fault in that row is a new one.
The step that removes a fault takes its text out of the row. A version that is installed and waits is a finding
like any other.

usage: update_matrix_check.py --old APP_DIR --new APP_DIR [--host dated|multivista] [--browser NAME]
                              [--no-service-worker] [--row TEXT] [--work DIR] [--server FILE] [--bird-picture FILE]
                              [--recording-fixture FILE]
  --old, --new          two versions of the app: the one a phone has, and the newer one
  --host                dated (default); the development repository also supports multivista
  --browser             chrome (default), webkit or firefox
  --no-service-worker   the browser allows the app no service worker
  --row                 only the rows whose name a regular expression finds ("older tree|taken back")
  --work                where to write the release copies (default: a temporary folder)
  --server              another server file for the multivista host
  --bird-picture        a JPEG of the yard with a sparrow (the fixtures' yard_sparrow.jpg) for the rows that watch
  --recording-fixture   a fragmented iPhone MP4 for Linux WebKit when it has no MediaRecorder

Prints what each row found and a RESULT line. Exit status: 0 when every row is as today, 1 for failed rows,
and 2 for an unavailable host or invalid arguments.
"""
import argparse
import contextlib
import pathlib
import re
import sys
import tempfile
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "lib"))

from playwright.sync_api import Error as BrowserError
from playwright.sync_api import sync_playwright

from guarded_browser import BROWSERS, browser
from release_hosts import dated_host
from release_marks import compared_with_today, mixes
from release_phone import Phone, Worker
from releases import app_version, make_release
from update_page_rows import PAGE_ROWS, NotApplicable, a_visit_being_recorded
from update_rows import HOSTS, NOT_ARRIVED, RELEASE_ROWS, WHOLE, WORKER_ROWS, accepts_whole_layout_transition

DAY_SECONDS = 86400
# The last lines a page said, printed when its row is not as today.
SAID_LINES = 25
# A file dated older than the rest of its release is this many days older.
OLDER_FILE_DAYS = 2
# Whether the pages of today's app answer a waiting version themselves (since step 1.4). Until they did, a phone
# answered for them in the rows that ask a waiting version to take over, as an idle page of the update rule would.
PAGES_ANSWER = True
ROWS = RELEASE_ROWS + WORKER_ROWS + PAGE_ROWS


def release_of(copy, options, work, now):
    """Writes the release a row asks for."""
    apps = {"old": options.old, "new": options.new}
    numbers = [int(app_version(app)[1:]) for app in apps.values()]
    version = f"v{max(numbers) + copy.raised}" if copy.raised else None
    date = now - copy.days_old * DAY_SECONDS
    older = {path: date - OLDER_FILE_DAYS * DAY_SECONDS for path in copy.older_files}
    return make_release(copy.name, apps[copy.app], work / "releases", date, version, copy.stamped, older,
                        copy.missing)


def run_row(row, options, started, work, open_host):
    """Runs one row with a phone and a host of its own. Returns whether it gave what today's app gives."""
    now = int(time.time())
    releases = tuple(release_of(copy, options, work, now) for copy in row.copies)
    first = releases[0]
    print(f"row: {row.name} · " + " then ".join(f"{release} ({release.version})" for release in releases))
    if options.host not in row.hosts:
        print(f"  does not apply: the row needs a host of {' or '.join(row.hosts)}")
        return True
    with contextlib.ExitStack() as stack:
        host = stack.enter_context(open_host(first, work))
        profile = recording_fixture = None
        if options.browser == "webkit" and row.run is a_visit_being_recorded and options.bird_picture:
            # WebKit's temporary browsing sessions can reject video blobs in IndexedDB.
            profile = stack.enter_context(tempfile.TemporaryDirectory(prefix="update-recording-"))
            recording_fixture = options.recording_fixture or pathlib.Path(options.new) / "test_media/iphone.mp4"
        phone = Phone(started, host, releases, service_worker=not options.no_service_worker,
                      stand_in_answers=row.asks_to_take_over and not PAGES_ANSWER, bird_picture=options.bird_picture,
                      recording_fixture=recording_fixture if recording_fixture and recording_fixture.is_file() else None,
                      profile=profile)
        stack.callback(phone.close)
        try:
            worker, notes, faults = row.run(phone, host, *releases)
        except NotApplicable as missing:
            print(f"  does not apply: {missing}")
            return True
        except (TimeoutError, BrowserError) as stuck:
            # a service worker that never settles, or a page that crashed, is a finding of the row, not the end
            worker, notes, faults = None, [], [f"the row could not go on: {str(stuck).splitlines()[0]}"]
        if row.needs_worker and worker is Worker.NONE:
            print("  does not apply: the phone has no service worker")
            return True
        try:
            view = phone.view()
        except BrowserError as lost:
            print(f"  the row could not go on: {str(lost).splitlines()[0]}")
            print("  verdict: NOT AS TODAY: the phone could not be read")
            return False
        findings = mixes(list(view.marked) + host.marked_answers(releases)) + faults
        notice = phone.notice_now()
        notes = [*notes, f"the notice on screen: {notice}"] if notice else notes
        if worker is Worker.WAITING:
            findings.append(Worker.WAITING.value)
        if host.serving.name not in view.page_releases:
            findings.append(f"{NOT_ARRIVED}: the host serves {host.serving}, and the page and its files "
                            f"are of {' or '.join(sorted(view.page_releases)) or 'no one release'}")
    has_worker = worker is not Worker.NONE and phone.allows_service_worker
    for note in [f"service worker: {worker.value if worker else 'did not settle'}", *notes]:
        print(f"  {note}")
    print(f"  the host serves {host.serving} and names {view.host_version or 'no version'} · the page and its "
          f"files: {' or '.join(sorted(view.page_releases)) or 'mixed'} · caches: "
          f"{', '.join(view.cache_names) or 'none'}")
    for finding in findings:
        print(f"  {finding}")
    expected = row.today.get((options.host, has_worker, options.browser), row.today[options.host, has_worker])
    if expected and accepts_whole_layout_transition(row, releases, findings):
        print("  the release file layout changed; the old layout's known faults are absent and the arrival is whole")
        expected = WHOLE
    new, gone = compared_with_today(findings, expected)
    for finding in new:
        print(f"  a fault today's app does not give here: {finding[:200]}")
    for fault in gone:
        print(f"  a fault today's app gives here and this run did not find: {fault}")
    today = "whole" if expected == WHOLE else f"not whole, with lines that say {' · '.join(expected)}"
    if new or gone:
        for line in phone.said[-SAID_LINES:]:
            print(f"  the page said: {line[:200]}")
    print(f"  verdict: {'not whole' if findings else 'whole'} · today's app: {today} · "
          f"{'as today' if not new and not gone else 'NOT AS TODAY'}")
    return not new and not gone


def host_opener(options):
    """How each row opens its host, or None when the multivista host's module is not in this tree."""
    if options.host == "dated":
        return lambda release, work: dated_host(release)
    # The multivista host lives only in the development repository, so it is imported when asked for.
    try:
        from multivista_release_host import multivista_host
    except ModuleNotFoundError as error:
        if error.name != "multivista_release_host":
            raise
        return None
    return lambda release, work: multivista_host(release, work / "multivista", options.server)


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--old", required=True)
    parser.add_argument("--new", required=True)
    parser.add_argument("--host", choices=HOSTS, default=HOSTS[0])
    parser.add_argument("--browser", choices=BROWSERS, default="chrome")
    parser.add_argument("--no-service-worker", action="store_true")
    parser.add_argument("--row", default="")
    parser.add_argument("--work")
    parser.add_argument("--server")
    parser.add_argument("--bird-picture")
    parser.add_argument("--recording-fixture", type=pathlib.Path)
    options = parser.parse_args()
    open_host = host_opener(options)
    if open_host is None:
        print("the multivista host needs the development repository", file=sys.stderr)
        return 2

    rows = [row for row in ROWS if re.search(options.row, row.name)]
    results = []
    with contextlib.ExitStack() as stack:
        work = pathlib.Path(options.work
                            or stack.enter_context(tempfile.TemporaryDirectory(prefix="update_"))).resolve()
        # Chrome's service worker needs to accept the fixture certificate independently of its page.
        chrome_arguments = ("--ignore-certificate-errors",) if options.host == "multivista" else ()
        started = stack.enter_context(browser(stack.enter_context(sync_playwright()), options.browser, chrome_arguments))
        print(f"update matrix: host {options.host} · {options.browser}"
              f"{' with no service worker' if options.no_service_worker else ''}")
        for row in rows:
            results.append(run_row(row, options, started, work, open_host))

    if rows and all(results):
        print(f"RESULT: PASS · {len(rows)} rows, each as today's app gives it")
        return 0
    print(f"RESULT: FAIL · {results.count(False)} of {len(rows)} rows not as today's app gives them")
    return 1


if __name__ == "__main__":
    sys.exit(main())
