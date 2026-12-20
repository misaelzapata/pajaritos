"""The shape of a value: which names it has and what kind of thing is under each, to any depth.

Two versions of the app that store or send the same formats give the same shapes, whatever the numbers, times
and texts are. A `Shapes` walks values and files, for every place in them, the kinds of thing found there; a
text that holds JSON is opened and walked too, because the names inside it are part of the format.

A place is a tuple of steps, for example ("POST _video", "?cong", "(JSON)", ".huecos", "[]", "[]"): the
parameter `cong` of that request holds JSON whose `huecos` is a list of lists.

For the places that hold one of a few words (`mp4`, `vivo`, `nada`), the words seen are filed as well.

Rules for comparing two runs. Two runs never see exactly the same things (what the camera showed decides whether
a visit has a species, a second photo, a box to send), so some places vary between two runs of one app. Those are
measured once, by comparing runs of the base with each other, and kept as a list of places, each with the way it
varies. This file reports such a place as a `Doubt`; the caller holds it against that list.
  - a place both sides wrote with different kinds of thing is a difference;
  - each of these is a Doubt, and so a difference unless the list names its place for that same way of varying:
      ABSENT     a place one side wrote and the other did not;
      EMPTY      a place where one side held only nothing (null, an empty list, an empty text);
      SOMETIMES  a place one side wrote in every value of its parent and the other only in some;
      WORDS      a place where the two sides said different words, each of which the other side's source writes;
  - a name only one side wrote is a difference outright when the other side's source does not write that name at
    all, or when it stands in place of another: under one parent, a name only the base wrote and a name only the
    candidate wrote, of the same kind, each there every time and at least SEVERAL times. This finds a rename even
    at a place that varies;
  - a word only one side said is a difference outright when the other side's source does not write it as a text
    of its own, between quotes (a word of a comment or of a sentence does not count), or when the two sides have
    no word in common at that place.
"""
import collections
import json
import re

# A value that stands for "nothing here": what is under it cannot be seen in that run.
NOTHING = frozenset({"null", "undefined", "empty text", "empty list"})
# Steps that a kind brings with it: when one is missing, the kinds of the place above already differ.
INSIDE_STEPS = ("(JSON)", "[]")
WORD = re.compile(r"[a-z][a-z0-9_-]{0,23}")
NUMBER_TEXT = re.compile(r"-?\d+(?:[.,]\d+)?")
DATA_ADDRESS = re.compile(r"data:([\w/+.-]+)[;,]")
MOST_WORDS = 8
SEVERAL = 2

ABSENT, EMPTY, SOMETIMES, WORDS = "absent", "empty", "sometimes", "words"
WAYS_TO_VARY = (ABSENT, EMPTY, SOMETIMES, WORDS)

# A place where two runs differ in a way two runs of the base can differ too: `place` as `said` writes it, `how`
# one of WAYS_TO_VARY, and the sentence that reports it.
Doubt = collections.namedtuple("Doubt", "place how sentence")


class Shapes:
    """The kinds found at every place of the values walked so far, and the words of the places that hold words."""

    def __init__(self):
        self.kinds = collections.defaultdict(set)
        # how many values were filed at a place, and how many of them had names of their own
        self.seen = collections.Counter()
        self.with_names = collections.Counter()
        self._words = collections.defaultdict(set)
        self._free_text = set()

    def add(self, place, value):
        """Walks `value`, found at `place` (a tuple of steps)."""
        self.seen[place] += 1
        if value is None:
            self.kinds[place].add("null")
        elif isinstance(value, bool):
            self.kinds[place].add("boolean")
        elif isinstance(value, (int, float)):
            self.kinds[place].add("number")
        elif isinstance(value, str):
            self._add_text(place, value)
        elif isinstance(value, list):
            self.kinds[place].add("list" if value else "empty list")
            for item in value:
                self.add(place + ("[]",), item)
        elif isinstance(value, dict):
            self._add_object(place, value)
        else:
            raise TypeError(f"{type(value).__name__} at {place}")

    def add_named(self, place, kind, parts):
        """Files a thing that is not a JSON value but has named parts: `parts` is {step: value}."""
        self.seen[place] += 1
        self.with_names[place] += 1
        self.kinds[place].add(kind)
        for step, value in parts.items():
            self.add(place + (step,), value)

    def _add_object(self, place, value):
        if set(value) == {"(blob)"}:
            blob = value["(blob)"]
            self.kinds[place].add(f"Blob {blob['type'] or 'with no type'}{'' if blob['size'] else ', empty'}")
        elif len(value) == 1 and next(iter(value)) in ("(undefined)", "(date)", "(bytes)"):
            self.kinds[place].add(next(iter(value)).strip("()"))
        else:
            self.add_named(place, "object", {"." + name: item for name, item in value.items()})
            self.seen[place] -= 1

    def _add_text(self, place, text):
        if text[:1] in "{[":
            try:
                inside = json.loads(text)
            except ValueError:
                inside = None
            if isinstance(inside, (dict, list)):
                self.kinds[place].add("JSON")
                self.add(place + ("(JSON)",), inside)
                return
        address = DATA_ADDRESS.match(text)
        if address:
            self.kinds[place].add(f"data address {address.group(1)}")
        elif not text:
            self.kinds[place].add("empty text")
        elif NUMBER_TEXT.fullmatch(text):
            self.kinds[place].add("number as text")
        else:
            self.kinds[place].add("text")
            if WORD.fullmatch(text):
                self._words[place].add(text)
            else:
                self._free_text.add(place)

    def words(self):
        """{place: its words} for the places where every text was a word, and there were only a few."""
        return {place: words for place, words in self._words.items()
                if place not in self._free_text and len(words) <= MOST_WORDS}

    def how_often(self, place):
        """(how many values of its parent had this place, how many values of its parent had names)."""
        return self.seen[place], self.with_names[place[:-1]]

    def every_time(self, place):
        """Was `place` written in every value of its parent that had names? Never true of a place with no parent."""
        written, parents = self.how_often(place)
        return len(place) > 1 and written == parents > 0


def said(place):
    """A place as a person reads it."""
    return place[0] + "".join(step if step[:1] in ".[" else " " + step for step in place[1:])


def spells(source, name):
    """Does an app's source write `name` as a text or a name of its own (not as a piece of a longer one)?"""
    return re.search(rf"(?<![\w$-]){re.escape(name)}(?![\w$-])", source) is not None


def spells_as_text(source, word):
    """Does an app's source write `word` as a whole text, between quotes?"""
    return re.search(rf"""(['"`]){re.escape(word)}\1""", source) is not None


def _in_place_of_another(base, candidate, parent, only_base, only_candidate):
    """Of the names only one side wrote under `parent`, the ones that stand in place of a name of the other side.

    Returns (base places, candidate places): each was there every time its parent had names, at least SEVERAL
    times, and has a counterpart of the same kind on the other side.
    """
    def always(shapes, places):
        return [place for place in places if shapes.seen[place] == shapes.with_names[parent] >= SEVERAL]

    def kinds(shapes, place):
        return frozenset(shapes.kinds[place] - NOTHING)

    base_always, candidate_always = always(base, only_base), always(candidate, only_candidate)
    base_kinds = {kinds(base, place) for place in base_always}
    candidate_kinds = {kinds(candidate, place) for place in candidate_always}
    return ([place for place in base_always if kinds(base, place) in candidate_kinds],
            [place for place in candidate_always if kinds(candidate, place) in base_kinds])


def _times(shapes, place):
    """How often a place was written, in words."""
    written, parents = shapes.how_often(place)
    return f"{written} of {parents} times" if len(place) > 1 else f"{written} times"


def _sometimes(base, candidate, place):
    """The Doubt for a place one side wrote in every value of its parent and the other only in some, or None."""
    if base.every_time(place) == candidate.every_time(place):
        return None
    always, sometimes = ("the base", "the candidate") if base.every_time(place) else ("the candidate", "the base")
    return Doubt(said(place), SOMETIMES,
                 f"{said(place)}: in the base {_times(base, place)}, in the candidate {_times(candidate, place)}: "
                 f"every time in {always}, only sometimes in {sometimes}")


def compare_kinds(base, candidate, base_knows, candidate_knows):
    """Returns (differences, doubts) for two Shapes: sentences, and the Doubts the caller decides on.

    `base_knows(place)` and `candidate_knows(place)` tell whether that side's source writes the name the place
    ends with: see the rules at the top of this file.
    """
    differences, doubts = [], []
    # {parent: (names only the base wrote, names only the candidate wrote)}, and the Doubt of each, kept for the
    # ones that turn out to stand in place of no other name
    one_sided, absent = collections.defaultdict(lambda: ([], [])), {}
    for place in sorted(set(base.kinds) | set(candidate.kinds)):
        ours, theirs = base.kinds.get(place), candidate.kinds.get(place)
        if ours and theirs:
            line = f"{said(place)}: base {' or '.join(sorted(ours))}, candidate {' or '.join(sorted(theirs))}"
            if ours - NOTHING and theirs - NOTHING and ours - NOTHING != theirs - NOTHING:
                differences.append(line)
            elif ours - NOTHING != theirs - NOTHING:
                doubts.append(Doubt(said(place), EMPTY, f"{line}: one side held nothing there"))
            elif _sometimes(base, candidate, place):
                doubts.append(_sometimes(base, candidate, place))
            continue
        has, lacks, having, lacking, lacking_knows = (
            (base, candidate, "the base", "the candidate", candidate_knows) if ours
            else (candidate, base, "the candidate", "the base", base_knows))
        parent = place[:-1]
        # Where the other side had nothing with names at the parent, the parent's own line says so already.
        reported_above = parent and not lacks.with_names[parent]
        if reported_above or place[-1] in INSIDE_STEPS:
            continue
        line = f"{said(place)} ({' or '.join(sorted(has.kinds[place]))})"
        one_sided[parent][0 if ours else 1].append(place)
        if lacking_knows(place):
            absent[place] = Doubt(said(place), ABSENT,
                                  f"{line}: in {having} {_times(has, place)}, never in {lacking}")
        else:
            differences.append(f"{line}: not in {lacking}, whose source does not write the name")
    for parent, (only_base, only_candidate) in sorted(one_sided.items()):
        ours, theirs = _in_place_of_another(base, candidate, parent, only_base, only_candidate)
        if ours:
            named = lambda places: ", ".join(place[-1] for place in places)
            differences.append(
                f"{said(parent)}: {named(ours)} in the base every time ({base.with_names[parent]} times) and never "
                f"in the candidate, {named(theirs)} in the candidate every time ({candidate.with_names[parent]} "
                f"times) and never in the base: one name in place of the other")
        doubts += [absent[place] for place in only_base + only_candidate
                   if place in absent and place not in ours + theirs]
    return differences, doubts


def compare_words(base, candidate, base_source, candidate_source):
    """Returns (differences, doubts) for two `Shapes.words()` and the two apps' sources."""
    differences, doubts = [], []
    for place in sorted(set(base) & set(candidate)):
        ours, theirs = base[place], candidate[place]
        if ours == theirs:
            continue
        line = f"{said(place)}: words of the base {sorted(ours)}, of the candidate {sorted(theirs)}"
        unknown_to_candidate = [word for word in ours - theirs if not spells_as_text(candidate_source, word)]
        unknown_to_base = [word for word in theirs - ours if not spells_as_text(base_source, word)]
        if unknown_to_candidate or unknown_to_base or not (ours & theirs):
            differences.append(line)
        else:
            doubts.append(Doubt(said(place), WORDS, f"{line}: each side's source writes the other's words"))
    return differences, doubts
