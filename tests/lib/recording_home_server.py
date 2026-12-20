"""A stand-in for the home server (Multivista): it serves one app folder, answers the app's requests from a
script, and records every request it gets.

Rules: of a request the method and the address are kept, and of its body the size and the SHA-256: a video or
       a photo is never kept. A path is kept and answered by its English name, as the home server reads it, so the
       requests of releases that spell it in Spanish (PHONE_PATHS_IN_SPANISH) compare with the ones that do not. Two kinds of body are kept as well, because checks compare what is in them: the
       text of a log line, and the value of a body that is JSON. Every answer says `Cache-Control: no-store`:
       several app versions are served one after another at one address, and a page kept by the browser would
       be the earlier version's. The answers are attributes of the server, read at each request, so a check
       changes them while a page is open. Of the app's own files only the page is recorded, so a check can
       count how often it loaded.
"""
import hashlib
import json
import mimetypes
import pathlib
import socket
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# The app's requests to the home server all start with this.
REQUEST_MARK = "/_"
PAGE_PATHS = ("/", "/index.html")
# An empty page at the app's address: from it a check reads what a profile holds while no app code runs.
BLANK_PAGE_PATH = "/stand-in/blank.html"
BLANK_PAGE = b"<!doctype html><meta charset=utf-8><title>blank</title>"
LOG_LINE_PATH = "/_diag"
INSTRUCTIONS_PATH = "/_instructions"
STORED_VISITS_PATH = "/_inventory"
VISIT_UPLOAD_PATH = "/_video"
PHOTO_UPLOAD_PATH = "/_photo"
VISIT_DETAILS_PATH = "/_details"
SERVER_COPY_PATH = "/_visit_video"
LIVE_OFFER_PATH = "/_rtc/pending"
# The real server holds the question about a live offer this long at most.
LIVE_OFFER_HOLD_SECONDS = 15.0
NO_INSTRUCTIONS = {"cajas": [], "sinGuardia": 0, "ordenes": {}}
NO_STORED_VISITS = {"ids": [], "quiero": [], "horas": [], "horasSinId": [], "sinFoto": [], "nfotos": {}}
# Python's table lacks these, and a browser refuses to compile a `.wasm` served as anything else.
EXTRA_TYPES = {".wasm": "application/wasm", ".onnx": "application/octet-stream", ".tflite": "application/octet-stream",
               ".js": "text/javascript", ".mjs": "text/javascript", ".webmanifest": "application/manifest+json"}
# A longer body is a video or a photo: it is not read as JSON.
MOST_JSON_BYTES = 256 * 1024
# The requests of phones before v110, which spelled them in Spanish, with the English path each now has.
PHONE_PATHS_IN_SPANISH = {
    "/_ignorar": INSTRUCTIONS_PATH, "/_tiene": STORED_VISITS_PATH, "/_foto": PHOTO_UPLOAD_PATH,
    "/_datos": VISIT_DETAILS_PATH, "/_video_de": SERVER_COPY_PATH, "/_rtc/pendiente": LIVE_OFFER_PATH,
    "/_rtc/respuesta": "/_rtc/answer", "/_cuadro": "/_frame",
}


def english_path(path):
    """The English path of a phone's request, whichever spelling it came with."""
    return PHONE_PATHS_IN_SPANISH.get(path, path)


class PortBusy(RuntimeError):
    """The address a profile was written at is taken by another program."""


def wait_for_port(port, timeout_seconds=600):
    """A stored profile belongs to one address, so its port cannot be swapped for a free one: wait for it."""
    deadline = time.monotonic() + timeout_seconds
    while True:
        with socket.socket() as probe:
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                probe.bind(("127.0.0.1", port))
                return
            except OSError:
                pass
        if time.monotonic() > deadline:
            raise PortBusy(f"port {port} stayed busy for {timeout_seconds} s")
        time.sleep(2)


def json_in(body):
    """The value of a body that holds a JSON object or list, else None."""
    if len(body) > MOST_JSON_BYTES or body[:1] not in (b"{", b"["):
        return None
    try:
        return json.loads(body)
    except ValueError:
        return None


class RecordingHomeServer:
    """Serves `app_dir` (and, for files it lacks, `overlay_dir`) at http://127.0.0.1:<port>/."""

    def __init__(self, app_dir, port, overlay_dir=None):
        self.roots = [pathlib.Path(root).resolve() for root in (app_dir, overlay_dir) if root]
        self.port = port
        self.url = f"http://127.0.0.1:{port}/"
        self.instructions = dict(NO_INSTRUCTIONS)
        # The visits whose upload was accepted. Like the real server, the stand-in lists them when a page asks
        # which visits it has, unless a check gave the answers itself.
        self.received_visit_ids = []
        # One answer per question about the stored visits; the last one is repeated.
        self.stored_visits_answers = None
        # Uploads are refused, all of them or those of some visits, as when the server is out of reach.
        self.refuses_uploads = False
        self.refused_visit_ids = set()
        # While set, the page itself is not answered: a reload stays pending, as on a network that hangs.
        self.holds_page = threading.Event()
        self.requests = []
        self._stored_visits_asked = 0
        self._lock = threading.Lock()
        self._stopping = threading.Event()
        self._httpd = None
        self._thread = None

    def start(self):
        wait_for_port(self.port)
        ThreadingHTTPServer.allow_reuse_address = True
        self._httpd = ThreadingHTTPServer(("127.0.0.1", self.port), self._handler_class())
        self._httpd.daemon_threads = True
        self._thread = threading.Thread(target=self._httpd.serve_forever, daemon=True)
        self._thread.start()
        return self

    def stop(self):
        self._stopping.set()
        if self._httpd:
            self._httpd.shutdown()
            self._httpd.server_close()
        if self._thread:
            self._thread.join(timeout=10)

    def __enter__(self):
        return self.start()

    def __exit__(self, *_):
        self.stop()

    def mark(self):
        """A place in the list of requests: `requests_since(mark)` gives what came after it."""
        with self._lock:
            return len(self.requests)

    def requests_since(self, mark=0, path=None):
        with self._lock:
            later = self.requests[mark:]
        return [request for request in later if path is None or request["path"] == path]

    def _next_stored_visits_answer(self):
        with self._lock:
            if self.stored_visits_answers is None:
                return {**NO_STORED_VISITS, "ids": list(self.received_visit_ids)}
            index = min(self._stored_visits_asked, len(self.stored_visits_answers) - 1)
            self._stored_visits_asked += 1
            return self.stored_visits_answers[index]

    def _record(self, method, address, body):
        query = {name: values[0] if len(values) == 1 else values
                 for name, values in urllib.parse.parse_qs(address.query, keep_blank_values=True).items()}
        request = {"method": method, "path": english_path(address.path), "query": query, "body_bytes": len(body),
                   "body_sha256": hashlib.sha256(body).hexdigest() if body else "", "at": time.monotonic()}
        if request["path"] == LOG_LINE_PATH:
            request["text"] = body.decode("utf-8", errors="replace")
        inside = json_in(body)
        if inside is not None:
            request["json"] = inside
        with self._lock:
            request["n"] = len(self.requests)
            self.requests.append(request)

    def _file_for(self, path):
        """The file a path names under one of the roots. A link is followed: a copy of an app made for a check
        holds links to the models and pictures of the original."""
        relative = pathlib.PurePosixPath(urllib.parse.unquote(path).lstrip("/") or "index.html")
        if ".." in relative.parts:
            return None
        for root in self.roots:
            candidate = root / relative
            if candidate.is_file():
                return candidate
        return None

    def _handler_class(self):
        server = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *_):
                pass

            def handle(self):
                # A browser that closes drops its open requests; that is not an error of the server.
                try:
                    super().handle()
                except (ConnectionError, TimeoutError):
                    pass

            def _answer(self, status, content_type, body):
                self.send_response(status)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(body)

            def _answer_json(self, value):
                self._answer(200, "application/json", json.dumps(value, ensure_ascii=False).encode())

            def _answer_file(self, path):
                found = server._file_for(path)
                if not found:
                    return self._answer(404, "text/plain", b"not found")
                content_type = EXTRA_TYPES.get(found.suffix) or mimetypes.guess_type(found.name)[0]
                self._answer(200, content_type or "application/octet-stream", found.read_bytes())

            def do_GET(self):
                address = urllib.parse.urlparse(self.path)
                if address.path == BLANK_PAGE_PATH:
                    return self._answer(200, "text/html", BLANK_PAGE)
                if address.path in PAGE_PATHS:
                    server._record("GET", address, b"")
                    while server.holds_page.is_set() and not server._stopping.wait(0.2):
                        pass
                if not address.path.startswith(REQUEST_MARK):
                    return self._answer_file(address.path)
                server._record("GET", address, b"")
                path = english_path(address.path)
                if path == INSTRUCTIONS_PATH:
                    return self._answer_json(server.instructions)
                if path == STORED_VISITS_PATH:
                    return self._answer_json(server._next_stored_visits_answer())
                if path == LIVE_OFFER_PATH:
                    asked = urllib.parse.parse_qs(address.query).get("espera", ["0"])[0]
                    hold = min(LIVE_OFFER_HOLD_SECONDS, float(asked)) if asked.replace(".", "", 1).isdigit() else 0
                    server._stopping.wait(hold)
                    return self._answer(204, "text/plain", b"")
                self._answer(404, "text/plain", b"no")

            do_HEAD = do_GET

            def do_POST(self):
                address = urllib.parse.urlparse(self.path)
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                server._record("POST", address, body)
                visit_id = urllib.parse.parse_qs(address.query).get("id", [""])[0]
                refused = server.refuses_uploads or visit_id in server.refused_visit_ids
                if address.path == VISIT_UPLOAD_PATH and refused:
                    return self._answer(503, "text/plain", b"no")
                if address.path == VISIT_UPLOAD_PATH and visit_id not in server.received_visit_ids:
                    server.received_visit_ids.append(visit_id)
                self._answer(200, "text/plain", b"ok")

        return Handler
