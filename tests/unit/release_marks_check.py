"""The parts of the update matrix that need no browser: releases, their marks, the one assertion, the plain host.

A three-file app is made for the check and served as releases by the plain host; the requests a browser would
make are written by hand. Each line is one thing that must hold, among them every mix the assertion must find.

usage: release_marks_check.py
Prints a line per thing checked and a RESULT line. Exit status: 0 when all hold, 1 otherwise.
"""
import pathlib
import http.server
import shutil
import sys
import tempfile
import time
import urllib.error
import urllib.request
from email.utils import formatdate
from unittest.mock import patch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))

from app_source import AppSource
from release_hosts import _DatedHandler, dated_host
from release_marks import Marked, compared_with_today, mixes, releases_holding
from releases import app_paths, make_release, page_paths, page_version

DAY_SECONDS = 86400
PAGE_TEXT = ('<!doctype html><html lang="es" data-version="v7"><title>app</title>'
             "<script>const VERSION_PAGINA = document.documentElement.dataset.version;</script>\n")
# a page of a version before the update rule: its script names its version
OLD_PAGE_TEXT = "<!doctype html><title>app</title><script>const VERSION_PAGINA = 'v7';</script>\n"
SERVICE_WORKER_TEXT = "const VERSION = 'pajaritos-v7';\nconst CORE = ['./', 'index.html', 'finder.js'];\n"
THE_PAGE = "the page"


def status_of(url, copy_date=None):
    """The status a host gives a request, which names the date of the browser's copy when it has one."""
    headers = {"If-Modified-Since": formatdate(copy_date, usegmt=True)} if copy_date else {}
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=10) as answer:
            return answer.status, answer.read()
    except urllib.error.HTTPError as refused:
        return refused.code, b""


def abandoned_response_checks():
    """Exercise disconnected responses without a listening socket; unexpected handler errors still propagate."""
    held = []
    handler = object.__new__(_DatedHandler)
    for error in (BrokenPipeError, ConnectionResetError):
        with patch.object(http.server.SimpleHTTPRequestHandler, "handle", side_effect=error):
            _DatedHandler.handle(handler)
        held.append((f"an abandoned plain-host response tolerates {error.__name__}", True))
    with patch.object(http.server.SimpleHTTPRequestHandler, "handle", side_effect=RuntimeError("handler fault")):
        try:
            _DatedHandler.handle(handler)
            propagates = False
        except RuntimeError as error:
            propagates = str(error) == "handler fault"
    held.append(("an unexpected plain-host failure remains visible", propagates))
    return held


def main():
    held = abandoned_response_checks()
    with tempfile.TemporaryDirectory(prefix="release_marks_") as work:
        work = pathlib.Path(work)
        app = work / "app"
        app.mkdir()
        (app / "index.html").write_text(PAGE_TEXT, encoding="utf-8")
        (app / "sw.js").write_text(SERVICE_WORKER_TEXT, encoding="utf-8")
        (app / "finder.js").write_text("self.onmessage = () => {};\n", encoding="utf-8")
        (app / "picture.bin").write_bytes(bytes(range(200)))
        now = int(time.time())
        newer = make_release("newer", app, work / "releases", now - DAY_SECONDS, stamped=True)
        older = make_release("older", app, work / "releases", now - 2 * DAY_SECONDS, stamped=True)
        raised = make_release("raised", app, work / "releases", now, version="v8")
        releases = (newer, older, raised)

        held.append(("a raised copy names its version in the service worker and in the page",
                     raised.version == "v8" and page_version(AppSource(raised.folder))[1] == "v8"
                     and 'data-version="v8"' in (raised.folder / "index.html").read_text("utf-8")))
        old_app = work / "old_app"
        shutil.copytree(app, old_app)
        (old_app / "index.html").write_text(OLD_PAGE_TEXT, encoding="utf-8")
        old_raised = make_release("old raised", old_app, work / "releases", now, version="v8")
        held.append(("a raised copy of a page before the update rule names its version in its script",
                     old_raised.version == "v8"
                     and "const VERSION_PAGINA = 'v8'" in (old_raised.folder / "index.html").read_text("utf-8")))
        held.append(("two stamped copies differ in every file of code and in no other",
                     [path for path in newer.digests if newer.digests[path] != older.digests[path]]
                     == ["finder.js", "index.html", "sw.js"]))
        held.append(("every file of a release carries the release's date",
                     {int(file.stat().st_mtime) for file in older.folder.iterdir()} == {older.date}))
        held.append(("a page is never given the service worker's file as one of its own",
                     app_paths(releases) == ["finder.js", "index.html", "picture.bin"]))
        module_app = work / "module_app"
        shutil.copytree(app, module_app)
        (module_app / "main.js").write_text("export const ready = true;\n", encoding="utf-8")
        (module_app / "index.html").write_text(PAGE_TEXT + '<script type="module" src="main.js"></script>',
                                                encoding="utf-8")
        (module_app / "sw.js").write_text(SERVICE_WORKER_TEXT.replace("'finder.js'", "'finder.js', 'main.js'"),
                                           encoding="utf-8")
        modules = make_release("modules", module_app, work / "releases", now, version="v9")
        differently_shaped = (newer, modules)
        held.append(("an old page is not made to fetch modules introduced only by a later release",
                     "main.js" not in page_paths(differently_shaped, newer.digests["index.html"])))
        held.append(("a module page still probes every file its own release holds",
                     "main.js" in page_paths(differently_shaped, modules.digests["index.html"])))
        held.append(("unknown page bytes retain every candidate path and cannot hide a module mix",
                     "main.js" in page_paths(differently_shaped, "0" * 64)))
        held.append(("a file two releases share is marked with both, and unknown bytes with none",
                     releases_holding("picture.bin", newer.digests["picture.bin"], releases)
                     == {"newer", "older", "raised"} and not releases_holding("finder.js", "0" * 64, releases)))

        page_of = {release.name: Marked(THE_PAGE, "the page itself", frozenset({release.name}))
                   for release in releases}
        finder_of_older = Marked(THE_PAGE, "finder.js", frozenset({"older"}))
        shared = Marked(THE_PAGE, "picture.bin", frozenset({"newer", "older", "raised"}))
        held.append(("a page with files of its own release is no mix",
                     not mixes([page_of["older"], finder_of_older, shared])))
        held.append(("a page with a file of another release is a mix",
                     any("MIX in the page" in line for line in mixes([page_of["newer"], finder_of_older, shared]))))
        held.append(("a file of no release is a mix",
                     bool(mixes([page_of["newer"], Marked(THE_PAGE, "finder.js", frozenset())]))))

        with dated_host(newer) as host:
            for path in ("", "finder.js", "picture.bin"):
                status_of(host.url + path)
            host.serve(older)
            statuses = [status_of(host.url + path, newer.date)[0] for path in ("", "finder.js", "picture.bin")]
            lines = mixes(host.marked_answers(releases))
            held.append(("the plain host says \"unchanged\" to a newer copy of every file of an older tree",
                         statuses == [304, 304, 304]))
            held.append(("an \"unchanged\" for a file that differs is a mix, and for a file that is the same is none",
                         len(lines) == 1
                         and "«unchanged» for index.html, «unchanged» for finder.js: newer" in lines[0]
                         and "«unchanged» for picture.bin: newer or older" in lines[0]))
        with dated_host(older) as host:
            status_of(host.url)
            host.serve(newer)
            statuses = [status_of(host.url + path, older.date)[0] for path in ("", "finder.js")]
            held.append(("the plain host sends a file that is newer than the copy, and that is no mix",
                         statuses == [200, 200] and not mixes(host.marked_answers(releases))))
        with dated_host(newer) as host:
            host.serve_when_asked("finder.js", older)
            page, finder = status_of(host.url)[1], status_of(host.url + "finder.js")[1]
            held.append(("a host switched when a file is asked for answers that file from the next release",
                         page == (newer.folder / "index.html").read_bytes()
                         and finder == (older.folder / "finder.js").read_bytes() and host.serving is older
                         and not mixes(host.marked_answers(releases))))
            (older.folder / "picture.bin").unlink()
            held.append(("a file the release lacks is a mix",
                         status_of(host.url + "picture.bin")[0] == 404
                         and any("404 for picture.bin: bytes of no release" in line
                                 for line in mixes(host.marked_answers(releases)))))

        # a date per file: the next release changes finder.js and dates it before the copy a browser holds
        (app / "finder.js").write_text("self.onmessage = () => postMessage('changed');\n", encoding="utf-8")
        long_ago = now - 3 * DAY_SECONDS
        changed = make_release("changed", app, work / "releases", now, version="v9", dated={"finder.js": long_ago})
        held.append(("a file dated on its own carries its date, and every other file the release's",
                     int((changed.folder / "finder.js").stat().st_mtime) == long_ago == changed.date_of("finder.js")
                     and int((changed.folder / "index.html").stat().st_mtime) == now == changed.date_of("index.html")))
        try:
            make_release("misdated", app, work / "releases", now, dated={"no-such-file.js": long_ago})
            refused = False
        except FileNotFoundError:
            refused = True
        held.append(("a date for a file the release does not have is refused", refused))
        with dated_host(newer) as host:
            status_of(host.url + "finder.js")
            host.serve(changed)
            status = status_of(host.url + "finder.js", newer.date)[0]
            marked = host.marked_answers(releases + (changed,))
            confirmed = [item for item in marked if item.what.endswith("for finder.js") and "unchanged" in item.what]
            held.append(("the plain host calls a changed file with an older date unchanged, and that is a mix",
                         status == 304 and [item.releases for item in confirmed] == [frozenset({"newer"})]
                         and any("served changed" in line for line in mixes(marked))))

    # the whole set of a row's findings against today's faults
    today = ("MIX in the page", "the phone did not arrive")
    found_today = ["MIX in the page · the page itself: copy A", "the phone did not arrive: the host serves copy B"]
    held.append(("the findings of today's faults are as today",
                 compared_with_today(found_today, today) == ([], [])))
    held.append(("a second, new fault in a row that has known ones is seen",
                 compared_with_today(found_today + ["a version is waiting"], today) == (["a version is waiting"], [])))
    held.append(("one more fault of a known kind is seen",
                 compared_with_today(found_today + ["MIX in the page · again"], today)[0] == ["MIX in the page · again"]))
    held.append(("a known fault that is no longer found is seen",
                 compared_with_today(found_today[:1], today) == ([], ["the phone did not arrive"])))
    held.append(("a whole row with a finding is not as today",
                 compared_with_today(["a version is waiting"], ()) == (["a version is waiting"], [])))

    for name, holds in held:
        print(f"{'ok  ' if holds else 'FAIL'} {name}")
    failed = [name for name, holds in held if not holds]
    print(f"RESULT: {'FAIL' if failed else 'PASS'} · {len(held) - len(failed)} of {len(held)} hold")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
