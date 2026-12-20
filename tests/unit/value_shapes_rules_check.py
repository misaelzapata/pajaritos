"""The rules of the formats check (tests/lib/value_shapes.py and the list of places where the base varies), with
no browser: what is a difference, what is a doubt, and what the list of places lets through.

The values are written by hand: a stay of three visits on each side, edited one way at a time.

usage: value_shapes_rules_check.py
Prints a line per thing checked and a RESULT line. Exit status: 0 when all hold, 1 otherwise.
"""
import copy
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))

from value_shapes import ABSENT, EMPTY, SOMETIMES, WORDS, Shapes, compare_kinds, compare_words

SOURCE = "const v = {giro: 0, especie: null, caja: 1, fuente: 'mp4', otra: 'webm'}; fetch('_shot');"
VISIT = {"giro": 0, "especie": {"sci": "Passer domesticus"}, "fuente": "mp4"}
REQUEST = {"?caja": "1", "?id": "17"}


def shapes_of(visits, requests):
    shapes = Shapes()
    for visit in visits:
        shapes.add(("store clips, record <number>",), visit)
    for path, parameters in requests:
        shapes.add_named((path,), "request", parameters)
    return shapes


def stay(edit=None):
    visits = [copy.deepcopy(VISIT) for _ in range(3)]
    requests = [("POST _video", dict(REQUEST)) for _ in range(3)] + [("POST _shot", {"?t": "1"})]
    if edit:
        edit(visits, requests)
    return shapes_of(visits, requests)


def compared(edit, source=SOURCE):
    """(differences, {(place, how)} of the doubts) of the plain stay against an edited one."""
    knows = lambda place: place[-1].lstrip(".?").split(" ")[-1] in source
    differences, doubts = compare_kinds(stay(), stay(edit), knows, knows)
    word_differences, word_doubts = compare_words(stay().words(), stay(edit).words(), source, source)
    return differences + word_differences, {(doubt.place, doubt.how) for doubt in doubts + word_doubts}


def drop_everywhere(field):
    def edit(visits, _requests):
        for visit in visits:
            visit.pop(field)
    return edit


def main():
    held = []
    differences, doubts = compared(None)
    held.append(("a stay compared with the same stay has no difference and no doubt", not differences and not doubts))

    differences, doubts = compared(drop_everywhere("giro"))
    held.append(("a field every stored visit lacks is a doubt of kind absent, not a pass",
                 not differences and doubts == {("store clips, record <number>.giro", ABSENT)}))

    differences, doubts = compared(drop_everywhere("giro"), source=SOURCE.replace("giro", "turn"))
    held.append(("the same field is a difference outright when the candidate's source never writes the name",
                 any(".giro" in line and "does not write" in line for line in differences)))

    def drop_once(visits, _requests):
        visits[0].pop("giro")
    _, doubts = compared(drop_once)
    held.append(("a field one visit of three lacks is a doubt of kind sometimes",
                 doubts == {("store clips, record <number>.giro", SOMETIMES)}))

    def drop_parameter(_visits, requests):
        for _path, parameters in requests:
            parameters.pop("?caja", None)
    _, doubts = compared(drop_parameter)
    held.append(("an upload parameter no request carries is a doubt of kind absent",
                 doubts == {("POST _video ?caja", ABSENT)}))

    def never_shot(_visits, requests):
        requests[:] = [request for request in requests if request[0] != "POST _shot"]
    _, doubts = compared(never_shot)
    held.append(("a request never made is a doubt of kind absent", doubts == {("POST _shot", ABSENT)}))

    def no_species(visits, _requests):
        for visit in visits:
            visit["especie"] = None
    _, doubts = compared(no_species)
    held.append(("a value every visit left empty is a doubt of kind empty",
                 doubts == {("store clips, record <number>.especie", EMPTY)}))

    def other_word(visits, _requests):
        for visit in visits:
            visit["fuente"] = "webm"
    differences, doubts = compared(other_word)
    held.append(("other words, each known to both sources, with none in common, are a difference",
                 any("fuente" in line for line in differences)))

    def one_more_word(visits, _requests):
        visits[0]["fuente"] = "webm"
    _, doubts = compared(one_more_word)
    held.append(("one more word, known to both sources, with one in common, is a doubt of kind words",
                 ("store clips, record <number>.fuente", WORDS) in doubts))

    def renamed(visits, _requests):
        for visit in visits:
            visit["caja"] = visit.pop("giro")
    differences, _ = compared(renamed)
    held.append(("a name in place of another, both known to both sources, is a difference",
                 any("one name in place of the other" in line for line in differences)))

    for name, holds in held:
        print(f"{'ok  ' if holds else 'FAIL'} {name}")
    failed = [name for name, holds in held if not holds]
    print(f"RESULT: {'FAIL' if failed else 'PASS'} · {len(held) - len(failed)} of {len(held)} hold")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
