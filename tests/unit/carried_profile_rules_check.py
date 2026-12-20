"""The rules of the carried profile check (tests/lib/carried_profile.py), with no browser: what is taken out of
an observation before two are compared, and which differences count.

The observations are written by hand.

usage: carried_profile_rules_check.py
Prints a line per thing checked and a RESULT line. Exit status: 0 when all hold, 1 otherwise.
"""
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))

import carried_profile
from stored_visits import FINDER_SPEED_KEY

MEASURED = carried_profile.MEASURED


def speeds_after(text):
    """What the stored state holds for the finders' speeds once the measurements are taken out."""
    stored = carried_profile.without_measurements({"local_storage": {FINDER_SPEED_KEY: text, "other": "87"}})
    return stored["local_storage"][FINDER_SPEED_KEY], stored["local_storage"]["other"]


def observation(deleted, speed="87", seen="v104"):
    """An observation with one scenario: the visits it deleted, a text with a speed and the version it saw."""
    return {"delete_saved": {"deleted": list(deleted), "notice": f"{speed} ms", "seen": seen}}


def paths(differences):
    return [path for path, _, _ in differences]


def main():
    held = []
    held.append(("a finder's measured speed becomes the mark, and no other stored text changes",
                 speeds_after('{"basico": 87, "liviano": 412.5}')
                 == (json.dumps({"basico": MEASURED, "liviano": MEASURED}), "87")))
    held.append(("the finders that have a speed stay, so one finder more or less is still a difference",
                 speeds_after('{"basico": 87}')[0] != speeds_after('{"basico": 87, "liviano": 400}')[0]))
    held.append(("a speed that is not a number stays as it is",
                 speeds_after('{"basico": "87"}')[0] == json.dumps({"basico": "87"})))
    held.append(("a text that is not JSON, or not an object, is left alone",
                 speeds_after("not json")[0] == "not json" and speeds_after("[87]")[0] == "[87]"))
    held.append(("a stored state with no speeds is left alone",
                 carried_profile.without_measurements({"local_storage": {"other": "87"}})
                 == {"local_storage": {"other": "87"}}))
    looked = carried_profile.without_measurements({"local_storage": {}, "database": {"stores": {"kv": {
        "cambio:1": {"revisada": 1796482821941, "contada": 1796482821943, "fecha": 1}, "other": "text"}}}})
    held.append(("the times of a visit's second look become their mark, and no other field changes",
                 looked["database"]["stores"]["kv"] == {"cambio:1": {"revisada": carried_profile.SECOND_LOOK_TIME,
                                                                      "contada": carried_profile.SECOND_LOOK_TIME,
                                                                      "fecha": 1}, "other": "text"}))

    held.append(("the app's own version is taken out of every text, at any depth, and only as a whole word",
                 carried_profile.without_version({"a": ["v104", {"b": "v104 and v1040"}], "c": 104}, "v104")
                 == {"a": ["<version>", {"b": "<version> and v1040"}], "c": 104}))
    held.append(("an app that names no version is left as it is",
                 carried_profile.without_version({"a": "v104"}, "") == {"a": "v104"}))

    same, _ = carried_profile.compare(observation(["1", "2"]), observation(["1", "2"]))
    held.append(("two observations that are equal have no difference", same == []))
    counted, accepted = carried_profile.compare(observation(["1", "2", "3"]), observation(["1", "3"], speed="90"))
    held.append(("one visit less in a list is reported as that visit, not as every visit after it",
                 paths(counted) == ["/delete_saved/deleted[1]", "/delete_saved/notice"] and accepted == []))
    counted, accepted = carried_profile.compare(observation(["1", "2", "3"]), observation(["1", "3"], speed="90"),
                                                allowed=[r"^/delete_saved/notice$"])
    held.append(("a difference at a place a reviewer accepted is listed apart and not counted",
                 paths(counted) == ["/delete_saved/deleted[1]"] and paths(accepted) == ["/delete_saved/notice"]))
    counted, _ = carried_profile.compare(observation(["1"]), {"delete_saved": {"deleted": ["1"], "notice": "87 ms"}})
    held.append(("a fact only one side observed is a difference", paths(counted) == ["/delete_saved/seen"]))

    for name, holds in held:
        print(f"{'ok  ' if holds else 'FAIL'} {name}")
    failed = [name for name, holds in held if not holds]
    print(f"RESULT: {'FAIL' if failed else 'PASS'} · {len(held) - len(failed)} of {len(held)} hold")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
