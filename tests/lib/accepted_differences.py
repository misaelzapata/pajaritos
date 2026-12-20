"""Differences a reviewer accepted between the base and a candidate, each with its reason.

A step of the rebuild that changes something on purpose (an attribute added, a request parameter, an id) names
each difference it brings in a file of accepted differences, and the equivalence checks run with that file
(`--allowed FILE`). A difference an entry names is listed apart, with the entry's reason, and does not count;
every other difference counts as before.

The file is a JSON list of entries:
    {"check": "D2", "where": "<regular expression>", "why": "<the reason>", "since": "<the step>"}
`check` is the equivalence check the entry is for (D1 to D7). `where` is searched in the sentence the check prints
for one difference (in D7, in the path of the difference), so an entry names one kind of difference, not a check.

Rules: an entry with no reason, or whose expression matches an empty text, is refused: it would accept anything.
       An entry that named no difference in a run is reported, so a list does not keep what no candidate needs.
"""
import collections
import json
import pathlib
import re

CHECKS = ("D1", "D2", "D3", "D4", "D5", "D6", "D7")


def refusal(entry):
    """Why an entry cannot be used, or None."""
    if entry.get("check") not in CHECKS:
        return f"names no check of {', '.join(CHECKS)}"
    if not str(entry.get("why", "")).strip():
        return "gives no reason"
    try:
        pattern = re.compile(entry.get("where", ""))
    except re.error as error:
        return f"has no regular expression ({error})"
    if pattern.search(""):
        return "matches an empty text, so it would accept anything"
    return None


class Accepted:
    """The entries of a file of accepted differences that are for one check."""

    def __init__(self, entries, check):
        self.check = check
        self.entries = [entry for entry in entries if entry["check"] == check]
        self._used = collections.Counter()

    @classmethod
    def read(cls, path, check):
        """The entries of the file at `path` for `check`. With no path, no difference is accepted."""
        if not path:
            return cls([], check)
        entries = json.loads(pathlib.Path(path).read_text(encoding="utf-8"))
        for entry in entries:
            if refusal(entry):
                raise ValueError(f"{path}: an entry {refusal(entry)}: {json.dumps(entry, ensure_ascii=False)}")
        return cls(entries, check)

    def entry_for(self, sentence):
        """The first entry whose expression is found in `sentence`, or None."""
        for number, entry in enumerate(self.entries):
            if re.search(entry["where"], sentence):
                self._used[number] += 1
                return entry
        return None

    def split(self, differences, sentence=str):
        """Returns (counted, accepted): the differences no entry names, and (difference, entry) for the others.
        `sentence(difference)` is the text an entry's expression is searched in."""
        counted, accepted = [], []
        for difference in differences:
            entry = self.entry_for(sentence(difference))
            if entry:
                accepted.append((difference, entry))
            else:
                counted.append(difference)
        return counted, accepted

    def unused(self):
        """The entries that named no difference so far."""
        return [entry for number, entry in enumerate(self.entries) if not self._used[number]]

    def report(self):
        """Prints each entry once: how many differences it named, and its reason, or that it named none."""
        for number, entry in enumerate(self.entries):
            since = f"since step {entry['since']}: " if entry.get("since") else ""
            if self._used[number]:
                print(f"    accepted {self._used[number]} times, {since}{entry['where']} · because {entry['why']}")
            else:
                print(f"    accepted, not seen in this run, {since}{entry['where']}")


def said(sentence, entry):
    """An accepted difference as a check prints it; its reason is printed once, by `Accepted.report`."""
    return f"accepted: {sentence}"
