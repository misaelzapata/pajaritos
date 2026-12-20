"""The state an app is in once it has started, and the comparison of two of them (equivalence check D2).

What is compared, for each start of `page_starts.EIGHT_STARTS`: every element of the page in order, with its
attributes, its own text and the state of its controls; every localStorage entry; the names of the caches; the
page's errors.

Rules: two things differ between two releases by design and are made equal before comparing: the version (each
       side's own, read from its service worker) and the address it is served at. Addresses of objects in memory
       (`blob:`) are different in every load and are compared as present or not. Everything else must be equal,
       which is possible because every start runs on a steady clock and a fixed random sequence.
"""
import dataclasses
import difflib
import json
import pathlib
import re
import time

from memory_guard import stop_if_memory_is_low
from page_starts import open_start

PROBE = (pathlib.Path(__file__).resolve().parent / "start_state_probe.js").read_text(encoding="utf-8")
# The service worker saves the app's files when it is installed: the caches exist once it is active.
WORKER_ACTIVE = """() => !navigator.serviceWorker ? 'none' : Promise.race([
    navigator.serviceWorker.ready.then(() => 'active'),
    new Promise(done => setTimeout(() => done('not active'), 90000))])"""
LEAST_SECONDS = 8
BETWEEN_READS_SECONDS = 1.5
MOST_SECONDS = 60
MEMORY_ADDRESS = re.compile(r"blob:[^\s\"')]+")


@dataclasses.dataclass
class StartState:
    elements: list
    local_storage: dict
    cache_names: list
    service_worker: str
    page_errors: list


def _made_comparable(side, value):
    """`value` with this side's version and address replaced, to any depth."""
    if isinstance(value, str):
        return MEMORY_ADDRESS.sub("blob:…", side.without_version(value.replace(side.url, "app:/")))
    if isinstance(value, list):
        return [_made_comparable(side, item) for item in value]
    if isinstance(value, dict):
        return {_made_comparable(side, key): _made_comparable(side, item) for key, item in value.items()}
    return value


def record(browser, side, start):
    """Opens `side` for `start`, waits until the page no longer changes, and returns its StartState."""
    context, page, page_errors = open_start(browser, side, start)
    try:
        opened = time.monotonic()
        service_worker = page.evaluate(WORKER_ACTIVE)
        before = None
        while True:
            stop_if_memory_is_low()
            read = _made_comparable(side, page.evaluate(PROBE))
            waited = time.monotonic() - opened
            if (read == before and waited >= LEAST_SECONDS) or waited >= MOST_SECONDS:
                break
            before = read
            page.wait_for_timeout(BETWEEN_READS_SECONDS * 1000)
        return StartState(read["elements"], read["localStorage"], read["cacheNames"], service_worker,
                          [_made_comparable(side, error) for error in page_errors])
    finally:
        context.close()


def _named(elements, index):
    """Where an element is, in words a person can find it by: its ancestors by tag and id."""
    steps, depth = [], elements[index]["depth"] + 1
    for element in reversed(elements[:index + 1]):
        if element["depth"] < depth:
            depth = element["depth"]
            identity = element["attributes"].get("id")
            steps.insert(0, element["tag"] + (f"#{identity}" if identity else ""))
            if identity and len(steps) > 1:
                break
    return " > ".join(steps)


def _short(value, limit=120):
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, sort_keys=True)
    return text if len(text) <= limit else text[:limit] + "…"


def _element_differences(where, base, candidate):
    differences = []
    if base["tag"] != candidate["tag"] or base["depth"] != candidate["depth"]:
        return [f"{where}: the base has <{base['tag']}> there, the candidate <{candidate['tag']}>"]
    for name in sorted(set(base["attributes"]) | set(candidate["attributes"])):
        ours, theirs = base["attributes"].get(name), candidate["attributes"].get(name)
        if ours != theirs:
            said = lambda value: "no such attribute" if value is None else f"'{_short(value)}'"
            differences.append(f"{where}: attribute {name}: base {said(ours)}, candidate {said(theirs)}")
    if base["texts"] != candidate["texts"]:
        differences.append(f"{where}: text: base '{_short(' | '.join(base['texts']))}', "
                           f"candidate '{_short(' | '.join(candidate['texts']))}'")
    for name in sorted(set(base["state"]) | set(candidate["state"])):
        if base["state"].get(name) != candidate["state"].get(name):
            differences.append(f"{where}: {name}: base {_short(base['state'].get(name))}, "
                               f"candidate {_short(candidate['state'].get(name))}")
    return differences


def _page_differences(base, candidate):
    signature = lambda element: json.dumps(element, ensure_ascii=False, sort_keys=True)
    matcher = difflib.SequenceMatcher(None, [signature(e) for e in base], [signature(e) for e in candidate],
                                      autojunk=False)
    differences = []
    for kind, base_from, base_to, candidate_from, candidate_to in matcher.get_opcodes():
        if kind == "equal":
            continue
        paired = min(base_to - base_from, candidate_to - candidate_from)
        for offset in range(paired):
            differences += _element_differences(_named(base, base_from + offset), base[base_from + offset],
                                                candidate[candidate_from + offset])
        for index in range(base_from + paired, base_to):
            differences.append(f"{_named(base, index)}: only the base has this element")
        for index in range(candidate_from + paired, candidate_to):
            differences.append(f"{_named(candidate, index)}: only the candidate has this element")
    return differences


def _stored_differences(base, candidate):
    differences = []
    for key in sorted(set(base) | set(candidate)):
        if key not in candidate:
            differences.append(f"localStorage: only the base holds '{key}'")
        elif key not in base:
            differences.append(f"localStorage: only the candidate holds '{key}'")
        elif base[key] != candidate[key]:
            differences.append(f"localStorage '{key}': base {_short(base[key], 200)}, "
                               f"candidate {_short(candidate[key], 200)}")
    return differences


def compare(base, candidate):
    """Returns (differences, not_compared): two lists of sentences about one start. Nothing is left uncompared."""
    differences = _page_differences(base.elements, candidate.elements)
    differences += _stored_differences(base.local_storage, candidate.local_storage)
    if base.cache_names != candidate.cache_names:
        differences.append(f"cache names: base {base.cache_names}, candidate {candidate.cache_names}")
    if base.service_worker != candidate.service_worker:
        differences.append(f"service worker: base {base.service_worker}, candidate {candidate.service_worker}")
    if sorted(set(base.page_errors)) != sorted(set(candidate.page_errors)):
        differences.append(f"page errors: base {sorted(set(base.page_errors))}, "
                           f"candidate {sorted(set(candidate.page_errors))}")
    return differences, []
