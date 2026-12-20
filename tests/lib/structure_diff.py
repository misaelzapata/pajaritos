"""The differences between two JSON-like values, each named by the path that leads to it.

Rules: two lists of different lengths are lined up by their equal items first, so that one item more or less
       is reported as that item and not as a change of every item after it.
"""
import difflib
import json


def differences(base, candidate, path=""):
    """A list of (path, base value, candidate value); a value missing on one side is the MISSING marker."""
    if isinstance(base, dict) and isinstance(candidate, dict):
        found = []
        for key in list(base) + [key for key in candidate if key not in base]:
            found += differences(base.get(key, MISSING), candidate.get(key, MISSING), f"{path}/{key}")
        return found
    if isinstance(base, list) and isinstance(candidate, list):
        if len(base) == len(candidate):
            found = []
            for index, (left, right) in enumerate(zip(base, candidate)):
                found += differences(left, right, f"{path}[{index}]")
            return found
        return _differences_of_lists(base, candidate, path)
    return [] if base == candidate and type(base) is type(candidate) else [(path, base, candidate)]


def _differences_of_lists(base, candidate, path):
    as_text = [[json.dumps(item, sort_keys=True, ensure_ascii=False) for item in items] for items in (base, candidate)]
    found = []
    for kind, base_from, base_to, candidate_from, candidate_to in difflib.SequenceMatcher(None, *as_text).get_opcodes():
        if kind == "equal":
            continue
        for index in range(base_from, base_to):
            found.append((f"{path}[{index}]", base[index], MISSING))
        for index in range(candidate_from, candidate_to):
            found.append((f"{path}[+{index}]", MISSING, candidate[index]))
    return found


class _Missing:
    def __repr__(self):
        return "<missing>"


MISSING = _Missing()


def describe(difference, width=160):
    path, base, candidate = difference

    def short(value):
        return str(value if value is MISSING else json.dumps(value, ensure_ascii=False))[:width]
    return f"{path}\n      base:      {short(base)}\n      candidate: {short(candidate)}"
