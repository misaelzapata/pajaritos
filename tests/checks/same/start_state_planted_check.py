"""Proof that the start state check (D2) finds a difference: four are planted in copies of the base, one each.

  - a setting read before it is restored: the rows of the sharper photos and of the slow camera are shown or
    hidden from the controls' defaults instead of the stored choices (only a used phone shows it);
  - a localStorage key written under another name;
  - a cache opened under another name by the service worker;
  - the stored settings not restored at all: every control keeps its default. The used phone holds every
    setting away from its default (page_starts.chosen_settings), so each control must be named.

usage: start_state_planted_check.py --base APP_DIR [--overlay DIR] [--work DIR]
  --work  where the planted copies are written (default: a temporary folder, removed at the end)

Each copy is compared with the base exactly as start_state_check.py compares a candidate. A planted difference
counts as found when the check names it in every start in which it shows, and reports nothing in the others.
Exit status: 0 when all four are found, 1 otherwise.
"""
import argparse
import contextlib
import pathlib
import sys
import tempfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "lib"))

from playwright.sync_api import sync_playwright

import start_state
from guarded_chrome import chrome
from planted_app import Plant, planted_copy
from served_sides import served
from starts_comparison import Expectation, compare_starts, find_planted, record_starts

BEFORE_SETTINGS_ARE_RESTORED = ("$('completa').checked = /Android/i.test(ua); // default: on for Android phones "
                                "(their bars take a lot of the screen)\n")
ROWS_FROM_SETTINGS = "$('filaNitida').hidden = !$('nitida').checked; $('filaLenta').hidden = !$('lenta').checked;\n"
RESTORE_VALUES = "ids.forEach(k => { if (g[k] != null) $(k).value = g[k]; });"
RESTORE_CHECKS = "checks.forEach(k => { if (g[k] != null) $(k).checked = g[k]; });"
# The state of every chosen setting's control, as the check names it: its value or whether it is checked (a hidden
# input holds its value as an attribute). Not restoring the language also renames every label, so the state is
# named, not the element. The sharper photos are left out: on an iPhone that carries the older 4K flag the app turns
# them off while loading, whatever was stored, so only Android starts show them.
SETTING_CONTROLS = tuple(f"{control}: {state}:" for state, controls in (
    ("value", ("input#sens", "input#post", "input#ini", "input#conf", "select#max", "select#modeloEsp", "select#tema")),
    ("attribute value", ("input#buscador", "input#idioma")),
    ("checked", ("input#arg", "input#especie", "input#debug", "input#auto", "input#mascotas", "input#completa",
                 "input#lenta", "input#conDatos", "input#soloZona", "input#revisarFin"))) for control in controls)

EXPECTATIONS = [
    Expectation(
        Plant("the rows of the sharper photos and the slow camera decided before the settings are restored", (
            (ROWS_FROM_SETTINGS, ""),
            (BEFORE_SETTINGS_ARE_RESTORED, BEFORE_SETTINGS_ARE_RESTORED + ROWS_FROM_SETTINGS))),
        # the slow camera is stored on in every used phone; the sharper photos are turned off again while loading
        # on an iPhone that carries the older 4K flag, so only the slow camera's row shows in all four
        says="#filaLenta: attribute hidden",
        acts_in=lambda start: start.seeded, where="the starts of a used phone"),
    Expectation(
        Plant("the version last seen stored under another key", (
            ("localStorage.setItem('pajaritos-visto', v);", "localStorage.setItem('pajaritos-seen', v);"),)),
        says="localStorage: only the candidate holds 'pajaritos-seen'", acts_in=lambda start: True,
        where="every start"),
    Expectation(
        Plant("the service worker's shared cache under another name", (
            ("const ARCHIVOS = 'pajaritos-archivos';", "const ARCHIVOS = 'pajaritos-files';"),)),
        says="'pajaritos-files'", acts_in=lambda start: True, where="every start"),
    Expectation(
        Plant("the stored settings are not restored", (
            (RESTORE_VALUES, RESTORE_VALUES.replace("if (g[k] != null)", "if (false && g[k] != null)")),
            (RESTORE_CHECKS, RESTORE_CHECKS.replace("if (g[k] != null)", "if (false && g[k] != null)")))),
        says=SETTING_CONTROLS, acts_in=lambda start: start.seeded, where="the starts of a used phone"),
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
        print(f"start state, planted differences: base {base.app_dir} ({base.version})")
        base_states = record_starts(browser, base, start_state.record)
        for number, expectation in enumerate(EXPECTATIONS, 1):
            copy_dir = planted_copy(base.app_dir, work / f"start_state_planted_{number}", expectation.plant)
            with served(f"planted copy {number}", copy_dir, options.overlay) as planted:
                planted_states = record_starts(browser, planted, start_state.record)
            found.append(find_planted(expectation, compare_starts(base_states, planted_states, start_state.compare)))

    if all(found):
        print(f"RESULT: PASS · {len(found)} planted differences, each found where it shows and nowhere else")
        return 0
    print(f"RESULT: FAIL · {found.count(False)} of {len(found)} planted differences not found as expected")
    return 1


if __name__ == "__main__":
    sys.exit(main())
