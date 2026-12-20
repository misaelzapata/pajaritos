"""The rules of the lists of accepted differences (tests/lib/accepted_differences.py), with no browser: which
entries are refused, which differences an entry takes out, and that the committed list can be read.

usage: accepted_differences_rules_check.py
Prints a line per thing checked and a RESULT line. Exit status: 0 when all hold, 1 otherwise.
"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))

from accepted_differences import Accepted, refusal

COMMITTED = pathlib.Path(__file__).resolve().parents[1] / "checks" / "same" / "accepted_differences.json"
VERSION = {"check": "D2", "where": "^html: attribute data-version: base no such attribute", "why": "step 1.1"}
VERSION_LINE = "html: attribute data-version: base no such attribute, candidate 'v#'"


def main():
    held = []
    held.append(("an entry that names a check, an expression and a reason is taken", refusal(VERSION) is None))
    held.append(("an entry with no reason is refused", refusal({**VERSION, "why": " "}) is not None))
    held.append(("an expression that matches an empty text is refused",
                 all(refusal({**VERSION, "where": where}) for where in ("", ".*", "a?", "^"))))
    held.append(("an entry for no known check is refused", refusal({**VERSION, "check": "D9"}) is not None))

    accepted = Accepted([VERSION, {**VERSION, "check": "D3"}], "D2")
    counted, named = accepted.split([VERSION_LINE, "html: attribute lang: base es-AR, candidate en-US"])
    held.append(("an entry takes out the difference it names, and only that one",
                 counted == ["html: attribute lang: base es-AR, candidate en-US"]
                 and [difference for difference, _entry in named] == [VERSION_LINE]))
    held.append(("an entry for another check takes out nothing", Accepted([VERSION], "D3").split([VERSION_LINE])[0]
                 == [VERSION_LINE]))
    held.append(("an entry that named nothing is reported as unused",
                 Accepted([VERSION], "D2").unused() == [VERSION] and accepted.unused() == []))
    held.append(("with no list, nothing is accepted", Accepted.read(None, "D2").split([VERSION_LINE])[1] == []))
    committed = Accepted.read(COMMITTED, "D2")
    held.append(("the committed list can be read, and takes out step 1.1's data-version in D2",
                  committed.split([VERSION_LINE])[0] == []))

    for name, holds in held:
        print(f"{'ok  ' if holds else 'FAIL'} {name}")
    failed = [name for name, holds in held if not holds]
    print(f"RESULT: {'FAIL' if failed else 'PASS'} · {len(held) - len(failed)} of {len(held)} hold")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
