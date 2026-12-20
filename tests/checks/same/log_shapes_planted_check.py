"""Proof that the log shapes check (D6) finds a difference: four are planted in one copy of the base.

  - a word of the line that opens a visit, which the home server reads;
  - a word of the line of every look, which the tests read;
  - a word of the line that answers an order of the home server;
  - the first words of the line about the photos looked at again, which the home server reads: the rest of that
    line is worded differently from stay to stay, so no stay repeats it whole, and only its parts show the change.

usage: log_shapes_planted_check.py --base APP_DIR --clip FILE [--overlay DIR] [--stays N] [--most-stays N]
                                   [--work DIR]
  --stays, --most-stays  as for log_shapes_check.py
  --work                 where the planted copy is written (default: a temporary folder, removed at the end)

The copy is compared with the base exactly as log_shapes_check.py compares a candidate, so each side spends the
stay as often as that check allows: a planted difference never goes away. It counts as found when the base's line
is reported as gone from the copy and the copy's line as new; the check must report nothing else. Exit status:
0 when the four are found, 1 otherwise, 2 when a stay did not get to its end.
"""
import argparse
import contextlib
import pathlib
import sys
import tempfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "lib"))

from playwright.sync_api import sync_playwright

import home_visit
import log_shapes
from app_source import AppSource
from guarded_chrome import chrome
from planted_together import Planted, copy_with_all, result_line
from served_sides import served

# Each planted text is a piece of a line of the app's source that every stay logs. What it shows is a pair: the
# words of the shapes only the base logs, and those of the shapes only the copy logs. A base before app v110 logs
# in Spanish, a later one in English: the base's own lines are planted.
SPANISH_PLANTED = [
    Planted("a word of the line that opens a visit, which the home server reads",
            "▶ video empieza", "▶ video comienza", shows=("▶ video empieza", "▶ video comienza")),
    Planted("a word of the line of every look, which the tests read",
            "· mira ", "· mirada ", shows=("· mira ", "· mirada ")),
    Planted("a word of the line that answers an order of the home server",
            "Marcas borradas desde Multivista", "Marcas quitadas desde Multivista",
            shows=("Marcas borradas desde Multivista", "Marcas quitadas desde Multivista")),
    Planted("the first words of a line that no stay repeats whole",
            "`fotos revisadas · visita de", "`fotos vistas · visita de",
            shows=("fotos revisadas · ", "fotos vistas · ")),
]
ENGLISH_PLANTED = [
    Planted("a word of the line that opens a visit, which the home server reads",
            "▶ video starts", "▶ video begins", shows=("▶ video starts", "▶ video begins")),
    Planted("a word of the line of every look, which the tests read",
            "} · look ${", "} · view ${", shows=("· look ", "· view ")),
    Planted("a word of the line that answers an order of the home server",
            "Multivista: marks cleared", "Multivista: marks removed",
            shows=("Multivista: marks cleared", "Multivista: marks removed")),
    Planted("the first words of a line that no stay repeats whole",
            "`photos rechecked · visit of", "`photos seen · visit of",
            shows=("photos rechecked · ", "photos seen · ")),
]


def planted_for(base):
    """The planted differences whose texts the base's source holds."""
    return ENGLISH_PLANTED if "▶ video starts" in AppSource(base).scripts() else SPANISH_PLANTED


def explains(item, difference):
    in_base, in_copy = item.shows
    return (in_base if difference["only in"] == "base" else in_copy) in difference["shape"]


def found(item, differences):
    """The base's line is gone from the copy, and the copy's line is new."""
    return {difference["only in"] for difference in differences if explains(item, difference)} == {"base", "candidate"}


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--base", required=True)
    parser.add_argument("--clip", required=True)
    parser.add_argument("--overlay")
    parser.add_argument("--stays", type=int, default=log_shapes.FIRST_STAYS)
    parser.add_argument("--most-stays", type=int, default=log_shapes.MOST_STAYS)
    parser.add_argument("--work")
    options = parser.parse_args()
    if not pathlib.Path(options.clip).is_file():
        parser.error(f"no such clip: {options.clip}")
    planted = planted_for(options.base)

    try:
        with contextlib.ExitStack() as stack:
            work = pathlib.Path(options.work or stack.enter_context(tempfile.TemporaryDirectory(prefix="planted_")))
            copy_dir = copy_with_all(options.base, work / "log_shapes_planted", planted)
            sides = {"base": stack.enter_context(served("base", options.base, options.overlay)),
                     "candidate": stack.enter_context(served("planted copy", copy_dir, options.overlay))}
            browser = stack.enter_context(chrome(stack.enter_context(sync_playwright()),
                                                 home_visit.camera_arguments(options.clip)))
            print(f"log shapes, planted differences: base {sides['base'].app_dir} ({sides['base'].version})")
            shapes = log_shapes.stays_of_both(browser, sides, options.stays, options.most_stays)
    except home_visit.VisitFailed as failure:
        print(f"RESULT: NOT RUN · {failure}")
        return 2

    differences, steady, in_some_stays_only = log_shapes.compare(shapes)
    print(f"shapes steady on both sides: {len(steady)}")
    for difference in differences:
        print(f"    differs: {log_shapes.as_sentence(difference)}")
    for lacking in in_some_stays_only:
        print(f"    not compared: {log_shapes.as_note(lacking, shapes)}")
    passed, line = result_line(planted, differences, found, explains)
    print(line)
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
