"""Equivalence check D6, the log shapes: base and candidate log the same lines during a scripted stay at home.

Every line the app sends to the home server during the stay of tests/lib/home_visit.py (the one the formats check
uses), with every number masked. tests/lib/log_shapes.py says what counts as the same.

usage: log_shapes_check.py --base APP_DIR --candidate APP_DIR --clip FILE [--overlay DIR] [--stays N]
                           [--most-stays N] [--save FILE] [--allowed FILE]
  --clip        the camera's picture: a .y4m clip of a feeder, ten seconds of empty yard and then a bird for eight
  --overlay     a folder with files both apps lack in the repository (models), served for both
  --stays       how many times each side spends the stay before the shapes are compared (default 2)
  --most-stays  how many times at most, while a shape is on one side only (default 5)
  --save        writes the shapes of every stay and the comparison there as JSON
  --allowed     a JSON list of differences a reviewer accepted, each with its reason
                (tests/lib/accepted_differences.py): listed apart and not counted

Prints the differences, the lines that were not compared, and a RESULT line. Exit status: 0 when nothing differs,
1 otherwise, 2 when a stay did not get to its end.
"""
import argparse
import contextlib
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "lib"))

from playwright.sync_api import sync_playwright

import home_visit
import log_shapes
from accepted_differences import Accepted, said
from guarded_chrome import chrome
from served_sides import served


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--base", required=True)
    parser.add_argument("--candidate", required=True)
    parser.add_argument("--clip", required=True)
    parser.add_argument("--overlay")
    parser.add_argument("--stays", type=int, default=log_shapes.FIRST_STAYS)
    parser.add_argument("--most-stays", type=int, default=log_shapes.MOST_STAYS)
    parser.add_argument("--save")
    parser.add_argument("--allowed")
    options = parser.parse_args()
    accepted = Accepted.read(options.allowed, "D6")
    if not pathlib.Path(options.clip).is_file():
        parser.error(f"no such clip: {options.clip}")

    try:
        with contextlib.ExitStack() as stack:
            sides = {name: stack.enter_context(served(name, folder, options.overlay))
                     for name, folder in (("base", options.base), ("candidate", options.candidate))}
            browser = stack.enter_context(chrome(stack.enter_context(sync_playwright()),
                                                 home_visit.camera_arguments(options.clip)))
            print(f"log shapes: base {sides['base'].app_dir} ({sides['base'].version}) against candidate "
                  f"{sides['candidate'].app_dir} ({sides['candidate'].version})")
            shapes = log_shapes.stays_of_both(browser, sides, options.stays, options.most_stays)
    except home_visit.VisitFailed as failure:
        print(f"RESULT: NOT RUN · {failure}")
        return 2

    differences, steady, in_some_stays_only = log_shapes.compare(shapes)
    differences, named = accepted.split(differences, log_shapes.as_sentence)
    print(f"shapes steady on both sides: {len(steady)}")
    for difference in differences:
        print(f"    differs: {log_shapes.as_sentence(difference)}")
    for lacking in in_some_stays_only:
        print(f"    not compared: {log_shapes.as_note(lacking, shapes)}")
    for difference, entry in named:
        print(f"    {said(log_shapes.as_sentence(difference), entry)}")
    accepted.report()
    if options.save:
        saved = {"stays": {name: [sorted(stay) for stay in stays] for name, stays in shapes.items()},
                 "differences": differences, "steady on both sides": steady, "in some stays only": in_some_stays_only}
        pathlib.Path(options.save).write_text(json.dumps(saved, ensure_ascii=False, indent=1), encoding="utf-8")
    tail = f" · {len(in_some_stays_only)} not compared" if in_some_stays_only else ""
    tail += f" · {len(named)} accepted" if named else ""
    verdict = f"FAIL · {len(differences)} differences" if differences else "PASS · no difference"
    print(f"RESULT: {verdict}{tail}")
    return 1 if differences else 0


if __name__ == "__main__":
    sys.exit(main())
