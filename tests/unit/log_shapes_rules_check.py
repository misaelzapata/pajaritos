"""The rules of the log shapes (tests/lib/log_shapes.py), with no browser: how a line becomes shapes, which shapes
of several stays are a difference, and when each side spends one more stay.

The stays are written by hand: each is the list of lines it logged.

usage: log_shapes_rules_check.py
Prints a line per thing checked and a RESULT line. Exit status: 0 when all hold, 1 otherwise.
"""
import contextlib
import io
import pathlib
import sys
import types

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))

import log_shapes
from recording_home_server import LOG_LINE_PATH

LOOK = "look 512x512 · bird 71 % at 85,441 (144x64) · 273 ms"
SIDES = {"base": "base", "candidate": "candidate"}


def stay_of(*lines):
    """A stay that logged these lines, each behind the phone's clock, and uploaded a visit."""
    requests = [{"path": LOG_LINE_PATH, "text": f"10:20:30 {line}"} for line in lines]
    return types.SimpleNamespace(requests=[*requests, {"path": "/_video", "text": "not a line"}])


def shapes_through_stays(lines_by_side, first=2, most=5):
    """What stays_of_both returns when each side's stays log the given lines, in turn."""
    turns = {name: iter([stay_of(*lines) for lines in stays]) for name, stays in lines_by_side.items()}
    real_stay = log_shapes.home_visit.stay
    log_shapes.home_visit.stay = lambda _browser, side: next(turns[side])
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            return log_shapes.stays_of_both(None, SIDES, first, most)
    finally:
        log_shapes.home_visit.stay = real_stay


def main():
    held = []
    held.append(("the clock is taken off and every number is written as #",
                 log_shapes.shape(f"10:20:30 {LOOK}") == "look #x# · bird # % at # (#x#) · # ms"))
    held.append(("a sign belongs to its number, and the two numbers of a date stay two",
                 log_shapes.shape("box at -3,441 and 85,-4, older than 11-30") == "box at # and #, older than #-#"))
    held.append(("an item that repeats in a list is left out",
                 log_shapes.shape("8 frames (0, 0, 1, 0 species), 2 photos (1, 1 bird)")
                 == "# frames (#, #, # species), # photos (#, # bird)"))
    held.append(("each part after the first is a shape of its own, named with the first",
                 log_shapes.with_parts("look #x# · bird - · # ms")
                 == {"look #x# · bird - · # ms", "look #x# · [...] · bird -", "look #x# · [...] · # ms"}))
    held.append(("a line of one part is one shape, and a request that is no log line is none",
                 log_shapes.shapes_of(stay_of("space: 10737 MB free")) == {"space: # MB free"}))

    shapes = {"base": [{"both", "base only", "often"}, {"both", "base only"}],
              "candidate": [{"both", "copy only", "often"}, {"both", "copy only", "once"}]}
    differences, steady, lacking = log_shapes.compare(shapes)
    held.append(("a shape of every stay of one side and of no stay of the other is a difference, either way",
                 differences == [{"only in": "base", "shape": "base only"},
                                 {"only in": "candidate", "shape": "copy only"}]))
    held.append(("a shape of every stay of both sides is steady", steady == ["both"]))
    held.append(("any other shape is listed with the stays of each side it came in",
                 lacking == [{"shape": "often", "base": 1, "candidate": 1},
                             {"shape": "once", "base": 0, "candidate": 1}]
                 and log_shapes.as_note(lacking[1], shapes)
                 == "in 0 of 2 stays of the base and 1 of 2 of the candidate: once"))

    same = shapes_through_stays({"base": [["a"]] * 5, "candidate": [["a"]] * 5})
    held.append(("two sides that log the same spend the first stays and no more", len(same["base"]) == 2))
    late = shapes_through_stays({"base": [["a", "b"]] * 5, "candidate": [["a"], ["a"], ["a"], ["a", "b"], ["a"]]})
    held.append(("a line one side lacked comes in a later stay: the stays stop there, and it is no difference",
                 len(late["candidate"]) == 4 and not log_shapes.compare(late)[0]))
    changed = shapes_through_stays({"base": [["a", "b"]] * 5, "candidate": [["a", "c"]] * 5})
    held.append(("a line one side never logs is a difference after the most stays, and not before",
                 len(changed["base"]) == 5 and len(log_shapes.compare(changed)[0]) == 2))

    for name, holds in held:
        print(f"{'ok  ' if holds else 'FAIL'} {name}")
    failed = [name for name, holds in held if not holds]
    print(f"RESULT: {'FAIL' if failed else 'PASS'} · {len(held) - len(failed)} of {len(held)} hold")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
