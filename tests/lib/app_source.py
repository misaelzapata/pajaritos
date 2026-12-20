"""The app's source as text, whichever files hold it.

A check that reads the app's code, or serves a copy of the app with a piece of its code replaced, names the text
it needs and not the file the text is in: code moves between files, and the checks stay as they are.

A text that is not in the source exactly once stops the check, with where it was found. A replacement that
misses its place would leave the check measuring the app unchanged, and a check that passes on the wrong app is
worse than one that does not run.

    source = AppSource(folder_or_address)
    source.search(r"VERSION = '([^']+)'")[1]            the one match of a pattern
    source.scripts()                                    all the app's code as one text
    source.serve_replaced(context, [(old, new)])        a browser context gets the app with the text replaced
    source.rewrite([(old, new)])                        the files of a folder get it

A folder rewritten is still a version a phone accepts: the hashes its service worker lists are written again
(offline_list.py), as tools/bump_version.mjs does for a release.
"""
import html.parser
import pathlib
import re
import shutil
import ssl
import urllib.parse
import urllib.request

from offline_list import write_hashes

SERVICE_WORKER = "sw.js"
PAGE = "index.html"
# Ignore suffix checks such as path.endsWith("-worker.js") when reading the offline file list.
_SAVED_PATH = re.compile(r"""(?<!\.endsWith\()["']((?:[\w-]+/)*[\w.-]+\.(?:html|js|css))["']""")
# The libraries are other people's code, minified: no check reads or replaces a text of theirs.
_NOT_THE_APPS_OWN = ("lib/",)
# The servers of the tests have certificates made for the run, which no authority signed.
_ANY_CERTIFICATE = ssl._create_unverified_context()
_CHARACTERS_SHOWN = 70


class SourceTextError(Exception):
    """A text is not in the app's source exactly once."""


class _InlineScripts(html.parser.HTMLParser):
    """Collects the code of every script element of a page that holds its code itself."""

    def __init__(self):
        super().__init__()
        self.scripts = []
        self._inside = False

    def handle_starttag(self, tag, attrs):
        if tag == "script":
            self._inside = True
            self.scripts.append("")

    def handle_endtag(self, tag):
        if tag == "script":
            self._inside = False

    def handle_data(self, data):
        if self._inside:
            self.scripts[-1] += data


def _shown(text):
    """The start of a text on one line, with its line ends spelled out: a line end can be what differs."""
    start = text if len(text) <= _CHARACTERS_SHOWN else text[:_CHARACTERS_SHOWN] + "…"
    return start.replace("\n", "\\n")


def _listed(places):
    return ", ".join(f"{path}:{line}" for path, line in places)


def _answers_with(text):
    """A route handler that keeps the server's answer and puts `text` in place of its body.

    It takes the route alone: Playwright hands a handler as many arguments as it has parameters.
    """
    def answer(route):
        route.fulfill(response=route.fetch(), body=text)
    return answer


class AppSource:
    """The pages, scripts and style sheets of one copy of the app.

    `location` is the app's folder, or the address that folder is served at. The files are the page, the service
    worker and every file of the app's own that the service worker saves for offline use: that list is the one
    index of the app's files that a folder and a server both have.
    """

    def __init__(self, location):
        served = str(location).startswith(("http://", "https://"))
        self.address = str(location).split("?")[0].rstrip("/") + "/" if served else None
        self.folder = None if served else pathlib.Path(location)
        self.files = {path: self._read(path) for path in self._paths()}

    def _read(self, path):
        if self.folder:
            return (self.folder / path).read_bytes().decode("utf-8")
        with urllib.request.urlopen(self.address + path, context=_ANY_CERTIFICATE, timeout=30) as answer:
            return answer.read().decode("utf-8")

    def _paths(self):
        saved = _SAVED_PATH.findall(self._read(SERVICE_WORKER))
        own = [path for path in saved if not path.startswith(_NOT_THE_APPS_OWN)]
        return list(dict.fromkeys([PAGE, SERVICE_WORKER, *own]))

    def __str__(self):
        return f"{self.address or self.folder} ({', '.join(self.files)})"

    # ------------------------------------------------------------------------------------------------- reading
    def _places(self, pattern):
        """(file, line, match) for every match of a regular expression in the source."""
        return [(path, source.count("\n", 0, match.start()) + 1, match)
                for path, source in self.files.items() for match in re.finditer(pattern, source)]

    def count(self, text):
        """How many times the text is in the source."""
        return len(self._places(re.escape(text)))

    def find(self, text):
        """(file, line) of the one place the text is at. Raises SourceTextError when it is at none or at several."""
        places = [(path, line) for path, line, _ in self._places(re.escape(text))]
        if len(places) > 1:
            raise SourceTextError(f"the text is in the source {len(places)} times, not once: {_listed(places)}"
                                  f"\n  \"{_shown(text)}\"")
        if not places:
            raise SourceTextError(f"the text is not in the source of {self}\n  \"{_shown(text)}\""
                                  + self._where_it_stops_matching(text))
        return places[0]

    def search(self, pattern):
        """The one match of a regular expression in the source. Raises SourceTextError on none or several."""
        places = self._places(pattern)
        if len(places) != 1:
            where = ": " + _listed((path, line) for path, line, _ in places) if places else f" in {self}"
            raise SourceTextError(f"the pattern {pattern!r} matches {len(places)} times, not once{where}")
        return places[0][2]

    def scripts(self):
        """Every script of the app as one text: the inline scripts of its pages, and its script files whole."""
        parts = []
        for path, source in self.files.items():
            if path.endswith(".html"):
                page = _InlineScripts()
                page.feed(source)
                parts += page.scripts
            elif path.endswith(".js"):
                parts.append(source)
        return "\n".join(parts)

    def _where_it_stops_matching(self, text):
        """For a text the source does not hold: its longest start that the source holds once, and what follows."""
        held, missing = 0, len(text)
        while missing - held > 1:
            middle = (held + missing) // 2
            if self.count(text[:middle]):
                held = middle
            else:
                missing = middle
        if not held or self.count(text[:held]) != 1:
            return ""
        path, line = self.find(text[:held])
        after = self.files[path].index(text[:held]) + held
        return (f"\n  its first {held} characters are at {path}:{line}; after them the text has"
                f"\n  \"{_shown(text[held:])}\"\n  and the source has"
                f"\n  \"{_shown(self.files[path][after:after + _CHARACTERS_SHOWN])}\"")

    # ----------------------------------------------------------------------------------------------- replacing
    def _replaced(self, replacements):
        """{file: its new text} for the files that change when every (old, new) pair is applied.

        Every old text must be in the source once, and still once when the pairs before it have been applied.
        """
        changed = {}
        for old, new in replacements:
            path, line = self.find(old)
            text = changed.get(path, self.files[path])
            if text.count(old) != 1:
                raise SourceTextError(f"an earlier replacement changed the text at {path}:{line}\n  \"{_shown(old)}\"")
            changed[path] = text.replace(old, new)
        return changed

    def rewrite(self, replacements):
        """Replaces each (old, new) pair in the files of the folder, and writes the hashes its service worker lists
        again. Returns the files it changed, sorted."""
        if not self.folder:
            raise ValueError(f"{self.address} is an address: only the files of a folder can be rewritten")
        changed = self._replaced(replacements)
        for path, text in changed.items():
            (self.folder / path).write_bytes(text.encode("utf-8"))
        write_hashes(self.folder)
        self.files.update(changed)
        self.files[SERVICE_WORKER] = self._read(SERVICE_WORKER)
        return sorted(changed)

    def serve_replaced(self, context, replacements):
        """Makes a Playwright browser context get the app with each (old, new) pair replaced.

        The texts are found before any page opens. The server still answers each request; the body of a file
        that changes is put in place of the one it sent.
        """
        if not self.address:
            raise ValueError(f"{self.folder} is a folder: give the address the app is served at")
        for path, text in self._replaced(replacements).items():
            context.route(self._asks_for(path), _answers_with(text))

    def _asks_for(self, path):
        """Says whether an address is the one of a file of the app, whatever its query."""
        def asks(url):
            asked = urllib.parse.urlsplit(url)._replace(query="", fragment="").geturl()
            return asked == self.address + path or (path == PAGE and asked == self.address)
        return asks

    def copy_to(self, folder):
        """Puts this folder's source files in place of those of another copy of the app, dates included."""
        if not self.folder:
            raise ValueError(f"{self.address} is an address: only the files of a folder can be copied")
        for path in self.files:
            shutil.copy2(self.folder / path, pathlib.Path(folder) / path)
