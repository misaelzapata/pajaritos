"""The texts of every screen of two apps, compared (equivalence check D4).

The two sides are taken through the screen walk (screen_walk.py) in step, as a phone and as a computer, in Spanish
and in English. On every screen the check reads every text node of the page and every label kept in an attribute
(text_items_probe.js), shown or not, and compares the two lists in order: the text, its kind, and whether it is
shown.

Rules: where an element sits in the document is not compared, so a text that keeps its words and its turn may
       move. Each side's own version is made equal first. A time the app measured on the computer (how long a
       look of the finder takes) is written as "# ms": it differs between two runs of one app.
"""
import difflib
import re

import screen_walk
import walk_devices

TEXT_ITEMS = (screen_walk.LIB / "text_items_probe.js").read_text(encoding="utf-8")
LANGUAGES = ("es", "en")
MEASURED_TIME = re.compile(r"\d+(?:[.,]\d+)? ms\b")


def texts_of(page, side):
    """The text items of the page as it is now, without what is not compared."""
    items = page.evaluate(TEXT_ITEMS)
    for item in items:
        item["text"] = MEASURED_TIME.sub("# ms", side.without_version(item["text"]))
    return items


def differences_between(base, candidate):
    """Compares two lists of text items in order; yields (kind, text in the base, text in the candidate, place).

    A text that only one side has comes with None for the other. A text that both have, shown in one and not in
    the other, comes with "(shown)" or "(not shown)" after it. The kind and the place are the base's when the
    base has the text; where the two sides hold texts of two kinds in one turn, the kind names both.
    """
    def key(item):
        return (item["kind"], item["text"], item["shown"])

    def worded(item):
        return item["text"] + (" (shown)" if item["shown"] else " (not shown)")

    matcher = difflib.SequenceMatcher(None, [key(i) for i in base], [key(i) for i in candidate], autojunk=False)
    for change, base_from, base_to, candidate_from, candidate_to in matcher.get_opcodes():
        if change == "equal":
            continue
        ours, theirs = base[base_from:base_to], candidate[candidate_from:candidate_to]
        for position in range(max(len(ours), len(theirs))):
            mine = ours[position] if position < len(ours) else None
            other = theirs[position] if position < len(theirs) else None
            first = mine or other
            if mine and other and mine["kind"] != other["kind"]:
                kinds = f"{mine['kind']} in the base, {other['kind']} in the candidate"
                yield kinds, mine["text"], other["text"], mine["place"]
            elif mine and other and mine["text"] == other["text"]:
                yield mine["kind"], worded(mine), worded(other), mine["place"]
            else:
                yield first["kind"], mine and mine["text"], other and other["text"], first["place"]


def walk_and_compare(browser, device, language, sides, media):
    """One walk of both sides; returns its differences, each a dictionary."""
    where = {"device": device.name, "language": language}
    found = []
    both = screen_walk.open_both(browser, device, language)
    try:
        for screen in screen_walk.walk_both(both, sides, media, device):
            items = {name: texts_of(page, sides[name]) for name, page in both.pages.items()}
            for kind, base, candidate, place in differences_between(items["base"], items["candidate"]):
                found.append({**where, "screen": screen, "kind": kind, "base": base, "candidate": candidate,
                              "place": place})
            print(f"  {device.name}, {language}: {screen}: {len(items['base'])} texts", flush=True)
    except screen_walk.WalkStopped as stopped:
        print(f"  {stopped}", flush=True)
        went_on = {"base": "went on", "candidate": "went on", stopped.side: f"stopped: {stopped.error}"}
        found.append({**where, "screen": stopped.after, "kind": "walk", **went_on})
    finally:
        both.close()
    for side, error in both.errors_of_one_side_only():
        found.append({**where, "screen": "any", "kind": "page error", "base": None, "candidate": None, side: error})
    return found


def compare(browser, browser_name, sides, media):
    """Every walk of D4 in one started browser: the phone and the computer, in each language."""
    differences = []
    for device in walk_devices.devices_of(browser_name):
        for language in LANGUAGES:
            differences += walk_and_compare(browser, device, language, sides, media)
    return differences


def one_difference(difference):
    """One difference in a sentence, with its element and its screen: what a list of accepted differences reads."""
    d = difference
    element = f" · at {d['place']}" if d.get("place") else ""
    return (f"{d['language']} · {d['kind']} · base [{d['base']}] · candidate [{d['candidate']}]{element} · "
            f"{d['screen']} ({d['device']})")


def by_text(differences):
    """One sentence per different text, with its element and the screens it was found on."""
    found_on = {}
    for d in differences:
        found_on.setdefault((d["language"], d["kind"], d["base"], d["candidate"]), []).append(d)
    for (language, kind, base, candidate), group in found_on.items():
        first = group[0]
        element = f" · at {first['place']}" if first.get("place") else ""
        screens = f"{first['screen']} ({first['device']})"
        others = len({(d["device"], d["screen"]) for d in group}) - 1
        if others:
            screens += f" and {others} more screens"
        yield f"{language} · {kind} · base [{base}] · candidate [{candidate}]{element} · {screens}"
