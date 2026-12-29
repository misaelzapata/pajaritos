"""The two apps an equivalence check compares, each served at an address of its own.

Rules: each side gets its own port, so its own origin: what a page stores (settings, visits, caches, its service
       worker) belongs to one side only. Both are served by the stand-in for the home server, so a page opened
       with `?diag` gets an answer to every request it makes, and the requests are on record.
"""
import contextlib
import dataclasses
import pathlib
import re
import socket

from recording_home_server import BLANK_PAGE_PATH, RecordingHomeServer

# The service worker names its cache after the app's version; the page reads the version from there too.
VERSION_IN_SERVICE_WORKER = re.compile(r"'pajaritos-(v\d+(?:\.\d+(?:\.\d+(?:-rc\.\d+)?)?)?)'")
VERSION_PLACEHOLDER = "v#"


@dataclasses.dataclass(frozen=True)
class Side:
    """One of the two apps: where its files are, where it is served, and which version it says it is."""

    name: str
    app_dir: pathlib.Path
    server: RecordingHomeServer
    version: str

    @property
    def url(self):
        return self.server.url

    @property
    def blank_page(self):
        """An address of this side's origin that holds no app: storage is filled and read from there."""
        return self.url.rstrip("/") + BLANK_PAGE_PATH

    def without_version(self, text):
        """`text` with this side's version replaced: the version is the one thing two releases must differ in."""
        return re.sub(rf"\b{re.escape(self.version)}\b", VERSION_PLACEHOLDER, text) if self.version else text


def app_version(app_dir):
    """The version an app's service worker declares, or an empty string when it has none."""
    try:
        found = VERSION_IN_SERVICE_WORKER.search((pathlib.Path(app_dir) / "sw.js").read_text(encoding="utf-8"))
    except OSError:
        return ""
    return found.group(1) if found else ""


def free_port():
    """A port nobody listens on. Another program can take it before the server does: the server then waits."""
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


@contextlib.contextmanager
def served(name, app_dir, overlay_dir=None):
    """Serves one app (and, for the files it lacks, `overlay_dir`) and yields its Side."""
    app_dir = pathlib.Path(app_dir).resolve()
    if not (app_dir / "index.html").is_file():
        raise FileNotFoundError(f"{app_dir} has no index.html: not an app folder")
    with RecordingHomeServer(app_dir, free_port(), overlay_dir) as server:
        yield Side(name, app_dir, server, app_version(app_dir))
