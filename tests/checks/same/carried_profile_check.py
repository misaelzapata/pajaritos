"""Equivalence check D7, the carried profile: base and candidate read what the old versions stored.

The same writes do not prove the same reads. A profile written by app v92 to v104 is what the family's phones
hold: each app opens copies of it, and must show, play, send and delete the same; then the candidate writes one
change and the base opens that copy again. tests/lib/carried_profile.py says what is observed.

usage: carried_profile_check.py --base APP_DIR --candidate APP_DIR --profiles DIR [--overlay DIR]
                                [--only NAME ...] [--allowed FILE] [--observations DIR] [--work DIR]
  --profiles      the folder tests/fixtures/profiles/build_carried_profiles.py wrote
  --overlay       a folder with files both apps lack in the repository (models), served for both
  --only          names of the copies to open (after-v92, after-v97, after-v103, after-v104); default: all
  --allowed       a JSON list of differences a reviewer accepted, each with its reason
                  (tests/lib/accepted_differences.py; here `where` is searched in a difference's path): listed
                  apart and not counted
  --observations  keeps each observation there as JSON, and reads the base's from there when it is of the
                  same app and profile
  --work          where the copies of the profiles are opened (default: a temporary folder, removed at the end)

Prints one line per profile with its differences, and a RESULT line. Exit status: 0 when no difference counts,
1 otherwise, 2 when an app did not get through a profile. One browser at a time.
"""
import argparse
import contextlib
import json
import pathlib
import sys
import tempfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "lib"))

from playwright.sync_api import sync_playwright

from accepted_differences import Accepted
from carried_profile import ObservationFailed, carried_profiles, compare, observation_of
from memory_guard import LowMemory
from structure_diff import describe

SHOWN_DIFFERENCES = 40


def arguments():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--base", required=True)
    parser.add_argument("--candidate", required=True)
    parser.add_argument("--profiles", required=True)
    parser.add_argument("--overlay")
    parser.add_argument("--only", nargs="*")
    parser.add_argument("--allowed")
    parser.add_argument("--observations")
    parser.add_argument("--work")
    return parser.parse_args()


def kept_file(folder, profile, role):
    return pathlib.Path(folder) / f"{profile.name}.{role}.json" if folder else None


def check_profile(playwright, profile, given, allowed, work):
    """Observes both apps on one profile and prints what differs. Returns how many differences count."""
    base = observation_of(playwright, given.base, given.base, profile, work / "base",
                          kept_file(given.observations, profile, "base"), given.overlay)
    candidate = observation_of(playwright, given.candidate, given.base, profile, work / "candidate",
                               overlay_dir=given.overlay)
    if given.observations:
        kept = json.dumps({"observation": candidate}, ensure_ascii=False, indent=1)
        kept_file(given.observations, profile, "candidate").write_text(kept, encoding="utf-8")
    counted, accepted = compare(base, candidate, [entry["where"] for entry in allowed.entries])
    verdict = "PASS" if not counted else "FAIL"
    print(f"{verdict} {profile.name}: {len(profile.visit_ids)} visits of {', '.join(profile.manifest['versions'])}"
          f" · {len(counted)} differences, {len(accepted)} accepted", flush=True)
    for difference in counted[:SHOWN_DIFFERENCES]:
        print("   " + describe(difference), flush=True)
    if len(counted) > SHOWN_DIFFERENCES:
        print(f"   and {len(counted) - SHOWN_DIFFERENCES} more")
    for difference in accepted:
        allowed.entry_for(difference[0])
        print(f"   accepted: {difference[0]}")
    return len(counted)


def main():
    given = arguments()
    allowed = Accepted.read(given.allowed, "D7")
    profiles = carried_profiles(given.profiles, given.only)
    if not profiles:
        print(f"RESULT: NOT RUN · no carried profile in {given.profiles}")
        return 2
    try:
        with contextlib.ExitStack() as stack:
            work = pathlib.Path(given.work or stack.enter_context(tempfile.TemporaryDirectory(prefix="carried_")))
            playwright = stack.enter_context(sync_playwright())
            print(f"carried profile: base {given.base} against candidate {given.candidate}", flush=True)
            counts = [check_profile(playwright, profile, given, allowed, work) for profile in profiles]
    except (ObservationFailed, LowMemory) as failure:
        print(f"RESULT: NOT RUN · {failure}")
        return 2
    allowed.report()
    failed = sum(1 for count in counts if count)
    alike = len(profiles) - failed
    print(f"RESULT: {'PASS' if not failed else 'FAIL'} · {alike} of {len(profiles)} profiles read alike")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
