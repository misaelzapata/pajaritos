"""The load trace of an app, and the comparison of two of them (equivalence check D1).

What is compared, for each start of `page_starts.EIGHT_STARTS`:
  - the calls made while the page's scripts are evaluated: the same calls in the same order;
  - listeners, handlers and timers that read the same (two listeners of one event on one target): the same
    functions in the same order, told apart by the shape of their code;
  - the calls made afterwards (answers arriving, timers firing), where the order depends on timing: the same set;
  - the page's errors.

Rules: a call is written without what a new version may change by design (names of variables, texts, an
       element's id, the order of a request's parameters) and with what it may not (the target, the event, a
       storage key, an address, a delay). An element is told by its place in the page. When the code of the
       listeners of one event differs between the two sides (a function was reshaped), their order cannot be
       told from the shapes: that is reported as not compared, never as equal.
"""
import collections
import dataclasses
import difflib
import pathlib
import time

from memory_guard import stop_if_memory_is_low
from page_starts import open_start

PROBE = pathlib.Path(__file__).resolve().parent / "load_trace_probe.js"
# The app's own timers after loading run for up to five seconds (the stored videos' check, the orders of the
# home server, the upload of older visits): the trace is read once they have fired and nothing new has come.
LEAST_SECONDS = 8
QUIET_SECONDS = 2.5
MOST_SECONDS = 30
REGISTRATIONS = ("listener", "handler")


@dataclasses.dataclass
class Trace:
    entries: list
    page_errors: list

    @property
    def while_loading(self):
        return [entry for entry in self.entries if entry["script"]]

    @property
    def afterwards(self):
        """{call: the call as a person reads it} for the calls made after the scripts were evaluated."""
        return {entry["what"]: entry["shown"] for entry in self.entries if not entry["script"]}

    @property
    def registration_sites(self):
        """{place in the source: the function it is in, or ''}, for what was registered while loading."""
        return {entry["site"]: entry.get("within", "") for entry in self.while_loading
                if entry["kind"] in REGISTRATIONS and entry.get("site")}


def record(browser, side, start):
    """Opens `side` for `start`, waits until the app has settled, and returns its Trace."""
    context, page, page_errors = open_start(browser, side, start, init_scripts=[PROBE])
    try:
        opened = time.monotonic()
        kinds_seen, last_change = 0, opened
        while True:
            stop_if_memory_is_low()
            page.wait_for_timeout(500)
            kinds = page.evaluate("new Set(window.__loadTrace.map(entry => entry.what)).size")
            now = time.monotonic()
            if kinds != kinds_seen:
                kinds_seen, last_change = kinds, now
            settled = now - opened >= LEAST_SECONDS and now - last_change >= QUIET_SECONDS
            if settled or now - opened >= MOST_SECONDS:
                break
        return Trace(page.evaluate("window.__loadTrace"), list(page_errors))
    finally:
        context.close()


def _sequence_differences(base, candidate):
    base_calls = [entry["what"] for entry in base]
    candidate_calls = [entry["what"] for entry in candidate]
    shown = lambda entries: "; ".join(entry["shown"] for entry in entries) or "nothing"
    differences = []
    matcher = difflib.SequenceMatcher(None, base_calls, candidate_calls, autojunk=False)
    for kind, base_from, base_to, candidate_from, candidate_to in matcher.get_opcodes():
        if kind == "equal":
            continue
        after = f"after '{base[base_from - 1]['shown']}'" if base_from else "at the very start"
        differences.append(f"while the scripts load, call {base_from + 1}, {after}: the base makes "
                           f"[{shown(base[base_from:base_to])}], the candidate makes "
                           f"[{shown(candidate[candidate_from:candidate_to])}]")
    return differences


def _same_call_orders(base, candidate):
    """For calls that read the same, the order of their functions. Returns (differences, not_compared)."""
    def codes_by_call(entries):
        codes, shown = collections.defaultdict(list), {}
        for entry in entries:
            if "code" in entry:
                codes[entry["what"]].append(entry["code"])
                shown[entry["what"]] = entry["shown"]
        return codes, shown

    differences, not_compared = [], []
    (base_codes, shown), (candidate_codes, _) = codes_by_call(base), codes_by_call(candidate)
    for call, codes in base_codes.items():
        others = candidate_codes.get(call, [])
        if len(codes) < 2 or codes == others or len(codes) != len(others):
            continue
        if sorted(codes) == sorted(others):
            differences.append(f"while the scripts load, the {len(codes)} functions given to '{shown[call]}' are the "
                               f"same ones in another order: they run in the order they were registered")
        else:
            not_compared.append(f"'{shown[call]}' is registered {len(codes)} times and the code of its functions "
                                f"differs between the two sides: their order cannot be told")
    return differences, not_compared


def compare(base, candidate):
    """Returns (differences, not_compared): two lists of sentences about one start."""
    differences = _sequence_differences(base.while_loading, candidate.while_loading)
    not_compared = []
    if not differences:
        differences, not_compared = _same_call_orders(base.while_loading, candidate.while_loading)
    later_base, later_candidate = base.afterwards, candidate.afterwards
    for call in sorted(set(later_base) - set(later_candidate)):
        differences.append(f"after loading, only the base makes '{later_base[call]}'")
    for call in sorted(set(later_candidate) - set(later_base)):
        differences.append(f"after loading, only the candidate makes '{later_candidate[call]}'")
    if sorted(set(base.page_errors)) != sorted(set(candidate.page_errors)):
        differences.append(f"page errors: the base has {sorted(set(base.page_errors))}, "
                           f"the candidate has {sorted(set(candidate.page_errors))}")
    return differences, not_compared
