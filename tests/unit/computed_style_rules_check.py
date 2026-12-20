"""The rules of the computed style check (tests/lib/computed_style.py), with no browser: the looks of a device, and
how the elements of two documents are paired by their place.

The documents are written by hand, as tests/lib/computed_styles_probe.js gives them: [parent's position, tag,
fingerprint] for each element.

usage: computed_style_rules_check.py
Prints a line per thing checked and a RESULT line. Exit status: 0 when all hold, 1 otherwise.
"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))

import computed_style
import walk_devices

# html > body > (header, main > (section > p, section > (p, p)), footer)
DOCUMENT = [[-1, "html", "a"], [0, "body", "b"], [1, "header", "c"], [1, "main", "d"], [3, "section", "e"],
            [4, "p", "f"], [3, "section", "g"], [6, "p", "h"], [6, "p", "i"], [1, "footer", "j"]]


def with_element(document, position, element, inside=()):
    """`document` with `element` put in at `position`, and `inside` as its children."""
    added = [element, *([position, tag, fingerprint] for tag, fingerprint in inside)]
    shift = len(added)
    later = [[parent + shift if parent >= position else parent, tag, fingerprint]
             for parent, tag, fingerprint in document[position:]]
    return document[:position] + added + later


def main():
    phone, computer = walk_devices.devices_of("chrome")
    held = []
    looks = computed_style.looks_of(phone)
    held.append(("a phone has its 13 sizes in two themes and two looks chosen in the app; a computer has 6 looks",
                 len(looks) == 28 and len(computed_style.looks_of(computer)) == 6))
    held.append(("the first look is the one a device's profile is opened in",
                 looks[0] == computed_style.Look(390, 844, "light") and looks[0].theme_setting == "auto"))
    chosen = [look for look in looks if look.chosen_in_app]
    held.append(("a theme chosen in the app is set against the other theme of the device",
                 [(look.theme, look.theme_of_device, look.theme_setting) for look in chosen]
                 == [("dark", "light", "oscuro"), ("light", "dark", "claro")]))

    same = [list(element) for element in DOCUMENT]
    pairs, only_base, only_candidate = computed_style.paired_by_place(DOCUMENT, same)
    held.append(("two documents of the same shape pair element by element",
                 pairs == [(k, k) for k in range(len(DOCUMENT))] and not only_base and not only_candidate))

    grown = with_element(DOCUMENT, 6, [3, "aside", "x"], inside=[("b", "y")])
    pairs, only_base, only_candidate = computed_style.paired_by_place(DOCUMENT, grown)
    held.append(("an element only the candidate has comes once, without what is inside it",
                 only_candidate == [6] and not only_base))
    held.append(("the elements after it still pair, each with the one in its place",
                 (6, 8) in pairs and (8, 10) in pairs and (9, 11) in pairs and len(pairs) == len(DOCUMENT)))
    pairs, only_base, only_candidate = computed_style.paired_by_place(grown, DOCUMENT)
    held.append(("an element only the base has comes once too", only_base == [6] and not only_candidate))

    held.append(("a place is read from the top, with a number among elements of one tag",
                 computed_style.place_of(DOCUMENT, 8) == "body > main > section[2] > p[2]"
                 and computed_style.place_of(DOCUMENT, 5) == "body > main > section[1] > p"
                 and computed_style.place_of(DOCUMENT, 0) == "html"))

    for name, holds in held:
        print(f"{'ok  ' if holds else 'FAIL'} {name}")
    failed = [name for name, holds in held if not holds]
    print(f"RESULT: {'FAIL' if failed else 'PASS'} · {len(held) - len(failed)} of {len(held)} hold")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
