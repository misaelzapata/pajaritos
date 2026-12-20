"""The SHA-256 that a service worker lists for each file of its version, written again for a copy of the app.

A check that changes a copy of the app (a planted difference, a raised version, a stamped release) leaves a list
whose hashes are the original's, and a phone refuses to save that version. Writing the hashes again makes the copy
what tools/bump_version.mjs makes of a folder: tests/unit/offline_list_check.py holds the two to the same bytes.

Rules: only a service worker that lists [path, SHA-256] pairs is changed; an older one, with paths alone, is left as
       it is. A listed file the folder does not hold keeps its hash, as the tool does for the optional Argentine
       model. The page is listed twice, as "./" and as "index.html".
"""
import hashlib
import pathlib
import re

SERVICE_WORKER = "sw.js"
PAGE = "index.html"
_PAIR = re.compile(r'(\[\s*")([^"]+)(",\s*")([0-9a-f]{64})("\])')


def saved_paths(folder):
    """The paths of the files a version saves for offline use, as the app names them ("./" is the page): the CORE list,
    and the legacy ARGENTINA list on releases that installed it automatically. None for a service worker that lists paths
    alone (before the update rule)."""
    folder = pathlib.Path(folder)
    text = (folder / SERVICE_WORKER).read_text(encoding="utf-8")
    lists = {name: _PAIR.findall(text[text.index(f"const {name} = ["):].split("];", 1)[0])
             for name in ("CORE", "ARGENTINA") if f"const {name} = [" in text}
    if not lists.get("CORE"):
        return None
    with_model = "const REGIONAL = [" not in text and (folder / "models" / "birds_ar.json").is_file()
    return [match[1] for name, matches in lists.items() if name == "CORE" or with_model for match in matches]


def write_hashes(folder):
    """Writes the SHA-256 of every listed file of an app folder into its service worker. Returns how many it wrote."""
    folder = pathlib.Path(folder)
    worker = folder / SERVICE_WORKER
    text = worker.read_text(encoding="utf-8")
    written = 0

    def hashed(match):
        nonlocal written
        file = folder / (PAGE if match[2] == "./" else match[2])
        if not file.is_file():
            return match[0]
        written += 1
        return match[1] + match[2] + match[3] + hashlib.sha256(file.read_bytes()).hexdigest() + match[5]

    new_text = _PAIR.sub(hashed, text)
    if new_text != text:
        worker.write_text(new_text, encoding="utf-8")
    return written
