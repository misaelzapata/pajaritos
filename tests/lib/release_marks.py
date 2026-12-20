"""The release of every answer of an update check, and the one assertion made of them: no mix.

An answer is marked with the releases that hold exactly its bytes at its path: by content, so the mark is true
whichever host sent the answer and whatever the host said about it. A file that is the same in two releases is
marked with both, and bytes that no release holds at that path are marked with none.

A holder is anything that keeps answers together: a page with the files it is given, the cache of one version,
what a host sent while it served one release. No mix: the answers of every holder are all of one release.

A check that knows the faults of today's app compares the whole set of its findings with them: a second fault in
a row that already has one is a new fault, and is seen.
"""
import dataclasses

from releases import path_in_release

SHOWN_PER_GROUP = 3


@dataclasses.dataclass(frozen=True)
class Marked:
    """One answer: who holds it, what it is in a few words, and the names of the releases it is marked with."""

    holder: str
    what: str
    releases: frozenset


def releases_holding(path, file_digest, releases):
    """The names of the releases that hold these bytes at this path."""
    path = path_in_release(path)
    return frozenset(release.name for release in releases if release.digests.get(path) == file_digest)


def releases_listing(path, releases):
    return [release for release in releases if path_in_release(path) in release.digests]


def common_releases(marked, holder):
    """The names of the releases that every answer of a holder is marked with. Empty: a mix, or no answers."""
    held = [item.releases for item in marked if item.holder == holder]
    return frozenset.intersection(*held) if held else frozenset()


def mixes(marked):
    """One line for every holder whose answers are not all of one release. No line means no mix."""
    lines = []
    for holder in dict.fromkeys(item.holder for item in marked):
        if common_releases(marked, holder):
            continue
        groups = {}
        for item in marked:
            if item.holder == holder:
                groups.setdefault(item.releases, []).append(item.what)
        parts = []
        for names, whats in groups.items():
            shown = ", ".join(whats[:SHOWN_PER_GROUP]) + (f" and {len(whats) - SHOWN_PER_GROUP} more"
                                                          if len(whats) > SHOWN_PER_GROUP else "")
            parts.append(f"{shown}: {' or '.join(sorted(names)) if names else 'bytes of no release'}")
        lines.append(f"MIX in {holder} · " + " · ".join(parts))
    return lines


def compared_with_today(findings, today):
    """Compares the findings of a row with the faults today's app gives in it. `today` holds one text per fault,
    which the line of that fault holds; an empty `today` is a whole row. Each finding answers for one fault.

    Returns (new, gone): the findings that answer for none of today's faults (a new fault, or one more of a kind
    than today), and the texts of today's faults that no finding answers for. Both empty: the row is as today."""
    gone = list(today)
    new = []
    for finding in findings:
        fault = next((text for text in gone if text in finding), None)
        if fault is None:
            new.append(finding)
        else:
            gone.remove(fault)
    return new, gone
