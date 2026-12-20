"""Proof that the formats check (D3) finds a difference: eight are planted in copies of the base, one each.

  - an inner name of the freeze figures renamed (`maxMs`): the home server reads the names inside that JSON, and
    a name it does not find counts as zero without an error. The new name is `max`, a word the base's source
    writes in many places while the copy's source still writes the old one: neither source gives the rename
    away, only that one name stands where the other stood;
  - a word of an order renamed on the phone's side (`olvidar`): the order is never carried out, and one renamed
    the other way round would run again for every order the home server ever kept;
  - a value of the freeze figures' `fuente` changed (`mp4`);
  - a log line sent as JSON in the body of its request: no request of the base carries JSON there, so this is
    the one way to show that a body is opened like a parameter;
  - a parameter of the visit's upload renamed (`cuantos`), to a word the base's source writes too;
  - a field of the stored visit dropped (`giroBien`): the copy's source still writes the name elsewhere, so only
    the rule that a place the base writes every time must be there finds it;
  - a parameter of the visit's upload dropped (`giro`);
  - a request never made (the picture with the finder's boxes, `_shot`).

usage: formats_planted_check.py --base APP_DIR --clip FILE [--overlay DIR] [--work DIR]
  --clip  the camera's picture, as for formats_check.py
  --work  where the planted copies are written (default: a temporary folder, removed at the end)

Each copy spends the same stay as the base and is compared with it exactly as formats_check.py compares a
candidate, with the same list of places where the base varies. A planted difference counts as found when the
check names every place it shows in. Exit status: 0 when all eight are found, 1 otherwise, 2 when a stay did not
get to its end.
"""
import argparse
import contextlib
import dataclasses
import pathlib
import sys
import tempfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "lib"))

from playwright.sync_api import sync_playwright

import formats
import home_visit
from guarded_chrome import chrome
from planted_app import Plant, planted_copy
from served_sides import served

VARYING_PLACES = pathlib.Path(__file__).resolve().with_name("formats_varying_places.json")


@dataclasses.dataclass(frozen=True)
class Expectation:
    """A planted difference and the places the check must name it in (a piece of each sentence)."""

    plant: Plant
    says: tuple


EXPECTATIONS = [
    Expectation(
        Plant("an inner name of the freeze figures renamed", (
            ("maxMs: Math.round(Math.max(0, ...huecos.map(h => h[1]))),",
             "max: Math.round(Math.max(0, ...huecos.map(h => h[1]))),"),)),
        says=("POST _video ?cong (JSON): .maxMs in the base every time",
              "store clips, record <number>.congelado: .maxMs in the base every time",
              "store kv, record cambio:<number>.congelado: .maxMs in the base every time")),
    Expectation(
        Plant("the word of the order to forget the marked spots renamed on the phone", (
            ("if (nueva('olvidar') && anotar('olvidar')) {", "if (nueva('forget') && anotar('forget')) {"),)),
        says=("localStorage 'pajaritos-ordenes' (JSON).olvidar (number): not in the candidate",
              "orders noted as carried out: base",
              "marked spots: base")),
    Expectation(
        Plant("a value of the freeze figures' source changed", (
            ("fuente = 'mp4'; const t = tm.t, d = [];", "fuente = 'mp4file'; const t = tm.t, d = [];"),)),
        says=("POST _video ?cong (JSON).fuente: words of the base ['mp4'], of the candidate ['mp4file']",
              "store clips, record <number>.congelado.fuente: words of the base ['mp4'], "
              "of the candidate ['mp4file']")),
    Expectation(
        Plant("a log line sent as JSON in the body", (
            ("body: hora24(Date.now()) + ' ' + msg, keepalive: true",
             "body: JSON.stringify({line: hora24(Date.now()) + ' ' + msg}), keepalive: true"),)),
        says=("POST _diag body: base text, candidate object",)),
    Expectation(
        Plant("a parameter of the visit's upload renamed", (
            ("hora: hora24(c.fecha), giro: c.giro || 0, cuantos: c.maxAves || 1, cong:",
             "hora: hora24(c.fecha), giro: c.giro || 0, count: c.maxAves || 1, cong:"),)),
        says=("POST _video: ?cuantos in the base every time",)),
    Expectation(
        Plant("a field of the stored visit dropped", (
            ("caja: k.caja || null, giro: k.giro || 0, giroBien: true,", "caja: k.caja || null, giro: k.giro || 0,"),)),
        says=("store clips, record <number>.giroBien (boolean): in the base",
              "store kv, record cambio:<number>.giroBien (boolean): in the base")),
    Expectation(
        Plant("a parameter of the visit's upload dropped", (
            ("hora: hora24(c.fecha), giro: c.giro || 0, cuantos: c.maxAves || 1,",
             "hora: hora24(c.fecha), cuantos: c.maxAves || 1,"),)),
        says=("POST _video ?giro (number as text): in the base",)),
    Expectation(
        Plant("a request never made", (
            ("setTimeout(() => c.toBlob(b => { try { diagLlego(fetch('_shot?v=' + VERSION_PAGINA",
             "if (0) setTimeout(() => c.toBlob(b => { try { diagLlego(fetch('_shot?v=' + VERSION_PAGINA"),)),
        says=("POST _shot (request): in the base",)),
]


def find_planted(expectation, differences, not_compared):
    """Prints how one planted difference was reported. Returns True when every expected place was named."""
    print(f"planted: {expectation.plant.name}")
    found = True
    for piece in expectation.says:
        named = [difference for difference in differences if piece in difference]
        print(f"    {'found' if named else 'NOT FOUND'}: {named[0][:300] if named else piece}")
        found = found and bool(named)
    others = [difference for difference in differences if not any(piece in difference for piece in expectation.says)]
    for difference in others:
        print(f"    also differs: {difference[:300]}")
    for note in not_compared:
        print(f"    not compared: {note[:300]}")
    return found


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--base", required=True)
    parser.add_argument("--clip", required=True)
    parser.add_argument("--overlay")
    parser.add_argument("--work")
    options = parser.parse_args()
    if not pathlib.Path(options.clip).is_file():
        parser.error(f"no such clip: {options.clip}")

    found = []
    varying = formats.varying_places(VARYING_PLACES)
    try:
        with contextlib.ExitStack() as stack:
            work = pathlib.Path(options.work or stack.enter_context(tempfile.TemporaryDirectory(prefix="planted_")))
            base = stack.enter_context(served("base", options.base, options.overlay))
            browser = stack.enter_context(chrome(stack.enter_context(sync_playwright()),
                                                 home_visit.camera_arguments(options.clip)))
            print(f"formats, planted differences: base {base.app_dir} ({base.version})")
            print("  the base spends its stay at home", flush=True)
            base_formats, base_source = formats.record(browser, base), formats.app_source(base.app_dir)
            for number, expectation in enumerate(EXPECTATIONS, 1):
                copy_dir = planted_copy(base.app_dir, work / f"formats_planted_{number}", expectation.plant)
                with served(f"planted copy {number}", copy_dir, options.overlay) as planted:
                    print(f"  planted copy {number} spends its stay at home", flush=True)
                    planted_formats = formats.record(browser, planted)
                found.append(find_planted(expectation, *formats.compare(
                    base_formats, planted_formats, base_source, formats.app_source(copy_dir), varying)))
    except home_visit.VisitFailed as failure:
        print(f"RESULT: NOT RUN · {failure}")
        return 2

    if all(found):
        print(f"RESULT: PASS · {len(found)} planted differences, each found in every place it shows")
        return 0
    print(f"RESULT: FAIL · {found.count(False)} of {len(found)} planted differences not found as expected")
    return 1


if __name__ == "__main__":
    sys.exit(main())
