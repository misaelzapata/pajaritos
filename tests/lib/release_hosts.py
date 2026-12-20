"""The plain dated host for the update checks serves one release at a time.

DatedHost uses Python's http.server with the public site's revalidation policy. It sends every file's date and
no ETag, and answers "304" to a copy that is not older than the file. It keeps every answer it sent, with the
release it was serving, and can switch releases in the middle of a load.
"""
import contextlib
import dataclasses
import email.utils
import http.server
import threading
import urllib.parse

from release_marks import Marked, releases_holding, releases_listing
from releases import path_in_release


@dataclasses.dataclass(frozen=True)
class HostAnswer:
    """One answer of the plain host: `confirmed_date` is the date of the browser's copy a "304" was given to."""

    path: str
    status: int
    serving: object
    confirmed_date: str


class _DatedHandler(http.server.SimpleHTTPRequestHandler):
    # the release this request is answered from; a request refused before a file is looked for has none
    release = None

    def handle(self):
        # A reload or failed worker install can abandon an in-flight response.
        try:
            super().handle()
        except (BrokenPipeError, ConnectionResetError):
            pass

    def send_head(self):
        self.release = self.server.host.release_for(urllib.parse.urlsplit(self.path).path.lstrip("/"))
        self.directory = str(self.release.folder)
        return super().send_head()

    def send_response(self, code, message=None):
        host = self.server.host
        host.answers.append(HostAnswer(path_in_release(urllib.parse.urlsplit(self.path).path), code,
                                       self.release or host.serving, self.headers.get("If-Modified-Since") or ""))
        super().send_response(code, message)

    def end_headers(self):
        self.send_header("Cache-Control", "public, max-age=0, must-revalidate")
        super().end_headers()

    def log_message(self, format, *arguments):
        pass


class DatedHost:
    """A plain host on a port of its own. It can say what it answered, and can be switched when a file is asked."""

    keeps_answers = True

    def __init__(self, release):
        self.serving = release
        self.answers = []
        self._lock = threading.Lock()
        self._switch = None
        self._server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _DatedHandler)
        self._server.host = self
        self.url = f"http://127.0.0.1:{self._server.server_address[1]}/"

    def serve(self, release):
        with self._lock:
            self.serving, self._switch = release, None

    def serve_when_asked(self, path, release):
        """Switches to `release` at the first request for `path`, which the new release already answers. `path`
        is the file as the request names it: the page asked for as "/" is "", by its name it is "index.html"."""
        with self._lock:
            self._switch = (path, release)

    def release_for(self, path):
        with self._lock:
            if self._switch and self._switch[0] == path:
                self.serving, self._switch = self._switch[1], None
            return self.serving

    def marked_answers(self, releases):
        """Every answer for a file of the app, marked. A "200" carries the bytes of the release that was served.
        A "304" says "unchanged" to the browser's copy, so it is marked with the releases that hold that copy's
        bytes: the releases whose file carries the date the browser named. One holder per release served, which is
        itself one of its answers: whatever the host sent while it served a release must be of that release."""
        marked = []
        for answer in self.answers:
            listing = releases_listing(answer.path, releases)
            if not listing:
                continue
            holder = f"what the host sent while it served {answer.serving}"
            if not any(item.holder == holder for item in marked):
                marked.append(Marked(holder, "the release it served", frozenset({answer.serving.name})))
            if answer.status == 304:
                copies = [release for release in listing
                          if email.utils.formatdate(release.date_of(answer.path), usegmt=True)
                          == answer.confirmed_date]
                names = frozenset().union(*(releases_holding(answer.path, copy.digests[answer.path], releases)
                                            for copy in copies))
                what = f"«unchanged» for {answer.path}"
            else:
                served = answer.serving.digests.get(answer.path) if answer.status == 200 else None
                names = releases_holding(answer.path, served, releases)
                what = answer.path if answer.status == 200 else f"{answer.status} for {answer.path}"
            marked.append(Marked(holder, what, names))
        return marked

    def start(self):
        threading.Thread(target=self._server.serve_forever, daemon=True).start()

    def stop(self):
        self._server.shutdown()
        self._server.server_close()


@contextlib.contextmanager
def dated_host(release):
    """A plain host that serves `release`."""
    host = DatedHost(release)
    host.start()
    try:
        yield host
    finally:
        host.stop()
