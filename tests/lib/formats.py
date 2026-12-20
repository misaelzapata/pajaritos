"""The formats an app stores and sends during a scripted stay at home, and the comparison of two of them
(equivalence check D3).

What is compared, by shape (tests/lib/value_shapes.py), to any depth:
  - every localStorage entry, and the names inside the JSON it holds;
  - every record of every database, name by name, with the type of each Blob and whether it is empty; a visit
    the phone held before the stay is filed apart from the ones the stay stored, so that "every visit the app
    stored has this name" can be told;
  - every request to the home server: method, path, each parameter, the JSON inside a parameter or inside
    the body, and for any other body whether there is one;
  - for each place that holds one of a few words, the words seen;
and, exactly: the databases' versions and stores, the names of the caches, the content type each request is
sent with, what the home server's answers left behind (the marked spots, the orders noted as carried out, the
finder, the notice, one reload), and the chosen settings as stored at the end of the stay: the phone held each of
them away from its default before the stay, so a setting the app does not restore shows there.

Rules: a number, a time or a free text is never compared, only that it is one. Each side's own version is made
       equal first. Two stays never see exactly the same things: value_shapes.py says what is a difference and
       what is a doubt. A doubt is a difference unless the list of places where the base varies (measured base
       against base, tests/checks/same/formats_varying_places.json) names its place for that way of varying;
       only those are reported as not compared.
"""
import dataclasses
import json
import pathlib
import re

import home_visit
from app_source import AppSource
from value_shapes import WAYS_TO_VARY, Shapes, compare_kinds, compare_words, spells

DIGITS = re.compile(r"\d+")
NUMBER = "<number>"
HELD_BEFORE = " held before the stay"


@dataclasses.dataclass
class Formats:
    shapes: Shapes
    spelled_as: dict      # {first step of a place: the texts a source must hold to be able to write it}
    exact: dict           # things compared as they are: {what it is: value}
    requests_seen: dict   # {"POST _video": how many}
    blobs: list           # (where it is stored, its type, its size in bytes): shown, not compared
    page_errors: list
    stay: home_visit.Stay


def app_source(app_dir):
    """An app's own pages and scripts as one text: which words it can say at all."""
    return "\n".join(AppSource(app_dir).files.values())


def _record_label(key, held_before):
    """A record's key with its numbers replaced: every visit is stored under the time it started. The record
    of a visit the phone held before the stay says so."""
    label = NUMBER if isinstance(key, (int, float)) else DIGITS.sub(NUMBER, str(key))
    was_held = any(str(visit) in DIGITS.findall(str(key)) for visit in held_before)
    return label + (HELD_BEFORE if was_held else "")


def _blobs_in(value, where):
    """Every Blob inside a stored value, as (where, type, size)."""
    if isinstance(value, dict) and set(value) == {"(blob)"}:
        return [(where, value["(blob)"]["type"], value["(blob)"]["size"])]
    if isinstance(value, dict):
        return [blob for name, item in value.items() for blob in _blobs_in(item, f"{where}.{name}")]
    if isinstance(value, list):
        return [blob for item in value for blob in _blobs_in(item, where + "[]")]
    return []


def _left_by_answers(stay, stored):
    """What the home server's answers left on the phone: these are compared as they are."""
    settings = json.loads(stored["localStorage"].get("pajaritos", "{}"))
    marks = {f"{name}, position {position}": [mark.get("id", "marked on the phone") for mark in spots]
             for name in ("ignoradas", "noAves") for position, spots in sorted((settings.get(name) or {}).items())}
    return {"marked spots": marks,
            "orders noted as carried out": json.loads(stored["localStorage"].get("pajaritos-ordenes", "{}")),
            "finder in the settings": settings.get("buscador"),
            "the home server's notice": stay.notice,
            "reloads after the order to update": stay.reloads,
            "chosen settings at the end of the stay": {name: settings.get(name)
                                                       for name in home_visit.CHOSEN_SETTINGS}}


def describe(side, stay):
    """Turns what a stay left behind into the Formats to compare."""
    stored = json.loads(side.without_version(json.dumps(stay.stored, ensure_ascii=False)))
    shapes, spelled_as, blobs, stores = Shapes(), {}, [], {}
    for key, text in stored["localStorage"].items():
        spelled_as[f"localStorage '{key}'"] = [key]
        shapes.add((f"localStorage '{key}'",), text)
    for name, database in stored["databases"].items():
        for store_name, store in database["stores"].items():
            store_named = f"database {name} version {database['version']}, store {store_name}"
            stores[store_named] = f"key path {store['keyPath']}"
            for record in store["records"]:
                label = _record_label(record["key"], stay.held_before)
                where = f"database {name}, store {store_name}, record {label}"
                spelled_as[where] = [piece for piece in label.replace(HELD_BEFORE, "").split(NUMBER) if piece]
                shapes.add((where,), record["value"])
                blobs += _blobs_in(record["value"], where)
    requests_seen = {}
    for request in stay.requests:
        path = request["path"].lstrip("/")
        name = f"{request['method']} {path}"
        requests_seen[name] = requests_seen.get(name, 0) + 1
        spelled_as[name] = [path]
        parameters = {"?" + parameter: side.without_version(value) if isinstance(value, str) else value
                      for parameter, value in request["query"].items()}
        body = request.get("json", "bytes" if request["body_bytes"] else "none")
        shapes.add_named((name,), "request", {**parameters, "body": body})
    content_types = {f"content type of {request.replace('/_', '_')}": types
                     for request, types in stay.content_types.items()}
    exact = {**stores, "cache names": stored["cacheNames"], **content_types, **_left_by_answers(stay, stored)}
    return Formats(shapes, spelled_as, exact, requests_seen, blobs,
                   [side.without_version(error) for error in stay.page_errors], stay)


def record(browser, side):
    """Runs the scripted stay on `side` and returns its Formats."""
    return describe(side, home_visit.stay(browser, side))


def _knows(source, spelled_as):
    """Tells, for a place, whether an app's source writes the name the place ends with."""
    def knows(place):
        if len(place) == 1:
            return all(piece in source for piece in spelled_as.get(place[0], ()))
        return spells(source, place[-1][1:])
    return knows


def varying_places(path):
    """{(place, way of varying): what was seen} from a list of the places where the base varies between two of
    its own stays: a JSON object whose "places" are {"place", "how", "seen"}."""
    listed = json.loads(pathlib.Path(path).read_text(encoding="utf-8"))["places"]
    unknown = [entry for entry in listed if entry["how"] not in WAYS_TO_VARY or not entry.get("seen")]
    if unknown:
        raise ValueError(f"{path}: an entry with no known way of varying or no measurement: {unknown[0]}")
    return {(entry["place"], entry["how"]): entry["seen"] for entry in listed}


def doubts_between(base, candidate, base_source, candidate_source):
    """Returns (differences, doubts) of two Formats' shapes and words, before any list of places is held to them."""
    spelled_as = {**base.spelled_as, **candidate.spelled_as}
    differences, doubts = compare_kinds(base.shapes, candidate.shapes, _knows(base_source, spelled_as),
                                        _knows(candidate_source, spelled_as))
    word_differences, word_doubts = compare_words(base.shapes.words(), candidate.shapes.words(), base_source,
                                                  candidate_source)
    return differences + word_differences, doubts + word_doubts


def compare(base, candidate, base_source, candidate_source, varying=None):
    """Returns (differences, not_compared): two lists of sentences.

    `varying` is what `varying_places` returns: a doubt at a place it names for that way of varying is not
    compared; any other doubt is a difference.
    """
    varying = varying or {}
    differences, doubts = doubts_between(base, candidate, base_source, candidate_source)
    not_compared = [doubt.sentence for doubt in doubts if (doubt.place, doubt.how) in varying]
    differences += [f"{doubt.sentence}; the base does not vary there" for doubt in doubts
                    if (doubt.place, doubt.how) not in varying]
    for what in sorted(set(base.exact) | set(candidate.exact)):
        if what.startswith("content type of ") and not (what in base.exact and what in candidate.exact):
            # a request only one side made is already reported with the shapes
            continue
        ours, theirs = base.exact.get(what, "nothing"), candidate.exact.get(what, "nothing")
        if ours != theirs:
            differences.append(f"{what}: base {json.dumps(ours, ensure_ascii=False)}, "
                               f"candidate {json.dumps(theirs, ensure_ascii=False)}")
    if sorted(set(base.page_errors)) != sorted(set(candidate.page_errors)):
        differences.append(f"page errors: base {sorted(set(base.page_errors))}, "
                           f"candidate {sorted(set(candidate.page_errors))}")
    return differences, not_compared
