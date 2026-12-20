"""Equivalence check D5, the computed style: every element looks the same in base and candidate.

The computed style of every element, on every tab and dialog, at the 15 sizes of the layout check, in the light
and the dark theme, in three browsers. tests/lib/screen_walk.py is the walk; tests/lib/computed_style.py says
what counts as the same.

usage: computed_style_check.py --base APP_DIR --candidate APP_DIR --media DIR [--overlay DIR]
                               [--browsers chrome,webkit,firefox] [--save FILE] [--allowed FILE]
  --media     the folder with clip.mp4 and bird.png: the video of the seeded visits and a photo of a bird
  --overlay   a folder with files both apps lack in the repository (models), served for both
  --browsers  the browsers, one after another (default: the three)
  --save      writes the differences there as JSON
  --allowed   a JSON list of differences a reviewer accepted, each with its reason (tests/lib/accepted_differences.py):
              listed apart and not counted

Prints a line per screen, the elements and properties that differ, and a RESULT line. Exit status: 0 when
nothing differs, 1 otherwise.
"""
import argparse
import contextlib
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "lib"))

from playwright.sync_api import sync_playwright

import computed_style
from accepted_differences import Accepted, said
from guarded_browser import BROWSERS
from screen_walk import Media
from served_sides import served

SENTENCES_SHOWN = 40


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--base", required=True)
    parser.add_argument("--candidate", required=True)
    parser.add_argument("--media", required=True)
    parser.add_argument("--overlay")
    parser.add_argument("--browsers", default=",".join(BROWSERS))
    parser.add_argument("--save")
    parser.add_argument("--allowed")
    options = parser.parse_args()
    accepted = Accepted.read(options.allowed, "D5")

    with contextlib.ExitStack() as stack:
        sides = {name: stack.enter_context(served(name, folder, options.overlay))
                 for name, folder in (("base", options.base), ("candidate", options.candidate))}
        playwright = stack.enter_context(sync_playwright())
        print(f"computed style: base {sides['base'].app_dir} ({sides['base'].version}) against candidate "
              f"{sides['candidate'].app_dir} ({sides['candidate'].version})")
        differences = computed_style.compare(playwright, options.browsers.split(","), sides,
                                             Media.in_folder(options.media))

    differences, named = accepted.split(differences, computed_style.one_difference)
    sentences = list(computed_style.by_element_and_property(differences))
    for sentence in sentences[:SENTENCES_SHOWN]:
        print(f"    differs: {sentence}")
    if len(sentences) > SENTENCES_SHOWN:
        print(f"    … and {len(sentences) - SENTENCES_SHOWN} more")
    for difference, entry in named[:SENTENCES_SHOWN]:
        print(f"    {said(computed_style.one_difference(difference), entry)}")
    accepted.report()
    if options.save:
        pathlib.Path(options.save).write_text(json.dumps(differences, ensure_ascii=False, indent=1), encoding="utf-8")
    tail = f" · {len(named)} accepted" if named else ""
    print(f"RESULT: FAIL · {len(differences)} differences, of {len(sentences)} elements and properties{tail}"
          if differences else f"RESULT: PASS · no difference{tail}")
    return 1 if differences else 0


if __name__ == "__main__":
    sys.exit(main())
