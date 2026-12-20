"""Equivalence check D4, the text walk: base and candidate say the same on every screen, in both languages.

Every text node and every label of every tab and dialog, shown or not, as a phone and as a computer, in Spanish
and in English. tests/lib/screen_walk.py is the walk; tests/lib/text_walk.py says what counts as the same.

usage: text_walk_check.py --base APP_DIR --candidate APP_DIR --media DIR [--overlay DIR] [--save FILE]
                          [--allowed FILE]
  --media    the folder with clip.mp4 and bird.png: the video of the seeded visits and a photo of a bird
  --overlay  a folder with files both apps lack in the repository (models), served for both
  --save     writes the differences there as JSON
  --allowed  a JSON list of differences a reviewer accepted, each with its reason (tests/lib/accepted_differences.py):
             listed apart and not counted

Prints a line per screen, the different texts, and a RESULT line. Exit status: 0 when nothing differs, 1 otherwise.
"""
import argparse
import contextlib
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "lib"))

from playwright.sync_api import sync_playwright

import text_walk
from accepted_differences import Accepted, said
from guarded_browser import browser as started_browser
from screen_walk import Media
from served_sides import served

BROWSER = "chrome"
SENTENCES_SHOWN = 40


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--base", required=True)
    parser.add_argument("--candidate", required=True)
    parser.add_argument("--media", required=True)
    parser.add_argument("--overlay")
    parser.add_argument("--save")
    parser.add_argument("--allowed")
    options = parser.parse_args()
    accepted = Accepted.read(options.allowed, "D4")

    with contextlib.ExitStack() as stack:
        sides = {name: stack.enter_context(served(name, folder, options.overlay))
                 for name, folder in (("base", options.base), ("candidate", options.candidate))}
        browser = stack.enter_context(started_browser(stack.enter_context(sync_playwright()), BROWSER))
        print(f"text walk: base {sides['base'].app_dir} ({sides['base'].version}) against candidate "
              f"{sides['candidate'].app_dir} ({sides['candidate'].version})")
        differences = text_walk.compare(browser, BROWSER, sides, Media.in_folder(options.media))

    differences, named = accepted.split(differences, text_walk.one_difference)
    sentences = list(text_walk.by_text(differences))
    for sentence in sentences[:SENTENCES_SHOWN]:
        print(f"    differs: {sentence}")
    if len(sentences) > SENTENCES_SHOWN:
        print(f"    … and {len(sentences) - SENTENCES_SHOWN} more")
    for difference, entry in named[:SENTENCES_SHOWN]:
        print(f"    {said(text_walk.one_difference(difference), entry)}")
    accepted.report()
    if options.save:
        pathlib.Path(options.save).write_text(json.dumps(differences, ensure_ascii=False, indent=1), encoding="utf-8")
    tail = f" · {len(named)} accepted" if named else ""
    print(f"RESULT: FAIL · {len(sentences)} different texts{tail}" if differences
          else f"RESULT: PASS · no difference{tail}")
    return 1 if differences else 0


if __name__ == "__main__":
    sys.exit(main())
