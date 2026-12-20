"""Proof that the load trace check (D1) finds a difference: four are planted in copies of the base, one each.

  - two listeners of one event registered in the other order, the calls reading exactly the same;
  - a statement that acts while the script loads, moved earlier;
  - a timer set while the script loads, with another delay (only pages that report to the home server set it);
  - a timer set after loading, with another delay.

usage: load_trace_planted_check.py --base APP_DIR [--overlay DIR] [--work DIR]
  --work  where the planted copies are written (default: a temporary folder, removed at the end)

Each copy is compared with the base exactly as load_trace_check.py compares a candidate. A planted difference
counts as found when the check names it in every start in which the planted text runs, and reports nothing in
the others. Exit status: 0 when all four are found, 1 otherwise.
"""
import argparse
import contextlib
import pathlib
import sys
import tempfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "lib"))

from playwright.sync_api import sync_playwright

import load_trace
from guarded_chrome import chrome
from planted_app import Plant, planted_copy
from served_sides import served
from starts_comparison import Expectation, compare_starts, find_planted, record_starts

TURN_LISTENER = "window.addEventListener('resize', alGirar);\n"
GUIDE_LISTENER = "addEventListener('resize', () => { if (!$('guia').hidden) ponerGuia(); });\n"
AFTER_GUIDE_LISTENER = "$('ayuda').onclick = abrirGuia;\n"
WELCOME = "try { if (!localStorage.getItem('pajaritos-tutorial')) abrirBienvenida(); } catch(e){}\n"
FIRST_WELCOME_HANDLER = "$('tSig').onclick = abrirGuia;\n"

EXPECTATIONS = [
    Expectation(
        Plant("the two listeners of the window's resize event in the other order", (
            (TURN_LISTENER, "window." + GUIDE_LISTENER),
            (GUIDE_LISTENER + AFTER_GUIDE_LISTENER, TURN_LISTENER + AFTER_GUIDE_LISTENER))),
        says="'window resize' are the same ones in another order", acts_in=lambda start: True, where="every start"),
    Expectation(
        Plant("the welcome's storage read moved before the welcome's handlers", (
            (AFTER_GUIDE_LISTENER + WELCOME, AFTER_GUIDE_LISTENER),
            (FIRST_WELCOME_HANDLER, WELCOME + FIRST_WELCOME_HANDLER))),
        says="localStorage.getItem pajaritos-tutorial", acts_in=lambda start: True, where="every start"),
    Expectation(
        Plant("the first question to the home server after 4.5 s instead of 4", (
            ("setTimeout(traerNoAves, 4000);", "setTimeout(traerNoAves, 4500);"),)),
        says="setTimeout 4500 ms", acts_in=lambda start: start.multivista, where="the starts on the home server"),
    Expectation(
        Plant("the upload of older visits 5.1 s after the stored visits are read instead of 5", (
            ("setTimeout(subirAnterioresDiag, 5000);", "setTimeout(subirAnterioresDiag, 5100);"),)),
        says="setTimeout 5100 ms", acts_in=lambda start: True, where="every start"),
]


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--base", required=True)
    parser.add_argument("--overlay")
    parser.add_argument("--work")
    options = parser.parse_args()

    found = []
    with contextlib.ExitStack() as stack:
        work = pathlib.Path(options.work or stack.enter_context(tempfile.TemporaryDirectory(prefix="planted_")))
        base = stack.enter_context(served("base", options.base, options.overlay))
        browser = stack.enter_context(chrome(stack.enter_context(sync_playwright())))
        print(f"load trace, planted differences: base {base.app_dir} ({base.version})")
        base_traces = record_starts(browser, base, load_trace.record)
        for number, expectation in enumerate(EXPECTATIONS, 1):
            copy_dir = planted_copy(base.app_dir, work / f"load_trace_planted_{number}", expectation.plant)
            with served(f"planted copy {number}", copy_dir, options.overlay) as planted:
                planted_traces = record_starts(browser, planted, load_trace.record)
            found.append(find_planted(expectation, compare_starts(base_traces, planted_traces, load_trace.compare)))

    if all(found):
        print(f"RESULT: PASS · {len(found)} planted differences, each found where it acts and nowhere else")
        return 0
    print(f"RESULT: FAIL · {found.count(False)} of {len(found)} planted differences not found as expected")
    return 1


if __name__ == "__main__":
    sys.exit(main())
