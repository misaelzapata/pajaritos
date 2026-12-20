"""Proof that the computed style check (D5) finds a difference: five are planted in one copy of the base.

  - two rules in the other order, which decides at narrow widths;
  - a colour of the dark theme of the device;
  - a colour of the dark theme chosen in the app;
  - a declaration lost in the rule of the button while the app is watching;
  - the rule that lays out an open dialog.

usage: computed_style_planted_check.py --base APP_DIR --media DIR [--overlay DIR] [--browsers chrome] [--work DIR]
  --browsers  the browsers (default: chrome, the one where the walk can watch)
  --work      where the planted copy is written (default: a temporary folder, removed at the end)

The copy is compared with the base exactly as computed_style_check.py compares a candidate. Each planted
difference changes the style in some looks or screens only. It counts as found when the check reports its
property with the two values there; and the check must report nothing in a look and screen where nothing was
planted. Exit status: 0 when all five are found, 1 otherwise.
"""
import argparse
import contextlib
import dataclasses
import pathlib
import sys
import tempfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "lib"))

from playwright.sync_api import sync_playwright

import computed_style
from planted_together import Planted, copy_with_all, result_line
from screen_walk import Media
from served_sides import served


@dataclasses.dataclass(frozen=True)
class Shows:
    """A property with its value in the base and in the copy, and where(difference): the looks and screens it
    shows in."""

    name: str
    base: str
    candidate: str
    where: object


def narrow(difference):
    return difference["width"] is not None and difference["width"] <= 360


def dark_device(difference):
    return difference["theme"] == "dark" and not difference["chosen in app"]


def dark_chosen_in_app(difference):
    return difference["theme"] == "dark" and difference["chosen in app"]


def watching(difference):
    return difference["screen"] in ("watching", "photo, while watching")


def dialog_open(difference):
    return difference["screen"] in ("welcome", "visit video", "visit photo", "summary", "what is new")


BUTTONS_OF_THE_WELCOME = ".tutoHoja .acc button{white-space:nowrap;padding:0 10px;font-size:16px}"
THE_SAME_WHEN_NARROW = ("@media (max-width:360px){.tutoHoja .acc{gap:8px;flex-wrap:wrap}"
                        ".tutoHoja .acc button{flex:1 1 100%;font-size:15px;padding:4px 8px}}")
# The licenses page has the two rules of the dark theme too, with fewer colours: these are the app's.
REST_OF_THE_APPS_OWN_RULE = ";--panel:#1b1b1b;--panel2:"

PLANTED = [
    Planted("two rules in the other order, which decides at narrow widths",
            BUTTONS_OF_THE_WELCOME + "\n" + THE_SAME_WHEN_NARROW, THE_SAME_WHEN_NARROW + "\n" + BUTTONS_OF_THE_WELCOME,
            shows=Shows("font-size", "15px", "16px", narrow)),
    Planted("a colour of the dark theme of the device",
            ':root:not([data-tema="claro"]){--bg:#0d0d0d' + REST_OF_THE_APPS_OWN_RULE,
            ':root:not([data-tema="claro"]){--bg:#0d0d0e' + REST_OF_THE_APPS_OWN_RULE,
            shows=Shows("background-color", "rgb(13, 13, 13)", "rgb(13, 13, 14)", dark_device)),
    Planted("a colour of the dark theme chosen in the app",
            ':root[data-tema="oscuro"]{--bg:#0d0d0d' + REST_OF_THE_APPS_OWN_RULE,
            ':root[data-tema="oscuro"]{--bg:#0d0d0f' + REST_OF_THE_APPS_OWN_RULE,
            shows=Shows("background-color", "rgb(13, 13, 13)", "rgb(13, 13, 15)", dark_chosen_in_app)),
    Planted("a declaration lost in the rule of the button while the app is watching",
            "#go.on{background:var(--rec);color:var(--recInk)}", "#go.on{color:var(--recInk)}",
            shows=Shows("background-color", "rgb(199, 53, 61)", "rgb(35, 122, 70)", watching)),
    Planted("the rule that lays out an open dialog",
            ".modal.on{display:flex}", ".modal.on{display:grid}",
            shows=Shows("display", "flex", "grid", dialog_open)),
]


def found(item, differences):
    shows = item.shows
    return any(d["property"] == shows.name and d["base"] == shows.base and d["candidate"] == shows.candidate
               and shows.where(d) for d in differences)


def explains(item, difference):
    return item.shows.where(difference)


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--base", required=True)
    parser.add_argument("--media", required=True)
    parser.add_argument("--overlay")
    parser.add_argument("--browsers", default="chrome")
    parser.add_argument("--work")
    options = parser.parse_args()

    with contextlib.ExitStack() as stack:
        work = pathlib.Path(options.work or stack.enter_context(tempfile.TemporaryDirectory(prefix="planted_")))
        copy_dir = copy_with_all(options.base, work / "computed_style_planted", PLANTED)
        sides = {"base": stack.enter_context(served("base", options.base, options.overlay)),
                 "candidate": stack.enter_context(served("planted copy", copy_dir, options.overlay))}
        playwright = stack.enter_context(sync_playwright())
        print(f"computed style, planted differences: base {sides['base'].app_dir} ({sides['base'].version})")
        differences = computed_style.compare(playwright, options.browsers.split(","), sides,
                                             Media.in_folder(options.media))

    for sentence in list(computed_style.by_element_and_property(differences))[:60]:
        print(f"    differs: {sentence}")
    passed, line = result_line(PLANTED, differences, found, explains)
    print(line)
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
