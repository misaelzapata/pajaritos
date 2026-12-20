"""The rules of the text walk (tests/lib/text_walk.py), with no browser: which texts of two screens differ, and how
the differences of many screens are told.

The texts of a screen are written by hand, as tests/lib/text_items_probe.js gives them.

usage: text_walk_rules_check.py
Prints a line per thing checked and a RESULT line. Exit status: 0 when all hold, 1 otherwise.
"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))

import text_walk


def item(text, place="main > p", kind="text", shown=True):
    return {"text": text, "place": place, "kind": kind, "shown": shown}


def differences(base, candidate):
    return list(text_walk.differences_between(base, candidate))


def main():
    screen = [item("Watch", "nav > button[1]"), item("Start", "main > button"), item("Full screen", kind="title"),
              item("Nothing yet", "main > p")]
    held = []
    held.append(("the same texts in the same order are no difference", differences(screen, list(screen)) == []))
    held.append(("a text that moved to another element, in the same turn, is no difference",
                 differences(screen, [*screen[:3], item("Nothing yet", "main > div > p")]) == []))
    held.append(("a text with other words comes with both wordings and its element in the base",
                 differences(screen, [screen[0], item("Begin", "main > a"), *screen[2:]])
                 == [("text", "Start", "Begin", "main > button")]))
    held.append(("a text only the candidate has comes once, and the texts after it still pair",
                 differences(screen, [*screen[:2], item("New", "main > i"), *screen[2:]])
                 == [("text", None, "New", "main > i")]))
    held.append(("a text only the base has comes once", differences(screen, screen[1:])
                 == [("text", "Watch", None, "nav > button[1]")]))
    held.append(("a text shown on one side only says so on both",
                 differences(screen, [*screen[:3], item("Nothing yet", shown=False)])
                 == [("text", "Nothing yet (shown)", "Nothing yet (not shown)", "main > p")]))
    held.append(("a label is not a text: the same words of another kind differ, and both kinds are named",
                 differences(screen, [*screen[:2], item("Full screen"), screen[3]])
                 == [("title in the base, text in the candidate", "Full screen", "Full screen", "main > p")]))

    found = [{"language": "en", "device": "phone in chrome", "screen": name, "kind": "text", "base": "Start",
              "candidate": "Begin", "place": "main > button"} for name in ("watch", "watch", "visits", "settings")]
    found.append({"language": "en", "device": "phone in chrome", "screen": "any", "kind": "page error", "base": None,
                  "candidate": "ReferenceError"})
    held.append(("a text that differs on many screens, twice on one, is one sentence that counts each screen once; "
                 "a page error has no element",
                 list(text_walk.by_text(found))
                 == ["en · text · base [Start] · candidate [Begin] · at main > button · watch (phone in chrome) "
                     "and 2 more screens",
                     "en · page error · base [None] · candidate [ReferenceError] · any (phone in chrome)"]))

    for name, holds in held:
        print(f"{'ok  ' if holds else 'FAIL'} {name}")
    failed = [name for name, holds in held if not holds]
    print(f"RESULT: {'FAIL' if failed else 'PASS'} · {len(held) - len(failed)} of {len(held)} hold")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
