"""Equivalence check D1, the load trace: base and candidate do the same things in the same order while they load.

Every listener, `on…` handler, localStorage call, request, timer, worker, database opening and service worker
registration made while the page loads, in eight starts (tests/lib/page_starts.py). tests/lib/load_trace.py says
what counts as the same.

usage: load_trace_check.py --base APP_DIR --candidate APP_DIR [--overlay DIR] [--save FILE] [--allowed FILE]
  --overlay  a folder with files both apps lack in the repository (models, test media), served for both
  --save     writes both sides' traces there as JSON
  --allowed  a JSON list of differences a reviewer accepted, each with its reason (tests/lib/accepted_differences.py):
             listed apart and not counted

Prints a line per start, the number of places in the source that register a listener or a handler while the
scripts load (the inventory of the one-file app counts 77), and a RESULT line. Exit status: 0 when nothing
differs, 1 otherwise.
"""
import argparse
import contextlib
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "lib"))

from playwright.sync_api import sync_playwright

import load_trace
from accepted_differences import Accepted
from guarded_chrome import chrome
from page_starts import EIGHT_STARTS
from served_sides import served
from starts_comparison import compare_starts, print_comparisons, record_starts, result_line


def registration_sites(traces):
    """How many places in the source registered a listener or a handler, over every start, in words.

    The inventory of the one-file app counts the registrations its top-level statements make themselves; the
    ones made inside a function those statements call are counted apart, with the functions' names.
    """
    sites = {}
    for trace in traces:
        sites.update(trace.registration_sites)
    inside = sorted({function for function in sites.values() if function})
    own = sum(1 for function in sites.values() if not function)
    called = f", and {len(sites) - own} more inside functions they call ({', '.join(inside)})" if inside else ""
    return f"{own} in the scripts' own statements{called}"


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--base", required=True)
    parser.add_argument("--candidate", required=True)
    parser.add_argument("--overlay")
    parser.add_argument("--save")
    parser.add_argument("--allowed")
    options = parser.parse_args()
    accepted = Accepted.read(options.allowed, "D1")

    with contextlib.ExitStack() as stack:
        base = stack.enter_context(served("base", options.base, options.overlay))
        candidate = stack.enter_context(served("candidate", options.candidate, options.overlay))
        browser = stack.enter_context(chrome(stack.enter_context(sync_playwright())))
        print(f"load trace: base {base.app_dir} ({base.version}) "
              f"against candidate {candidate.app_dir} ({candidate.version})")
        base_traces = record_starts(browser, base, load_trace.record)
        candidate_traces = record_starts(browser, candidate, load_trace.record)

    comparisons = compare_starts(base_traces, candidate_traces, load_trace.compare,
                                 accepted=accepted)
    print_comparisons(comparisons)
    accepted.report()
    calls = sum(len(trace.while_loading) for trace in base_traces)
    print(f"calls while the scripts load, over the {len(EIGHT_STARTS)} starts: {calls} on the base")
    print("places in the source that register a listener or a handler while the scripts load:")
    print(f"  base: {registration_sites(base_traces)}")
    print(f"  candidate: {registration_sites(candidate_traces)}")
    if options.save:
        saved = {side: [{"start": start.name, "entries": trace.entries, "page_errors": trace.page_errors}
                        for start, trace in zip(EIGHT_STARTS, traces)]
                 for side, traces in (("base", base_traces), ("candidate", candidate_traces))}
        pathlib.Path(options.save).write_text(json.dumps(saved, ensure_ascii=False, indent=1), encoding="utf-8")
    print(result_line(comparisons))
    return 1 if any(comparison.differences for comparison in comparisons) else 0


if __name__ == "__main__":
    sys.exit(main())
