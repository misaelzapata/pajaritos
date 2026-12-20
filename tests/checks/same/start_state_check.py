"""Equivalence check D2, the start state: base and candidate are in the same state once they have started.

Every element with its attributes, its own text and the state of its controls, every localStorage entry and
the names of the caches, in eight starts (tests/lib/page_starts.py). tests/lib/start_state.py says what counts
as the same.

usage: start_state_check.py --base APP_DIR --candidate APP_DIR [--overlay DIR] [--save FILE] [--allowed FILE]
  --overlay  a folder with files both apps lack in the repository (models, test media), served for both
  --save     writes both sides' states there as JSON
  --allowed  a JSON list of differences a reviewer accepted, each with its reason (tests/lib/accepted_differences.py):
             listed apart and not counted

Prints a line per start with its differences, and a RESULT line. Exit status: 0 when nothing differs, 1 otherwise.
"""
import argparse
import contextlib
import dataclasses
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "lib"))

from playwright.sync_api import sync_playwright

import start_state
from accepted_differences import Accepted
from guarded_chrome import chrome
from page_starts import EIGHT_STARTS
from served_sides import served
from starts_comparison import compare_starts, print_comparisons, record_starts, result_line


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--base", required=True)
    parser.add_argument("--candidate", required=True)
    parser.add_argument("--overlay")
    parser.add_argument("--save")
    parser.add_argument("--allowed")
    options = parser.parse_args()
    accepted = Accepted.read(options.allowed, "D2")

    with contextlib.ExitStack() as stack:
        base = stack.enter_context(served("base", options.base, options.overlay))
        candidate = stack.enter_context(served("candidate", options.candidate, options.overlay))
        browser = stack.enter_context(chrome(stack.enter_context(sync_playwright())))
        print(f"start state: base {base.app_dir} ({base.version}) "
              f"against candidate {candidate.app_dir} ({candidate.version})")
        base_states = record_starts(browser, base, start_state.record)
        candidate_states = record_starts(browser, candidate, start_state.record)

    comparisons = compare_starts(base_states, candidate_states, start_state.compare,
                                 accepted=accepted)
    print_comparisons(comparisons)
    accepted.report()
    for start, state in zip(EIGHT_STARTS, base_states):
        print(f"  base, {start.name}: {len(state.elements)} elements, {len(state.local_storage)} localStorage "
              f"entries, caches {state.cache_names}, service worker {state.service_worker}")
    if options.save:
        saved = {side: [{"start": start.name, **dataclasses.asdict(state)}
                        for start, state in zip(EIGHT_STARTS, states)]
                 for side, states in (("base", base_states), ("candidate", candidate_states))}
        pathlib.Path(options.save).write_text(json.dumps(saved, ensure_ascii=False, indent=1), encoding="utf-8")
    print(result_line(comparisons))
    return 1 if any(comparison.differences for comparison in comparisons) else 0


if __name__ == "__main__":
    sys.exit(main())
