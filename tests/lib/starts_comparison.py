"""Two apps compared start by start: the loop the load trace and the start state share, and its report.

A check gives a `record(browser, side, start)` and a `compare(base_record, candidate_record)` that returns
(differences, not_compared), two lists of sentences. Recording and comparing are apart, so the base is recorded
once however many candidates it is compared with. A difference a reviewer accepted (accepted_differences.py) is
kept apart from the ones that count.
"""
import dataclasses

from accepted_differences import Accepted, said
from page_starts import EIGHT_STARTS, Start


@dataclasses.dataclass
class StartComparison:
    start: Start
    differences: list
    not_compared: list
    accepted: list = dataclasses.field(default_factory=list)   # (sentence, entry)


def record_starts(browser, side, record, starts=EIGHT_STARTS):
    records = []
    for number, start in enumerate(starts, 1):
        print(f"  recording the {side.name}, start {number} of {len(starts)}: {start.name}", flush=True)
        records.append(record(browser, side, start))
    return records


def compare_starts(base_records, candidate_records, compare, starts=EIGHT_STARTS, accepted=None):
    """One StartComparison per start; the differences `accepted` names are moved to its `accepted`."""
    accepted = accepted or Accepted([], None)
    comparisons = []
    for start, base, candidate in zip(starts, base_records, candidate_records):
        differences, not_compared = compare(base, candidate)
        counted, named = accepted.split(differences)
        comparisons.append(StartComparison(start, counted, not_compared, named))
    return comparisons


def print_comparisons(comparisons, most_per_start=12):
    """One line per start, then its differences. Returns how many differences there are in all."""
    for number, comparison in enumerate(comparisons, 1):
        found = len(comparison.differences)
        verdict = "the same" if not found else f"{found} difference{'s' if found != 1 else ''}"
        skipped = f" · {len(comparison.not_compared)} not compared" if comparison.not_compared else ""
        skipped += f" · {len(comparison.accepted)} accepted" if comparison.accepted else ""
        print(f"start {number} · {comparison.start.name}: {verdict}{skipped}")
        for difference in comparison.differences[:most_per_start]:
            print(f"    differs: {difference}")
        if found > most_per_start:
            print(f"    … and {found - most_per_start} more")
        for note in comparison.not_compared[:most_per_start]:
            print(f"    not compared: {note}")
        for sentence, entry in comparison.accepted[:most_per_start]:
            print(f"    {said(sentence, entry)}")
    return sum(len(comparison.differences) for comparison in comparisons)


def result_line(comparisons):
    """The last line of a check: the one a table of results shows."""
    differing = [number for number, comparison in enumerate(comparisons, 1) if comparison.differences]
    not_compared = sum(len(comparison.not_compared) for comparison in comparisons)
    accepted = sum(len(comparison.accepted) for comparison in comparisons)
    tail = f" · {not_compared} not compared" if not_compared else ""
    tail += f" · {accepted} accepted" if accepted else ""
    if differing:
        total = sum(len(comparison.differences) for comparison in comparisons)
        return f"RESULT: FAIL · {total} differences, in starts {', '.join(map(str, differing))}{tail}"
    return f"RESULT: PASS · {len(comparisons)} starts, no difference{tail}"


@dataclasses.dataclass(frozen=True)
class Expectation:
    """A planted difference and how a check must report it.

    `says` is a piece of the sentence the check must print for it, or a tuple of pieces that must each be in a
    sentence of their own start. `acts_in(start)` tells the starts in which the planted text runs at all: the
    check must find the difference in each of those and none in the others.
    """

    plant: object
    says: object
    acts_in: object
    where: str

    @property
    def pieces(self):
        return (self.says,) if isinstance(self.says, str) else tuple(self.says)


def _missing_pieces(expectation, comparison):
    return [piece for piece in expectation.pieces
            if not any(piece in difference for difference in comparison.differences)]


def find_planted(expectation, comparisons):
    """Prints how one planted difference was reported. Returns True when it was found exactly where it acts."""
    found_in, missed_in, extra_in = [], [], []
    for number, comparison in enumerate(comparisons, 1):
        if expectation.acts_in(comparison.start):
            (missed_in if _missing_pieces(expectation, comparison) else found_in).append(number)
        elif comparison.differences:
            extra_in.append(number)
    print(f"planted: {expectation.plant.name}")
    print(f"    acts in {expectation.where}; found in starts {', '.join(map(str, found_in)) or 'none'}")
    for piece in expectation.pieces:
        named = [difference for comparison in comparisons for difference in comparison.differences
                 if piece in difference]
        if named:
            print(f"    the check says: {named[0][:400]}")
    if missed_in:
        print(f"    NOT FOUND in starts {', '.join(map(str, missed_in))}, where it acts:")
        for number in missed_in:
            print(f"      start {number} lacks: {', '.join(_missing_pieces(expectation, comparisons[number - 1]))}")
    if extra_in:
        print(f"    a difference was reported in starts {', '.join(map(str, extra_in))}, where it does not act:")
        for number in extra_in:
            print(f"      start {number}: {comparisons[number - 1].differences[0][:300]}")
    return bool(found_in) and not missed_in and not extra_in
