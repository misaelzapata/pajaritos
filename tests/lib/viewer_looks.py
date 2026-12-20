"""The Multivista viewer's looks, widths and languages for the checks that walk them, and a page opened in one look:
the style and the light-or-dark choice stored before the page starts, as a person's earlier choice would be, and four
made-up phones in the viewer's own status, so no phone is needed.
"""
import base64
import os
import pathlib
import re

# a look: the stored style and light-or-dark choice («claro», «oscuro», or none for the computer's), and what the
# page must then carry in data-theme, data-scheme and data-nav
LOOKS = {
    "calma-light": ("calma", "claro", "light", "side"),
    "calma-dark": ("calma", "oscuro", "dark", "side"),
    "vidrio": ("vidrio", "", "dark", "side"),
    "diario": ("diario", "", "light", "top"),
}
# the phone and computer widths the plans name, and the two where the navigation changes (760 and 1100)
HEIGHTS = {320: 640, 390: 844, 760: 1000, 1100: 800, 1369: 900, 1920: 1080}
PHONE_WIDTH = 760
LANGUAGES = ("es-AR", "en-US")
SECTIONS = ("home", "visits", "favorites", "stats")
LIB = pathlib.Path(__file__).resolve().parent
PIXEL = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=")
# (name, battery, what it saw, seconds since its last report)
PHONES = [("Patio", "78c", "bird - · no bird", 3), ("Ventana", "15", "bird 71 % · keeps recording", 3),
          ("Jardín", "na", "bird - · no bird", 7300), ("iPhone · e831", "62", "bird - · no bird", 3)]


def probe(name):
    """A probe of tests/lib, for page.evaluate."""
    return (LIB / f"{name}.js").read_text(encoding="utf-8")


def stored_look(look):
    """The script that stores a look's choices before the page's own first script reads them."""
    theme, scheme, _, _ = LOOKS[look]
    return (f"localStorage.setItem('viewer-theme', '{theme}'); localStorage.setItem('telModo', 'app');"
            + (f"localStorage.setItem('ver-tema', '{scheme}');" if scheme else ""))


def status_only(target):
    """Model a legacy engine for fixtures that supply visits through /_status.

    Return the unsupported-method response in the page. The real archive poll
    must fall back to status. Any other failed request remains a console error.
    """
    target.add_init_script("""(() => {
      const original = window.fetch.bind(window);
      window.fetch = (input, ...args) => {
        const url = new URL(input.url || input, location.href);
        if (url.origin === location.origin && url.pathname === '/_visits')
          return Promise.resolve(new Response(null, {status: 405}));
        return original(input, ...args);
      };
    })()""")


def with_phones(route):
    """The viewer's own status, with the four made-up phones in it."""
    try:
        # The synthetic phones are added to JSON. The viewer normally negotiates MessagePack.
        response = route.fetch(headers={**route.request.headers, "accept": "application/json"})
    except Exception:
        return  # the page closed while it asked
    if not response.ok:
        route.fulfill(response=response)
        return
    state = response.json()
    state["camaras"] = [{"cam": name, "t": caption, "hace": age, "f": f"12000{index}-looks-{index}.img",
                         "version": state.get("actual", ""), "bateria": battery}
                        for index, (name, battery, caption, age) in enumerate(PHONES)]
    route.fulfill(response=response, json=state)


# Playwright's WebKit reports an engine request cut by a reload or a closing page as «…/_status?… due to access control
# checks»: the browser's, not the page's error (as basic_features_check reads it)
CUT_REQUEST = re.compile(r"/_[a-z]\S* due to access control checks")


def open_look(browser, look, locale, width, **context_options):
    """A new browser context at `width`, in `look` and `locale`, with the made-up phones answered: (page, errors), the
    page not yet loaded and the errors and console errors it will gather. A look of None stores nothing."""
    context = browser.new_context(viewport={"width": width, "height": HEIGHTS.get(width, 900)}, locale=locale,
                                  ignore_https_errors=True, device_scale_factor=2 if width < PHONE_WIDTH else 1,
                                  is_mobile=width < PHONE_WIDTH, has_touch=width < PHONE_WIDTH, **context_options)
    if look:
        context.add_init_script(stored_look(look))
    # Only the home lane runs the Python viewer server. A standalone --viewer
    # points at Go by default and must exercise the real archive endpoint.
    if os.environ.get("VIEWER_TEST_SITE") == "home":
        status_only(context)
    else:
        context.route("**/_visits?*", with_phones)
    page = context.new_page()
    context.route("**/_status?*", with_phones)
    context.route("**/_shots/*-looks-*", lambda route: route.fulfill(content_type="image/png", body=PIXEL))
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: errors.append(message.text) if message.type == "error"
            and not CUT_REQUEST.search(message.text) else None)
    return page, errors


def look_of(page):
    """What the page wears: [data-theme, data-scheme, data-nav]."""
    return page.evaluate("['theme', 'scheme', 'nav'].map(name => document.documentElement.dataset[name])")


def close(page):
    # Finish the last status read before disposing the context and its API responses.
    page.context.unroute_all(behavior="wait")
    page.context.close()
