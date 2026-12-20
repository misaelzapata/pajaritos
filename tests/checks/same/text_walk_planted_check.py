"""Proof that the text walk (D4) finds a difference: five are planted in one copy of the base.

  - a text of a tab, written in the page;
  - a label, written in the page;
  - the English of a text;
  - a text the script writes into a dialog;
  - a text that is no longer shown.

usage: text_walk_planted_check.py --base APP_DIR --media DIR [--overlay DIR] [--work DIR]
  --work  where the planted copy is written (default: a temporary folder, removed at the end)

The copy is compared with the base exactly as text_walk_check.py compares a candidate. A planted difference
counts as found when the check reports its texts, in the languages it shows in; the check must report nothing
else. Exit status: 0 when all five are found, 1 otherwise.
"""
import argparse
import contextlib
import pathlib
import sys
import tempfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "lib"))

from playwright.sync_api import sync_playwright

import text_walk
from guarded_browser import browser as started_browser
from planted_together import Planted, copy_with_all, result_line
from screen_walk import Media
from served_sides import served

BROWSER = "chrome"

# For each: (language, text in the base, text in the copy) of everything the check must report because of it.
# A Spanish text that changes in the page no longer has an English text, so the English page shows it as it is.
# The texts are the app's own, as its source holds them.
LAST_STEP_OF_THE_TOUR = ("Si aparece una persona, no {verb}. Las fotos y los videos quedan en tu aparato: "
                         "no se suben a internet.")
LAST_STEP_IN_ENGLISH = ("If a person shows up, it doesn\u2019t record. Photos and videos stay on your device: "
                        "they\u2019re never uploaded to the internet.")
TIP_UNDER_THE_CAMERA = "Dejalo quieto, enchufado y con la pantalla siempre prendida."
TIP_IN_ENGLISH = "Keep it still, plugged in, and with the screen always on."
PLANTED = [
    Planted("a text of a tab, written in the page", ">Guardar los videos</h3>", ">Guardar videos</h3>",
            shows={("es", "Guardar los videos", "Guardar videos"), ("en", "Saving videos", "Guardar videos")}),
    Planted("a label, written in the page", 'aria-label="Pantalla completa"', 'aria-label="Pantalla entera"',
            shows={("es", "Pantalla completa", "Pantalla entera"), ("en", "Full screen", "Pantalla entera")}),
    Planted("the English of a text", "'Visitas': 'Visits'", "'Visitas': 'Visitors'",
            shows={("en", "Visits", "Visitors")}),
    Planted("a text the script writes into a dialog",
            "{el: null, texto: 'Si aparece una persona, no graba.",
            "{el: null, texto: 'Si aparece una persona, no filma.",
            shows={("es", LAST_STEP_OF_THE_TOUR.format(verb="graba"), LAST_STEP_OF_THE_TOUR.format(verb="filma")),
                   ("en", LAST_STEP_IN_ENGLISH, LAST_STEP_OF_THE_TOUR.format(verb="filma"))}),
    Planted("a text that is no longer shown", '<div class="consejos">', '<div class="consejos" hidden>',
            shows={(language, f"{tip} (shown)", f"{tip} (not shown)")
                   for language, tip in (("es", TIP_UNDER_THE_CAMERA), ("en", TIP_IN_ENGLISH))}),
]


def as_shown(difference):
    return (difference["language"], difference["base"], difference["candidate"])


def found(item, differences):
    return item.shows <= {as_shown(difference) for difference in differences}


def explains(item, difference):
    return as_shown(difference) in item.shows


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--base", required=True)
    parser.add_argument("--media", required=True)
    parser.add_argument("--overlay")
    parser.add_argument("--work")
    options = parser.parse_args()

    with contextlib.ExitStack() as stack:
        work = pathlib.Path(options.work or stack.enter_context(tempfile.TemporaryDirectory(prefix="planted_")))
        copy_dir = copy_with_all(options.base, work / "text_walk_planted", PLANTED)
        sides = {"base": stack.enter_context(served("base", options.base, options.overlay)),
                 "candidate": stack.enter_context(served("planted copy", copy_dir, options.overlay))}
        browser = stack.enter_context(started_browser(stack.enter_context(sync_playwright()), BROWSER))
        print(f"text walk, planted differences: base {sides['base'].app_dir} ({sides['base'].version})")
        differences = text_walk.compare(browser, BROWSER, sides, Media.in_folder(options.media))

    for sentence in text_walk.by_text(differences):
        print(f"    differs: {sentence}")
    passed, line = result_line(PLANTED, differences, found, explains)
    print(line)
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
