"""Equivalence check D3, the formats by shape: base and candidate store and send the same names.

Each app spends the same scripted stay at home (tests/lib/home_visit.py) against a stand-in for the home server
that answers with marked spots, orders and a guard-off time. What each stored and sent is compared by shape, and
what the answers left behind is compared as it is. tests/lib/formats.py says what counts as the same.

A place where the two stays differ in a way two stays of the base also differ (a name one side lacks, a value
one side left empty, a name one side wrote only sometimes, other words) is a difference, unless
formats_varying_places.json, beside this file, names it: that list was measured by comparing stays of the base
with each other. Only the places it names are reported as not compared.

usage: formats_check.py --base APP_DIR --candidate APP_DIR --clip FILE [--overlay DIR] [--save FILE]
                        [--allowed FILE]
  --clip     the camera's picture: a .y4m clip of a feeder, ten seconds of empty yard and then a bird for eight
  --overlay  a folder with files both apps lack in the repository (models), served for both
  --save     writes what both stays left behind there as JSON
  --allowed  a JSON list of differences a reviewer accepted, each with its reason (tests/lib/accepted_differences.py):
             listed apart and not counted

Prints the requests each side made, the differences, what could not be compared, and a RESULT line. Exit
status: 0 when nothing differs, 1 otherwise, 2 when a stay did not get to its end.
"""
import argparse
import contextlib
import dataclasses
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "lib"))

from playwright.sync_api import sync_playwright

import formats
import home_visit
from accepted_differences import Accepted, said
from guarded_chrome import chrome
from served_sides import served

VARYING_PLACES = pathlib.Path(__file__).resolve().with_name("formats_varying_places.json")


def print_stay(side, described):
    """What one side requested and which Blobs it stored, with their sizes: for a person, not compared."""
    seen = ", ".join(f"{request} ×{count}" for request, count in sorted(described.requests_seen.items()))
    print(f"  the {side.name} made: {seen}")
    for where, kind, size in described.blobs:
        print(f"  the {side.name} stored a Blob of {size} bytes ({kind or 'no type'}) in {where}")


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--base", required=True)
    parser.add_argument("--candidate", required=True)
    parser.add_argument("--clip", required=True)
    parser.add_argument("--overlay")
    parser.add_argument("--save")
    parser.add_argument("--allowed")
    options = parser.parse_args()
    if not pathlib.Path(options.clip).is_file():
        parser.error(f"no such clip: {options.clip}")
    accepted = Accepted.read(options.allowed, "D3")
    varying = formats.varying_places(VARYING_PLACES)

    described = {}
    try:
        with contextlib.ExitStack() as stack:
            sides = [stack.enter_context(served(name, folder, options.overlay))
                     for name, folder in (("base", options.base), ("candidate", options.candidate))]
            browser = stack.enter_context(chrome(stack.enter_context(sync_playwright()),
                                                 home_visit.camera_arguments(options.clip)))
            print(f"formats: base {sides[0].app_dir} ({sides[0].version}) "
                  f"against candidate {sides[1].app_dir} ({sides[1].version})")
            for side in sides:
                print(f"  the {side.name} spends its stay at home", flush=True)
                described[side.name] = formats.record(browser, side)
                print_stay(side, described[side.name])
    except home_visit.VisitFailed as failure:
        print(f"RESULT: NOT RUN · {failure}")
        return 2

    if options.save:
        saved = {name: dataclasses.asdict(one.stay) for name, one in described.items()}
        pathlib.Path(options.save).write_text(json.dumps(saved, ensure_ascii=False, indent=1), encoding="utf-8")
    differences, not_compared = formats.compare(described["base"], described["candidate"],
                                                formats.app_source(options.base),
                                                formats.app_source(options.candidate), varying)
    differences, named = accepted.split(differences)
    places = len(described["base"].shapes.kinds)
    print(f"places compared by shape: {places} on the base; compared as they are: {len(described['base'].exact)}")
    for difference in differences:
        print(f"    differs: {difference}")
    for note in not_compared:
        print(f"    not compared: {note}")
    for sentence, entry in named:
        print(f"    {said(sentence, entry)}")
    accepted.report()
    tail = f" · {len(not_compared)} not compared" if not_compared else ""
    tail += f" · {len(named)} accepted" if named else ""
    verdict = f"FAIL · {len(differences)} differences" if differences else "PASS · no difference"
    print(f"RESULT: {verdict}{tail}")
    return 1 if differences else 0


if __name__ == "__main__":
    sys.exit(main())
