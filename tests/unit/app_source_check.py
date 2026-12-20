"""tests/lib/app_source.py finds a text whichever file holds it, replaces it in a folder or in what a browser
gets, and stops when the text is not there exactly once.

No browser: a small app is written to a folder and served from this script, and a stand-in takes the place of the
browser context.

    python3 tests/unit/app_source_check.py
"""
import contextlib
import functools
import http.server
import inspect
import pathlib
import sys
import tempfile
import threading
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "lib"))
from app_source import AppSource, SourceTextError  # noqa: E402  (the path above comes first)

APP = {
    "index.html": (
        '<!DOCTYPE html>\n<html>\n<head>\n<script id="theme">\nconst theme = "light";\n</script>\n</head>\n'
        "<body>\n<p>function inMarkup() {}</p>\n<script>\nconst PAGE_VERSION = 'v7';\n"
        "function look(){ return slow ? 2500 : 1200; }\n</script>\n</body>\n</html>\n"
    ),
    "sw.js": (
        "const VERSION = 'pajaritos-v7';\n"
        'const CORE = [\n  "./",\n  "index.html",\n  "licenses.html",\n  "lib/library.min.js",\n'
        '  "finder-worker.js", // a comment\n  "css/base.css",\n  "js/watch/loop.js",\n  "models/birds.json",\n];\n'
        "if (path === 'sw.js') return;\n"
    ),
    "licenses.html": "<!DOCTYPE html>\n<html>\n<body>\n<p>Licences</p>\n</body>\n</html>\n",
    "lib/library.min.js": "const PAGE_VERSION = 'v7'; function look(){}\n",
    "finder-worker.js": "self.onmessage = event => look(event.data);\nfunction look(picture){ return []; }\n",
    "css/base.css": "body { margin: 0; }\n",
    "js/watch/loop.js": "export function tick(){ return 'tick'; }\r\nexport const PERIOD = 250;\r\n",
    "models/birds.json": '{"labels": []}\n',
}
OWN_FILES = ["index.html", "sw.js", "licenses.html", "finder-worker.js", "css/base.css", "js/watch/loop.js"]


def write_app(folder):
    for path, text in APP.items():
        target = pathlib.Path(folder) / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(text.encode("utf-8"))


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        """A request is not worth a line of the check's output."""


@contextlib.contextmanager
def served(folder):
    """The address of the folder while a server of this script answers for it."""
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(QuietHandler, directory=str(folder)))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}/"
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


class BrowserContext:
    """Stands in for Playwright's: it keeps the routes it is given, and calls them the way Playwright does."""

    def __init__(self):
        self.routes = []

    def route(self, matches, handler):
        self.routes.append((matches, handler))

    def body_for(self, url):
        """What the browser would get for the address: the replaced body, or None when no route takes it."""
        for matches, handler in self.routes:
            if matches(url):
                route = Route()
                # Playwright offers a handler the route and the request, and passes as many as it has parameters.
                offered = [route, object()]
                handler(*offered[:len(inspect.signature(handler).parameters)])
                return route.body
        return None


class Route:
    def fetch(self):
        return "the server's answer"

    def fulfill(self, response, body):
        assert response == "the server's answer"
        assert isinstance(body, str)
        self.body = body


class AppSourceCheck(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(prefix="app_source_check_")
        self.addCleanup(folder.cleanup)
        self.folder = pathlib.Path(folder.name)
        write_app(self.folder)

    def bytes_of(self, path):
        return (self.folder / path).read_bytes()

    # ------------------------------------------------------------------------------------------------ the files
    def test_the_files_are_the_page_the_service_worker_and_the_own_files_it_saves(self):
        self.assertEqual(list(AppSource(self.folder).files), OWN_FILES)

    def test_a_worker_suffix_check_does_not_request_a_file_named_like_the_suffix(self):
        worker = pathlib.Path(self.folder) / "sw.js"
        worker.write_text(APP["sw.js"] + 'if (path.endsWith("-worker.js")) checkIsolation();\n')
        self.assertEqual(list(AppSource(self.folder).files), OWN_FILES)

    def test_a_folder_and_its_address_give_the_same_source(self):
        with served(self.folder) as address:
            self.assertEqual(AppSource(address).files, AppSource(self.folder).files)
            self.assertEqual(AppSource(address + "?diag").files, AppSource(self.folder).files)

    # -------------------------------------------------------------------------------------------------- reading
    def test_a_text_is_found_whichever_file_holds_it(self):
        source = AppSource(self.folder)
        self.assertEqual(source.find("return slow ? 2500 : 1200;"), ("index.html", 12))
        self.assertEqual(source.find("function look(picture)"), ("finder-worker.js", 2))
        self.assertEqual(source.find("PERIOD = 250"), ("js/watch/loop.js", 2))
        self.assertEqual(source.find("margin: 0"), ("css/base.css", 1))

    def test_a_text_in_two_files_is_not_found_and_both_places_are_named(self):
        with self.assertRaises(SourceTextError) as stopped:
            AppSource(self.folder).find("function look(")
        self.assertIn("2 times, not once: index.html:12, finder-worker.js:2", str(stopped.exception))

    def test_a_library_is_not_part_of_the_source(self):
        self.assertEqual(AppSource(self.folder).find("const PAGE_VERSION = 'v7';"), ("index.html", 11))

    def test_a_missing_text_says_where_it_stops_matching(self):
        with self.assertRaises(SourceTextError) as stopped:
            AppSource(self.folder).find("function look(){ return slow ? 9000 : 1200; }")
        message = str(stopped.exception)
        self.assertIn("the text is not in the source of", message)
        self.assertIn("its first 31 characters are at index.html:12", message)
        self.assertIn('"9000 : 1200; }"', message)
        self.assertIn('"2500 : 1200; }\\n</script>', message)

    def test_count_says_how_many_times(self):
        source = AppSource(self.folder)
        self.assertEqual(source.count("function look("), 2)
        self.assertEqual(source.count("no such text"), 0)

    def test_search_gives_the_one_match_of_a_pattern(self):
        source = AppSource(self.folder)
        self.assertEqual(source.search(r"PAGE_VERSION = '(v\d+)'")[1], "v7")
        self.assertEqual(source.search(r"'pajaritos-(v\d+)'")[1], "v7")

    def test_search_stops_on_no_match_and_on_several(self):
        source = AppSource(self.folder)
        with self.assertRaises(SourceTextError) as stopped:
            source.search(r"VERSION = '[^']+'")
        self.assertIn("matches 2 times, not once: index.html:11, sw.js:1", str(stopped.exception))
        with self.assertRaises(SourceTextError) as stopped:
            source.search(r"PAGE_VERSION = 'v\d\d'")
        self.assertIn("matches 0 times, not once in", str(stopped.exception))

    def test_scripts_are_the_inline_scripts_and_the_script_files_and_no_markup(self):
        scripts = AppSource(self.folder).scripts()
        self.assertIn('const theme = "light";', scripts)
        self.assertIn("const PAGE_VERSION = 'v7';", scripts)
        self.assertIn("function look(picture)", scripts)
        self.assertIn("const VERSION = 'pajaritos-v7';", scripts)
        self.assertIn("export const PERIOD = 250;", scripts)
        self.assertNotIn("inMarkup", scripts)
        self.assertNotIn("margin", scripts)

    # ------------------------------------------------------------------------------------------------ replacing
    def test_rewrite_changes_the_file_that_holds_each_text_and_no_other(self):
        before = {path: self.bytes_of(path) for path in APP}
        written = AppSource(self.folder).rewrite([("'pajaritos-v7'", "'pajaritos-v8'"),
                                                  ("PERIOD = 250", "PERIOD = 500"),
                                                  ("const PAGE_VERSION = 'v7';", "const PAGE_VERSION = 'v8';")])
        self.assertEqual(written, ["index.html", "js/watch/loop.js", "sw.js"])
        self.assertEqual(self.bytes_of("sw.js"), before["sw.js"].replace(b"pajaritos-v7", b"pajaritos-v8"))
        self.assertEqual(self.bytes_of("index.html"), before["index.html"].replace(b"= 'v7'", b"= 'v8'"))
        self.assertEqual(self.bytes_of("js/watch/loop.js"), before["js/watch/loop.js"].replace(b"250", b"500"))
        for path in set(APP) - set(written):
            self.assertEqual(self.bytes_of(path), before[path], path)

    def test_rewrite_writes_nothing_when_one_text_is_missing(self):
        before = {path: self.bytes_of(path) for path in APP}
        with self.assertRaises(SourceTextError):
            AppSource(self.folder).rewrite([("'pajaritos-v7'", "'pajaritos-v8'"), ("no such text", "anything")])
        self.assertEqual({path: self.bytes_of(path) for path in APP}, before)

    def test_a_replacement_that_changes_the_text_of_a_later_one_stops(self):
        with self.assertRaises(SourceTextError) as stopped:
            AppSource(self.folder).rewrite([("slow ? 2500", "slow ? 9000"),
                                            ("return slow ? 2500 : 1200;", "return 0;")])
        self.assertIn("an earlier replacement changed the text at index.html:12", str(stopped.exception))

    def test_the_source_reads_what_rewrite_wrote(self):
        source = AppSource(self.folder)
        source.rewrite([("'pajaritos-v7'", "'pajaritos-v8'")])
        self.assertEqual(source.search(r"'pajaritos-(v\d+)'")[1], "v8")
        self.assertEqual(AppSource(self.folder).files, source.files)

    def test_copy_to_puts_a_rewritten_copy_back(self):
        copy = tempfile.TemporaryDirectory(prefix="app_source_check_copy_")
        self.addCleanup(copy.cleanup)
        write_app(copy.name)
        AppSource(copy.name).rewrite([("'pajaritos-v7'", "'pajaritos-v8'"), ("PERIOD = 250", "PERIOD = 500")])
        AppSource(self.folder).copy_to(copy.name)
        for path in APP:
            self.assertEqual((pathlib.Path(copy.name) / path).read_bytes(), self.bytes_of(path), path)

    def test_a_browser_gets_the_replaced_text_from_the_file_that_holds_it(self):
        with served(self.folder) as address:
            context = BrowserContext()
            AppSource(address).serve_replaced(context, [("return slow ? 2500 : 1200;", "return 0;"),
                                                        ("return [];", "return [1];")])
            page = APP["index.html"].replace("return slow ? 2500 : 1200;", "return 0;")
            self.assertEqual(context.body_for(address), page)
            self.assertEqual(context.body_for(address + "?diag&slow=1"), page)
            self.assertEqual(context.body_for(address + "index.html"), page)
            self.assertEqual(context.body_for(address + "finder-worker.js"),
                             APP["finder-worker.js"].replace("return [];", "return [1];"))
            self.assertIsNone(context.body_for(address + "sw.js"))
            self.assertIsNone(context.body_for(address + "licenses.html"))
            self.assertIsNone(context.body_for(address.replace("127.0.0.1", "localhost")))

    def test_no_route_is_set_when_one_text_is_missing(self):
        with served(self.folder) as address:
            context = BrowserContext()
            with self.assertRaises(SourceTextError):
                AppSource(address).serve_replaced(context, [("return [];", "return [1];"), ("no such text", "")])
            self.assertEqual(context.routes, [])

    def test_a_folder_is_not_served_and_an_address_is_not_rewritten(self):
        with self.assertRaises(ValueError):
            AppSource(self.folder).serve_replaced(BrowserContext(), [])
        with served(self.folder) as address:
            with self.assertRaises(ValueError):
                AppSource(address).rewrite([])
            with self.assertRaises(ValueError):
                AppSource(address).copy_to(self.folder)


if __name__ == "__main__":
    unittest.main()
