"""tests/lib/offline_list.py writes the hashes of a copy of the app as tools/bump_version.mjs writes them, and a
copy rewritten by a check (app_source.py) or made as a release (releases.py) lists its own bytes.

usage: offline_list_check.py
Prints a line per thing checked and a RESULT line. Exit status: 0 when all hold, 1 otherwise. It needs Node for the
tool it compares with.
"""
import hashlib
import pathlib
import shutil
import subprocess
import sys
import tempfile
import time

REPOSITORY = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPOSITORY / "tests" / "lib"))

from app_source import AppSource
from offline_list import write_hashes
from releases import make_release

BUMP = REPOSITORY / "tools" / "bump_version.mjs"
ZEROS = "0" * 64
LISTED = ["icon.png", "finder.js", "manifest.json"]


def small_app(folder, pairs=True):
    """An app whose service worker lists every file with a hash of zeros, or with paths alone (pairs=False)."""
    folder.mkdir(parents=True)
    (folder / "index.html").write_text('<!doctype html><html lang="es" data-version="v7"><script>let page;</script>\n',
                                       encoding="utf-8")
    for name in LISTED:
        (folder / name).write_text(f"// {name}\n", encoding="utf-8")
    entry = (lambda name: f'  ["{name}", "{ZEROS}"],') if pairs else (lambda name: f'  "{name}",')
    (folder / "sw.js").write_text("\n".join([
        "const VERSION = 'pajaritos-v7';", "const CORE = [", *map(entry, ["./", "index.html", *LISTED]), "];",
        "const ARGENTINA = [", entry("models/birds_ar.onnx"), "];", ""]), encoding="utf-8")
    return folder


def listed_hash(folder, name):
    text = (folder / "sw.js").read_text(encoding="utf-8")
    return text.split(f'["{name}", "', 1)[1][:64]


def sha256(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def main():
    held = []
    with tempfile.TemporaryDirectory(prefix="offline_list_") as work:
        work = pathlib.Path(work)
        python_copy, tool_copy = small_app(work / "python"), small_app(work / "tool")
        written = write_hashes(python_copy)
        tool = subprocess.run(["node", str(BUMP), str(tool_copy)], capture_output=True, text=True, check=False)
        held.append(("the tool writes the hashes of the small app", tool.returncode == 0))
        held.append(("this module writes the same bytes as tools/bump_version.mjs",
                     (python_copy / "sw.js").read_bytes() == (tool_copy / "sw.js").read_bytes()))
        held.append(("the page is listed with its own hash twice, and a file the folder lacks keeps its hash",
                     written == 5 and listed_hash(python_copy, "./") == listed_hash(python_copy, "index.html")
                     == sha256(python_copy / "index.html")
                     and listed_hash(python_copy, "models/birds_ar.onnx") == ZEROS))

        older = small_app(work / "older", pairs=False)
        before = (older / "sw.js").read_bytes()
        held.append(("a service worker that lists paths alone is left as it is",
                     write_hashes(older) == 0 and (older / "sw.js").read_bytes() == before))

        planted = work / "planted"
        shutil.copytree(python_copy, planted)
        AppSource(planted).rewrite([("let page;", "let page = 'planted';")])
        held.append(("a copy rewritten by a check lists the bytes of its new page",
                     listed_hash(planted, "index.html") == sha256(planted / "index.html")
                     != listed_hash(python_copy, "index.html")))

        now = int(time.time())
        stamped = make_release("stamped", python_copy, work / "releases", now, stamped=True)
        raised = make_release("raised", python_copy, work / "releases", now, version="v8")
        held.append(("a stamped release and a raised one each list their own bytes",
                     all(listed_hash(release.folder, name) == release.digests[name]
                         for release in (stamped, raised) for name in ("index.html", "finder.js"))
                     and listed_hash(stamped.folder, "finder.js") != listed_hash(raised.folder, "finder.js")))

    for name, holds in held:
        print(f"{'ok  ' if holds else 'FAIL'} {name}")
    failed = [name for name, holds in held if not holds]
    print(f"RESULT: {'FAIL' if failed else 'PASS'} · {len(held) - len(failed)} of {len(held)} hold")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
