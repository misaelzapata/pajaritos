"""Measures where two stays of the same app differ, for the list of places where the base varies (D3).

Every ordered pair of the given stays is compared as formats_check.py compares a base and a candidate, with no
list held to it; each doubt that comes up (value_shapes.py: a name one stay lacks, a value one stay left empty, a
name one stay wrote only sometimes, other words) is counted by its place and its way of varying. Run on stays of
the base against itself, what comes up is how the base varies, and goes in formats_varying_places.json.

usage: formats_varying_measure.py --app APP_DIR --label TEXT [--into FILE] SAVED [SAVED ...]
  --app    the app the stays are of: its source decides which names it can write
  --label  how this measurement is named in the list, for example "v106, 4 stays of 2026-12-04"
  --into   a list to add the measurement to: a place already there gets this measurement beside the others, a
           new place is added. Without it the measurement is printed
  SAVED    files written by formats_check.py --save; each holds two stays, both of the app when it ran against
           itself

Prints each place with how many pairs it came up in. Exit status: 0.
"""
import argparse
import collections
import itertools
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "lib"))

import formats
import home_visit
from served_sides import Side, app_version


def stays_in(saved_files):
    """Every stay the files hold, named by its file and side."""
    for saved in saved_files:
        both = json.loads(pathlib.Path(saved).read_text(encoding="utf-8"))
        for name, stay in both.items():
            yield f"{pathlib.Path(saved).name}:{name}", home_visit.Stay(**stay)


def measure(app_dir, saved_files):
    """{(place, way of varying): how many ordered pairs it came up in}, and how many pairs there were."""
    side = Side("saved", pathlib.Path(app_dir), None, app_version(app_dir))
    source = formats.app_source(app_dir)
    described = [formats.describe(side, stay) for _name, stay in stays_in(saved_files)]
    counted, pairs = collections.Counter(), 0
    for first, second in itertools.permutations(described, 2):
        pairs += 1
        _differences, doubts = formats.doubts_between(first, second, source, source)
        counted.update({(doubt.place, doubt.how) for doubt in doubts})
    return counted, pairs, len(described)


def added_to(listed, counted, pairs, stays, label):
    """The list with this measurement added: each place it names notes it, in place order."""
    noted = f"{label}: in {{}} of {pairs} ordered pairs of {stays} stays"
    entries = {(entry["place"], entry["how"]): entry for entry in listed.get("places", [])}
    for (place, how), times in counted.items():
        entry = entries.setdefault((place, how), {"place": place, "how": how, "seen": ""})
        entry["seen"] = "; ".join(filter(None, [entry["seen"], noted.format(times)]))
    listed["places"] = sorted(entries.values(), key=lambda entry: (entry["place"], entry["how"]))
    listed.setdefault("measured", []).append(f"{label}: {stays} stays, {pairs} ordered pairs")
    return listed


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--app", required=True)
    parser.add_argument("--label", required=True)
    parser.add_argument("--into")
    parser.add_argument("saved", nargs="+")
    options = parser.parse_args()

    counted, pairs, stays = measure(options.app, options.saved)
    for (place, how), times in sorted(counted.items()):
        print(f"{times:3} of {pairs} pairs · {how:9} · {place}")
    if options.into:
        target = pathlib.Path(options.into)
        listed = json.loads(target.read_text(encoding="utf-8")) if target.is_file() else {}
        text = json.dumps(added_to(listed, counted, pairs, stays, options.label), ensure_ascii=False, indent=1)
        target.write_text(text + "\n", encoding="utf-8")
        print(f"added to {target}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
