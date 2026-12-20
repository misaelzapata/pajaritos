"""The shapes of the log lines two apps send during the same scripted stay at home, compared (equivalence check D6).

Multivista, its viewer and the tests read some of the lines the app logs. Each side spends the stay of
home_visit.py several times, in turns, and the shapes of the lines it logged are compared.

Rules: the shape of a line is what the phone said, without the clock it starts with, with every number written
       as "#". An item that repeats in a comma-separated list is left out: how many recorders a visit used is a
       count, like any other number.
       The app joins the parts of a line with " · ". Each part is a shape of its own, named with the line's first
       part: a line that is worded a little differently in every stay (one photo or several, a recorder more)
       still has parts that every stay shows, and through them it is compared.
       A line that depends on how busy the computer is, or on what the finder made of the clip that time, comes
       in some stays only. A difference is a shape that every stay of one side showed and no stay of the other.
       Two stays cannot tell a line that always comes from one that often comes, so for as long as such a shape
       is left each side spends one more stay, up to MOST_STAYS: by then a line that comes in half of the stays
       is taken for a difference in one run of five hundred. Every other shape that some stay lacked is listed
       with the stays it came in, and not compared.
"""
import re

import home_visit
from recording_home_server import LOG_LINE_PATH

# The phone's clock before what it said in a line it sends, "09:41:05 " (an hour of one digit is read too).
LINE_CLOCK = re.compile(r"^\d{1,2}:\d\d:\d\d ")
# A sign belongs to its number where no word stands right before it: "-3" is one number, "11-30" is two.
NUMBER = re.compile(r"(?:(?<!\w)-)?\d+(?:[.,]-?\d+)*")
PART_SEPARATOR = " · "
OTHER_PARTS = "[...]"
FIRST_STAYS = 2
MOST_STAYS = 5


def shape(line):
    items = NUMBER.sub("#", LINE_CLOCK.sub("", line, count=1)).split(", ")
    return ", ".join(item for position, item in enumerate(items) if item not in items[:position])


def with_parts(whole):
    """The shape of a line, and one shape for each part after its first: "first part · [...] · that part"."""
    first, *others = whole.split(PART_SEPARATOR)
    return {whole, *(PART_SEPARATOR.join((first, OTHER_PARTS, part)) for part in others)}


def shapes_of(stay):
    """The shapes one stay logged: of every line, and of every part of a line of several parts."""
    lines = [request["text"] for request in stay.requests if request["path"] == LOG_LINE_PATH]
    return set().union(*(with_parts(shape(line)) for line in lines))


def stays_of_both(browser, sides, first=FIRST_STAYS, most=MOST_STAYS):
    """Each side spends the stay `first` times, in turns, and then once more for as long as a shape is a
    difference, up to `most` times. Returns {side name: the set of shapes of each stay}.

    `browser` has the clip as its camera (home_visit.camera_arguments). Raises home_visit.VisitFailed when a stay
    does not get to its end.
    """
    shapes = {name: [] for name in sides}
    for number in range(1, most + 1):
        for name, side in sides.items():
            shapes[name].append(shapes_of(home_visit.stay(browser, side)))
            print(f"  stay {number} of the {name}: {len(shapes[name][-1])} shapes", flush=True)
        if number < first:
            continue
        one_sided = len(compare(shapes)[0])
        if not one_sided:
            break
        if number < most:
            print(f"  {one_sided} shapes on one side only after {number} stays: each side spends one more", flush=True)
    return shapes


def compare(shapes):
    """Returns (differences, the shapes every stay of both sides showed, the shapes some stay lacked).

    A difference is {"only in": side name, "shape": the shape}. A shape some stay lacked is {"shape": the shape,
    "base": how many stays of the base it came in, "candidate": how many of the candidate}.
    """
    steady = {name: set.intersection(*stays) for name, stays in shapes.items()}
    seen = {name: set.union(*stays) for name, stays in shapes.items()}
    differences = [{"only in": "base", "shape": s} for s in sorted(steady["base"] - seen["candidate"])]
    differences += [{"only in": "candidate", "shape": s} for s in sorted(steady["candidate"] - seen["base"])]
    steady_on_both = steady["base"] & steady["candidate"]
    one_sided = {difference["shape"] for difference in differences}
    in_some_stays_only = [
        {"shape": s, **{name: sum(s in stay for stay in stays) for name, stays in shapes.items()}}
        for s in sorted((seen["base"] | seen["candidate"]) - steady_on_both - one_sided)]
    return differences, sorted(steady_on_both), in_some_stays_only


def as_sentence(difference):
    return f"only the {difference['only in']} logs: {difference['shape']}"


def as_note(lacking, shapes):
    """The sentence for a shape some stay lacked: the stays of each side it came in, and the shape."""
    return (f"in {lacking['base']} of {len(shapes['base'])} stays of the base and {lacking['candidate']} of "
            f"{len(shapes['candidate'])} of the candidate: {lacking['shape']}")
