"""The language a check's pages open in: Spanish (es-AR) unless the check asks for another with `locale=`.

The app and Multivista's viewer follow the browser's language when nobody chose one, and a check's browser starts in
the test computer's language (English under run_all.sh's LC_ALL=C.UTF-8), so a check that names no language would see
the English page while it looks for the Spanish words. pin_spanish() gives every new context and page of Playwright's
browsers es-AR by default; a check that wants English still passes locale="en-US". The guarded launchers call it
before they start a browser, so the rules checks that import them without Playwright still load.

    page_language.pin_spanish()  # before the check's first new_context or new_page
"""
LOCALE = "es-AR"


def _in_spanish(open_pages):
    def opened(self, *args, **kwargs):
        kwargs.setdefault("locale", LOCALE)
        return open_pages(self, *args, **kwargs)
    opened.in_spanish = True
    return opened


def pin_spanish():
    from playwright.sync_api import Browser
    for name in ("new_context", "new_page"):
        if not getattr(getattr(Browser, name), "in_spanish", False):
            setattr(Browser, name, _in_spanish(getattr(Browser, name)))
