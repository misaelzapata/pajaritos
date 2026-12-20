"""Proof that the carried profile check (D7) finds a difference: seven faults are planted in copies of the base,
one each.

  - a field lost when a stored visit is read (the bird's box): a codec that drops a field, on the reading side;
  - a field lost when a change is written (the save state): the same on the writing side. The base, opening
    the profile afterwards, offers one visit less to delete;
  - a change written into the visit's own record, with its video, instead of beside it: Safari deletes the
    video of a record that is written again, so no stored visit may ever be;
  - a command word translated on one side only: the commands already done are looked up under English words,
    so the update the home server ordered long ago runs again;
  - a download not recognised: the button that deletes the saved visits deletes one visit less;
  - a download taken for a copy in the folder: with little room left, the app deletes one visit more;
  - the stored settings not restored: every control keeps its default. The profile holds every setting away
    from its default, so the settings tab differs when the copy opens.

usage: carried_profile_planted_check.py --base APP_DIR --profiles DIR [--overlay DIR] [--only-profile NAME]
                                        [--only FAULT ...] [--observations DIR] [--work DIR]
  --profiles      the folder tests/fixtures/profiles/build_carried_profiles.py wrote
  --overlay       a folder with files the app lacks in the repository (models)
  --only-profile  the copy the faults are tried on (default: after-v106, which holds what each fault needs)
  --only          names of the faults to plant; default: all
  --observations  keeps every observation there as JSON, and reads the base's from there when it is of the
                  same app and profile
  --work          where the planted copies are written (default: a temporary folder, removed at the end)

Each copy is observed and compared with the base exactly as carried_profile_check.py compares a candidate. A
fault counts as found when the comparison reports a difference at every place the fault names, and, for a
fault that changes which visits are deleted, when the sets of deleted visits differ by exactly one. The faults
replace texts of the base's own code, so they are kept with the fixtures: tests/fixtures/profiles/
carried_profile_faults.json. Exit status: 0 when every fault is found, 1 otherwise, 2 when an app did not get
through the profile.
"""
import argparse
import collections
import contextlib
import json
import pathlib
import re
import sys
import tempfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "lib"))

from playwright.sync_api import sync_playwright

from carried_profile import ObservationFailed, carried_profiles, compare, observation_of
from memory_guard import LowMemory
from planted_app import Plant, planted_copy
from structure_diff import describe

# The copy that went through every version holds what each fault needs.
DEFAULT_PROFILE = "after-v106"

# name -> what: the fault in a sentence; changes: the (old, new) texts of the base's source; found_at: patterns
# of the paths where the comparison must report a difference; deleted_visits_differ_by_one_in: the scenario
# whose deleted visits must differ by exactly one.
FAULTS_FILE = pathlib.Path(__file__).resolve().parents[2] / "fixtures" / "profiles" / "carried_profile_faults.json"
FAULTS = json.loads(FAULTS_FILE.read_text(encoding="utf-8"))


def arguments():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--base", required=True)
    parser.add_argument("--profiles", required=True)
    parser.add_argument("--overlay")
    parser.add_argument("--only-profile", default=DEFAULT_PROFILE)
    parser.add_argument("--only", nargs="*", choices=sorted(FAULTS))
    parser.add_argument("--observations")
    parser.add_argument("--work")
    return parser.parse_args()


def one_apart(base, candidate, place):
    for part in place.split("/"):
        base, candidate = base[part], candidate[part]
    return len(set(base["deleted"]) ^ set(candidate["deleted"])) == 1


def missing_proof(fault, base, candidate, counted):
    """What the comparison failed to show for this fault; empty when it found everything."""
    paths = [difference[0] for difference in counted]
    missing = [pattern for pattern in fault["found_at"] if not any(re.search(pattern, path) for path in paths)]
    place = fault.get("deleted_visits_differ_by_one_in")
    if place and not one_apart(base, candidate, place):
        missing.append(f"the deleted visits of {place} do not differ by exactly one")
    return missing


def places(counted):
    """Where the differences are, in a line: each scenario and what was observed there, with how many."""
    def place(path):
        return "/".join(re.sub(r"\[\+?\d+\]", "", part) for part in path.split("/")[1:3])
    found = collections.Counter(place(difference[0]) for difference in counted)
    return ", ".join(f"{name} ×{count}" for name, count in found.items())


def is_found(playwright, name, given, profile, base, work):
    """Plants one fault, observes the copy and prints what the comparison says about it."""
    fault = FAULTS[name]
    plant = Plant(fault["what"], tuple((old, new) for old, new in fault["changes"]))
    app = planted_copy(given.base, work / f"planted-{name}", plant)
    candidate = observation_of(playwright, app, given.base, profile, work / "planted", overlay_dir=given.overlay)
    if given.observations:
        kept = json.dumps({"observation": candidate}, ensure_ascii=False, indent=1)
        (pathlib.Path(given.observations) / f"{profile.name}.{name}.json").write_text(kept, encoding="utf-8")
    counted, _ = compare(base, candidate)
    missing = missing_proof(fault, base, candidate, counted)
    print(f"{'FAIL' if missing else 'PASS'} {name} ({fault['what']}): {len(counted)} differences", flush=True)
    for pattern in fault["found_at"]:
        for difference in [item for item in counted if re.search(pattern, item[0])][:1]:
            print("   " + describe(difference), flush=True)
    print(f"   all of them: {places(counted)}", flush=True)
    for item in missing:
        print(f"   NOT FOUND: {item}", flush=True)
    return not missing


def main():
    given = arguments()
    profiles = carried_profiles(given.profiles, [given.only_profile])
    if not profiles:
        print(f"RESULT: NOT RUN · no carried profile {given.only_profile} in {given.profiles}")
        return 2
    profile = profiles[0]
    kept = pathlib.Path(given.observations) / f"{profile.name}.base.json" if given.observations else None
    names = given.only or list(FAULTS)
    try:
        with contextlib.ExitStack() as stack:
            work = pathlib.Path(given.work or stack.enter_context(tempfile.TemporaryDirectory(prefix="planted_")))
            playwright = stack.enter_context(sync_playwright())
            print(f"carried profile, planted faults: base {given.base} on {profile.name}", flush=True)
            base = observation_of(playwright, given.base, given.base, profile, work / "base", kept, given.overlay)
            found = sum(is_found(playwright, name, given, profile, base, work) for name in names)
    except (ObservationFailed, LowMemory) as failure:
        print(f"RESULT: NOT RUN · {failure}")
        return 2
    print(f"RESULT: {'PASS' if found == len(names) else 'FAIL'} · {found} of {len(names)} planted faults found")
    return 0 if found == len(names) else 1


if __name__ == "__main__":
    sys.exit(main())
