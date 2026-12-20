"""Several differences planted in one copy of an app, and whether a check found each of them where it shows.

A check that walks every screen takes minutes per copy, so it plants all its differences in one copy. Each of them
must then show in some screens, looks or languages only: the same run proves that the check finds every one and
reports nothing where nothing was planted.
"""
import dataclasses

from planted_app import Plant, planted_copy


@dataclasses.dataclass(frozen=True)
class Planted:
    """One difference: a text of the app's source, what the copy holds in its place, and what the check must
    report because of it, in the check's own terms."""

    name: str
    old: str
    new: str
    shows: object


def copy_with_all(app_dir, copy_dir, planted):
    """Writes `copy_dir`: the app with every planted difference in it. Returns `copy_dir`."""
    together = Plant("every planted difference of the check", tuple((item.old, item.new) for item in planted))
    return planted_copy(app_dir, copy_dir, together)


def result_line(planted, differences, found, explains):
    """The last line of a planted check, and whether it passed.

    found(item, differences) says whether the differences hold what a planted item must show;
    explains(item, difference) says whether the item accounts for one difference.
    """
    missed = [item.name for item in planted if not found(item, differences)]
    unplanted = [difference for difference in differences if not any(explains(item, difference) for item in planted)]
    for item in planted:
        print(f"planted: {item.name}: {'NOT FOUND' if item.name in missed else 'found'}")
    for difference in unplanted[:20]:
        print(f"  nobody planted: {difference}")
    if not missed and not unplanted:
        return True, f"RESULT: PASS · {len(planted)} planted differences, each found where it shows and nowhere else"
    return False, (f"RESULT: FAIL · {len(missed)} of {len(planted)} planted differences not found · "
                   f"{len(unplanted)} differences nobody planted")
