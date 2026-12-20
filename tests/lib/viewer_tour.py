"""A tour of Multivista's viewer on a home's real visits: every kind of screen a person reaches, each once, for the checks
that read a whole screen (tests/e2e/viewer_density_check.py, tests/e2e/owner_removed_check.py).

    tour(page, on_screen)

Inicio; a phone's screen; Visitas on «Hoy», «Esta semana», «Este mes», with a species, with a camera, «Sin confirmar»
and «Nuevas»; the «Especie» and «Cámara» menus open (on a phone, the «Filtros» sheet); a visit's photo, its video and
«Dónde lo vio», and «Pantalla completa» on a computer; Favoritas; Estadísticas on «Hoy» and with a camera; «Ajustes»
and «Acerca de». on_screen(name, first) is called once the page has drawn each, with the selector of the screen's first
content (the first visit tile, the picture, the statistics' first card) or None for a sheet. A state the data does not
offer (no species to choose, a single camera, no favourites) is left out.
"""
from viewer_filters import open_menu
from viewer_screens_walk import PAINT_MS, VISIT_PHOTO_MS, click, click_key, keys, poll_after

FIRST_TILE = "#visits .visit-tile, #visits .box.empty, #visits .day-line"
FIRST_PICTURE = "#visitDialog #visitStage"
FIRST_CARD = "#stats > *"
FIRST_HOME = "#todaysBest .best-visit, #todaysBest, #phones .phone-card"
FIRST_PHONE = "#phoneFrame"


def _menu_keys(page, list_id):
    """The entries of a filter menu's list but «Todas», most visits first."""
    return [key for key in keys(page, list_id) if not key.endswith("|")]


def _choose(page, list_id, key):
    click_key(page, list_id, key)


def _close_menu(page):
    page.keyboard.press("Escape")
    page.wait_for_timeout(PAINT_MS)


def _visit(page, on_screen, computer):
    if not page.locator("#visits .visit-tile-poster").count():
        return
    page.evaluate("() => document.querySelector('#visits .visit-tile-poster').click()")
    page.wait_for_timeout(VISIT_PHOTO_MS * 2)
    on_screen("a visit · photo", FIRST_PICTURE)
    page.evaluate("() => document.getElementById('visitPlay').click()")
    page.wait_for_timeout(VISIT_PHOTO_MS * 2)
    on_screen("a visit · video", FIRST_PICTURE)
    page.evaluate("() => document.getElementById('visitPlay').click()")
    page.evaluate("() => document.getElementById('visitShowWhere').click()")
    page.wait_for_timeout(VISIT_PHOTO_MS * 2)
    on_screen("a visit · where it was seen", FIRST_PICTURE)
    page.evaluate("() => document.getElementById('visitPlaceDone').click()")
    page.wait_for_timeout(PAINT_MS)
    if computer and page.locator("#visitFullScreen").is_visible():
        page.click("#visitFullScreen")
        page.wait_for_timeout(VISIT_PHOTO_MS)
        on_screen("a visit · full screen", FIRST_PICTURE)
        page.keyboard.press("Escape")
        page.wait_for_timeout(PAINT_MS)
    page.evaluate("() => document.getElementById('visitClose').click()")
    page.wait_for_timeout(PAINT_MS * 2)


def tour(page, on_screen):
    computer = page.viewport_size["width"] >= 760
    click(page, "#go-home")
    on_screen("Inicio", FIRST_HOME)
    phones = page.evaluate("() => [...document.querySelectorAll('#phones .phone-card-open')].map(b => b.dataset.open)")
    if phones:
        click_key(page, "#phones", "open|" + phones[0])
        on_screen("a phone's screen", FIRST_PHONE)
        click(page, "#backButton")

    click(page, "#go-visits")
    on_screen("Visitas · Hoy", FIRST_TILE)
    for period in ("semana", "mes"):
        key = f"visitDayFilter|{period}"
        if key in keys(page, "#visitDayFilter"):
            click_key(page, "#visitDayFilter", key)
            on_screen(f"Visitas · {period}", FIRST_TILE)
    species = _menu_keys(page, "#speciesFilter")
    if species and open_menu(page, "species"):
        on_screen("Visitas · the species menu" if computer else "Visitas · the filters sheet", None)
        _close_menu(page)
        _choose(page, "#speciesFilter", species[0])
        on_screen("Visitas · a species", FIRST_TILE)
        _choose(page, "#speciesFilter", "species|")
    cameras = _menu_keys(page, "#cameraFilter")
    if cameras:
        if computer and open_menu(page, "camera"):
            on_screen("Visitas · the camera menu", None)
            _close_menu(page)
        _choose(page, "#cameraFilter", cameras[0])
        on_screen("Visitas · a camera", FIRST_TILE)
        _visit(page, on_screen, computer)
        _choose(page, "#cameraFilter", "camera|")
    if "visitDayFilter|unconfirmed" in keys(page, "#visitDayFilter"):
        click_key(page, "#visitDayFilter", "visitDayFilter|unconfirmed")
        on_screen("Visitas · Sin confirmar", FIRST_TILE)
        click_key(page, "#visitDayFilter", "visitDayFilter|unconfirmed")
    click_key(page, "#visitDayFilter", "visitDayFilter|hoy")
    if not page.evaluate("() => document.getElementById('showNewVisits').disabled"):
        click(page, "#showNewVisits")
        on_screen("Visitas · Nuevas", FIRST_TILE)
        click(page, "#showAllVisits")
    if not cameras:
        _visit(page, on_screen, computer)

    if page.evaluate("() => !document.getElementById('favoritesBadge').hidden"):
        click(page, "#go-favorites")
        on_screen("Favoritas", FIRST_TILE)

    click(page, "#go-stats")
    on_screen("Estadísticas · Hoy", FIRST_CARD)
    if cameras:
        poll_after(page, lambda: page.evaluate("k => { const b = [...document.querySelectorAll('#cameraFilter button')]"
                                               ".find(b => b.dataset.focus === k); if (b) b.click(); }", cameras[0]))
        on_screen("Estadísticas · a camera", FIRST_CARD)
        _choose(page, "#cameraFilter", "camera|")

    for button, close, name in (("#settingsButton", "#settingsClose", "Ajustes"), ("#aboutButton", "#aboutClose", "Acerca de")):
        page.evaluate("s => document.querySelector(s).click()", button)
        page.wait_for_timeout(PAINT_MS * 2)
        on_screen(name, None)
        page.evaluate("s => document.querySelector(s).click()", close)
        page.wait_for_timeout(PAINT_MS)
