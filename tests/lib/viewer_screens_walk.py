"""Every screen of Multivista's viewer a person can reach, and its filter combinations, walked in one open page.

    walk(page, on_screen, combinations=True, visits_per_list=2)

Inicio, then each phone's screen and its species; Visitas with each period of the date row and «Sin confirmar», and
on each every species of the «Especie» menu («Sin identificar» too); «Nuevas»; each camera of the «Cámara» menu;
Favoritas; Estadísticas with each day; Ajustes and Acerca de. In each list it opens up to `visits_per_list` visits and
shows their photo, their video with «Seguimiento» on, and «Dónde lo vio». With combinations=False each chip is tried
alone on all days (every screen once, fewer lists).

on_screen(name) is called on every state once the page has drawn it. Each chip and menu entry is clicked by its own
button, found by its data-focus key (a menu's entries are drawn while it is closed); the page's answers are waited
for, not a fixed time alone.
"""
import re

# after a chip, the poll's answer and the page's paint of it
POLL_TIMEOUT_MS = 15000
PAINT_MS = 350
# a visit's page: its photo, its video's first frames and the track, the detection picture and its line
VISIT_PHOTO_MS = 600
VISIT_TRACK_MS = 1800
VISIT_WHERE_TIMEOUT_MS = 8000

KEYS_IN = "(container) => [...document.querySelectorAll(container + ' button')].filter(b => !b.disabled && !b.dataset.step && !b.dataset.focus?.endsWith('|pick'))" \
          ".map(b => b.dataset.focus).filter(Boolean)"
CLICK_KEY = "([container, key]) => { const b = [...document.querySelectorAll(container + ' button')]" \
            ".find(b => b.dataset.focus === key); if (b) b.click(); return !!b; }"


def poll_after(page, action):
    """Runs `action` and waits for the next answer to /_status and its paint."""
    try:
        with page.expect_response(lambda response: "/_status?" in response.url, timeout=POLL_TIMEOUT_MS):
            action()
    except Exception:
        pass  # a chip already on asks nothing new; the paint wait below still applies
    page.wait_for_timeout(PAINT_MS)


def keys(page, container):
    return page.evaluate(KEYS_IN, container)


def click_key(page, container, key):
    poll_after(page, lambda: page.evaluate(CLICK_KEY, [container, key]))


def click(page, selector):
    poll_after(page, lambda: page.evaluate("s => document.querySelector(s)?.click()", selector))


def label(key):
    """«species|Gorrión común» → «Gorrión común»: a chip's key as a screen's name."""
    return key.split("|", 1)[-1] or "all"


def open_visits(page, on_screen, screen, count):
    """The first `count` visits of the list on screen: as it opens, the video with its track, and where it was seen."""
    for index in range(count):
        posters = page.locator("#visits .visit-tile-poster")
        if index >= posters.count():
            return
        page.evaluate("i => document.querySelectorAll('#visits .visit-tile-poster')[i].click()", index)
        page.wait_for_timeout(VISIT_PHOTO_MS)
        name = page.evaluate("() => document.getElementById('visitName').getAttribute('aria-label')")
        on_screen(f"{screen} · visit {index + 1} ({name}) · as it opens")
        page.evaluate("() => { const b = document.getElementById('vTrackBtn');"
                      " if (!b.disabled && b.getAttribute('aria-checked') !== 'true') b.click(); }")
        page.wait_for_timeout(VISIT_TRACK_MS)
        on_screen(f"{screen} · visit {index + 1} ({name}) · video with its track")
        page.evaluate("() => document.getElementById('visitShowWhere').click()")
        try:
            page.wait_for_function("() => document.getElementById('visitPlaceLoading').hidden", timeout=VISIT_WHERE_TIMEOUT_MS)
        except Exception:
            pass
        page.wait_for_timeout(PAINT_MS)
        on_screen(f"{screen} · visit {index + 1} ({name}) · where it was seen")
        page.evaluate("() => document.getElementById('visitPlaceDone').click()")
        page.evaluate("() => document.getElementById('visitClose').click()")
        page.wait_for_timeout(PAINT_MS)


def species_chips(page, on_screen, screen, visits_per_list):
    """Each species chip of the list on screen, on and off again."""
    for key in [key for key in keys(page, "#speciesFilter") if key != "species|"]:
        click_key(page, "#speciesFilter", key)
        name = f"{screen} · {label(key)}"
        on_screen(name)
        open_visits(page, on_screen, name, visits_per_list)
        click_key(page, "#speciesFilter", "species|")


def walk(page, on_screen, combinations=True, visits_per_list=2):
    """Walks every screen of the viewer open in `page` (see the module's description)."""
    click(page, "#go-home")
    on_screen("Inicio")
    for phone in page.evaluate("() => [...document.querySelectorAll('#phones .phone-card-open')]"
                               ".map(b => b.dataset.open)"):
        click_key(page, "#phones", "open|" + phone)
        screen = f"phone {phone}"
        on_screen(screen)
        open_visits(page, on_screen, screen, 1)
        species_chips(page, on_screen, screen, 0)
        click(page, "#backButton")

    click(page, "#go-visits")
    day_keys = keys(page, "#visitDayFilter")
    all_days = next((key for key in day_keys if key.endswith("|todas")), None)
    for key in day_keys if combinations else [key for key in day_keys if key == all_days or key.endswith("|hoy")]:
        if all_days:
            click_key(page, "#speciesFilter", "species|")
        click_key(page, "#visitDayFilter", key)
        screen = f"Visitas · {label(key)}"
        on_screen(screen)
        open_visits(page, on_screen, screen, visits_per_list)
        species_chips(page, on_screen, screen, visits_per_list if combinations else 1)
        if key.endswith("|unconfirmed"):
            click_key(page, "#visitDayFilter", key)  # «Sin confirmar» is a switch: off again
    if all_days:
        click_key(page, "#visitDayFilter", all_days)
    for key in [key for key in keys(page, "#cameraFilter") if key != "camera|"]:
        click_key(page, "#cameraFilter", key)
        screen = f"Visitas · {label(all_days or 'today')} · {label(key)}"
        on_screen(screen)
        open_visits(page, on_screen, screen, 1)
        click_key(page, "#cameraFilter", "camera|")
    if page.evaluate("() => !document.getElementById('showNewVisits').disabled"):
        click(page, "#showNewVisits")
        on_screen("Visitas · Nuevas")
        open_visits(page, on_screen, "Visitas · Nuevas", visits_per_list)
        species_chips(page, on_screen, "Visitas · Nuevas", 1 if combinations else 0)
        click(page, "#showAllVisits")

    click(page, "#go-favorites")
    on_screen("Favoritas")
    open_visits(page, on_screen, "Favoritas", visits_per_list)

    click(page, "#go-stats")
    stats_days = keys(page, "#statsDayFilter")
    for key in stats_days if combinations else stats_days[-1:]:
        click_key(page, "#statsDayFilter", key)
        on_screen(f"Estadísticas · {label(key)}")

    for button, close in (("#settingsButton", "#settingsClose"), ("#aboutButton", "#aboutClose")):
        page.evaluate("s => document.querySelector(s).click()", button)
        page.wait_for_timeout(PAINT_MS)
        on_screen(re.sub(r"^#|Button$", "", button).capitalize())
        page.evaluate("s => document.querySelector(s).click()", close)
        page.wait_for_timeout(PAINT_MS)
