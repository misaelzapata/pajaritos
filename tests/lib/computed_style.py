"""The computed style of every element of two apps, compared (equivalence check D5).

The two sides are taken through the screen walk (screen_walk.py) in step, as a phone and as a computer. On every
screen each side is put through every look: the 15 sizes of the layout check in the light and in the dark theme of
the device, and the two themes once more chosen in the app's own setting. In each look the check takes the
computed style of every element of both pages (computed_styles_probe.js): every property, and those of its
pseudo-elements.

Rules: an element is paired with the one in the same place of the other side, not with the one of the same id or
       class, which may be renamed. Where the two documents differ, the children of a pair are matched by their
       tags, so an element that only one side has is reported once and the ones after it still pair up.
"""
import collections
import dataclasses
import difflib

import guarded_browser
import screen_walk
import walk_devices

COMPUTED_STYLES = (screen_walk.LIB / "computed_styles_probe.js").read_text(encoding="utf-8")
THEME_CHOICE = (screen_walk.LIB / "theme_choice.js").read_text(encoding="utf-8")
# One trip to the page per look: the theme is chosen, the page comes to rest, its styles are read.
IN_A_LOOK = f"""async ({{theme, quiet, styles}}) => {{
  const hasSetting = ({THEME_CHOICE})(theme);
  await ({screen_walk.QUIET_PAGE})(quiet);
  return {{hasSetting, elements: styles ? ({COMPUTED_STYLES})(styles) : null}};
}}"""
THEME_SETTING = '#setting-theme, #tema'
# The values of the theme setting, as the app stores them.
THEME_VALUES = {"device": "auto", "light": "claro", "dark": "oscuro"}
THEMES = ("light", "dark")
OTHER_THEME = {"light": "dark", "dark": "light"}
QUIET = {"quietMs": 80, "patienceMs": 3000}

ELEMENTS_READ = 25    # of the elements that differ in one look, how many are read property by property
TOO_MANY = 20000      # differences after which a device's walk stops: the two apps are plainly not the same


@dataclasses.dataclass(frozen=True)
class Look:
    """A size and a theme. The theme is the device's, or the one chosen in the app against the device's."""

    width: int
    height: int
    theme: str
    chosen_in_app: bool = False

    @property
    def name(self):
        return f"{self.width}x{self.height} {self.theme}" + (", chosen in the app" if self.chosen_in_app else "")

    @property
    def theme_of_device(self):
        return OTHER_THEME[self.theme] if self.chosen_in_app else self.theme

    @property
    def theme_setting(self):
        return THEME_VALUES[self.theme if self.chosen_in_app else "device"]


def looks_of(device):
    """Every look of a device. The first is the one its contexts are opened in, and the walk is done in."""
    looks = [Look(width, height, theme) for theme in THEMES for width, height in device.sizes]
    # The app has two sets of rules for the dark theme: one for a dark device, one for its own setting.
    width, height = device.sizes[0]
    return looks + [Look(width, height, theme, chosen_in_app=True) for theme in reversed(THEMES)]


def in_look(page, side, look, before, read_styles=True):
    """Takes the page from the look `before` to `look` and lets it come to rest.

    Returns (whether the page has the theme setting, its elements' styles as computed_styles_probe.js gives them).
    """
    if (look.width, look.height) != (before.width, before.height):
        page.set_viewport_size({"width": look.width, "height": look.height})
    if look.theme_of_device != before.theme_of_device:
        page.emulate_media(color_scheme=look.theme_of_device)
    answer = page.evaluate(IN_A_LOOK, {"theme": [THEME_SETTING, look.theme_setting], "quiet": QUIET,
                                       "styles": {"ownAddress": side.url, "full": None} if read_styles else None})
    return answer["hasSetting"], answer["elements"]


def paired_by_place(base, candidate):
    """Pairs the elements of two lists of [parent, tag, fingerprint].

    Returns (pairs, only in the base, only in the candidate), as positions. An element that only one side has
    stands for everything inside it.
    """
    def children_of(elements):
        children = collections.defaultdict(list)
        for position, (parent, _tag, _fingerprint) in enumerate(elements):
            children[parent].append(position)
        return children

    ours, theirs = children_of(base), children_of(candidate)
    pairs, only_base, only_candidate = [], [], []
    waiting = [(0, 0)]
    while waiting:
        mine, other = waiting.pop()
        pairs.append((mine, other))
        mine_children, other_children = ours[mine], theirs[other]
        tags = difflib.SequenceMatcher(None, [base[c][1] for c in mine_children],
                                       [candidate[c][1] for c in other_children], autojunk=False)
        for change, mine_from, mine_to, other_from, other_to in tags.get_opcodes():
            if change == "equal":
                waiting.extend(zip(mine_children[mine_from:mine_to], other_children[other_from:other_to]))
            else:
                only_base.extend(mine_children[mine_from:mine_to])
                only_candidate.extend(other_children[other_from:other_to])
    return sorted(pairs), sorted(only_base), sorted(only_candidate)


def place_of(elements, position):
    """An element's place as a person reads it, like "body > main > section[2] > p"."""
    steps = []
    while position > 0:
        parent, tag, _fingerprint = elements[position]
        alike = [p for p, (its_parent, its_tag, _f) in enumerate(elements) if its_parent == parent and its_tag == tag]
        steps.append(tag + (f"[{alike.index(position) + 1}]" if len(alike) > 1 else ""))
        position = parent
    return " > ".join(reversed(steps)) or "html"


def differences_between(pages, sides, base, candidate):
    """Compares what two pages gave in one look, reading from the pages the elements that differ.

    Yields (element, property, value in the base, value in the candidate).
    """
    def read(name, positions):
        return pages[name].evaluate(COMPUTED_STYLES, {"ownAddress": sides[name].url, "full": positions})

    pairs, only_base, only_candidate = paired_by_place(base, candidate)
    differing = [(mine, other) for mine, other in pairs if base[mine][2] != candidate[other][2]]
    shown = differing[:ELEMENTS_READ]
    ours = read("base", [mine for mine, _ in shown] + only_base[:ELEMENTS_READ])
    theirs = read("candidate", [other for _, other in shown] + only_candidate[:ELEMENTS_READ])
    for mine, other in shown:
        element = f"{ours[str(mine)]['label']} at {place_of(base, mine)}"
        style, other_style = ours[str(mine)]["style"], theirs[str(other)]["style"]
        for name in dict.fromkeys([*style, *other_style]):
            if style.get(name) != other_style.get(name):
                yield element, name, style.get(name), other_style.get(name)
    if len(differing) > len(shown):
        yield "more elements", "(not read)", len(differing) - len(shown), len(differing) - len(shown)
    for position in only_base[:ELEMENTS_READ]:
        yield f"{ours[str(position)]['label']} at {place_of(base, position)}", "(element)", "there", None
    for position in only_candidate[:ELEMENTS_READ]:
        yield f"{theirs[str(position)]['label']} at {place_of(candidate, position)}", "(element)", None, "there"


def walk_and_compare(browser, device, sides, media):
    """One walk of both sides as `device`, every screen in every look; returns its differences, each a dictionary."""
    found = []
    looks = looks_of(device)
    both = screen_walk.open_both(browser, device)

    def note(screen, look, element, name, base, candidate):
        found.append({"device": device.name, "screen": screen, "look": look.name if look else None,
                      "width": look.width if look else None, "theme": look.theme if look else None,
                      "chosen in app": look.chosen_in_app if look else None,
                      "element": element, "property": name, "base": base, "candidate": candidate})

    try:
        for screen in screen_walk.walk_both(both, sides, media, device):
            noted = len(found)
            before = looks[0]
            for look in looks:
                seen = {name: in_look(page, sides[name], look, before) for name, page in both.pages.items()}
                before = look
                has_setting = all(has for has, _elements in seen.values())
                base, candidate = seen["base"][1], seen["candidate"][1]
                # A page without the theme setting (the licenses) has no theme chosen in the app.
                if base != candidate and (has_setting or not look.chosen_in_app):
                    for difference in differences_between(both.pages, sides, base, candidate):
                        note(screen, look, *difference)
            for name, page in both.pages.items():
                in_look(page, sides[name], looks[0], before, read_styles=False)
            print(f"  {device.name}: {screen}: {len(looks)} looks, {len(found) - noted} differences", flush=True)
            if len(found) > TOO_MANY:
                note(screen, None, "the walk", "(stopped)", "too many differences", "too many differences")
                break
    except screen_walk.WalkStopped as stopped:
        print(f"  {stopped}", flush=True)
        went_on = {"base": "went on", "candidate": "went on", stopped.side: f"stopped: {stopped.error}"}
        note(stopped.after, None, "the walk", "(stopped)", went_on["base"], went_on["candidate"])
    finally:
        both.close()
    for side, error in both.errors_of_one_side_only():
        note("any", None, "the page", "(error)", error if side == "base" else None,
             error if side == "candidate" else None)
    return found


def compare(playwright, browser_names, sides, media):
    """Every walk of D5: the phone and the computer of each browser, one browser at a time."""
    differences = []
    for browser_name in browser_names:
        with guarded_browser.browser(playwright, browser_name) as browser:
            for device in walk_devices.devices_of(browser_name):
                differences += walk_and_compare(browser, device, sides, media)
    return differences


def one_difference(difference):
    """One difference in a sentence, with its screen and its look: what a list of accepted differences reads."""
    d = difference
    return (f"{d['element']} · {d['property']}: [{d['base']}] in the base, [{d['candidate']}] in the candidate · "
            f"[{d['screen']}] at {d['look']} ({d['device']})")


def by_element_and_property(differences):
    """One sentence per element and property that differs, with one example and how often it was found."""
    groups = collections.defaultdict(list)
    for d in differences:
        groups[(d["element"], d["property"])].append(d)
    for (element, name), group in groups.items():
        first = group[0]
        screens = len({(d["device"], d["screen"]) for d in group})
        yield (f"{element} · {name}: [{first['base']}] in the base, [{first['candidate']}] in the candidate · "
               f"{len(group)} times on {screens} screens, first on [{first['screen']}] at {first['look']} "
               f"({first['device']})")
