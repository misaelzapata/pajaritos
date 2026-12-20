"""Chrome, WebKit or Firefox for a check, started only when the computer has memory for it.

Rules: one browser per check, closed when the check ends whatever happened. Chrome is the installed one
       (guarded_chrome.py); the other two are Playwright's own builds. Their pages open in Spanish unless the check
       names another language (page_language.py).
"""
import contextlib

import page_language
from guarded_chrome import launch_chrome
from memory_guard import wait_for_memory

BROWSERS = ("chrome", "webkit", "firefox")


def launch_browser(playwright, name, chrome_arguments=()):
    """Start the selected headless browser after checking available memory."""
    if name == "chrome":
        return launch_chrome(playwright, chrome_arguments)
    page_language.pin_spanish()
    wait_for_memory()
    return getattr(playwright, name).launch(headless=True)


@contextlib.contextmanager
def browser(playwright, name, chrome_arguments=()):
    """Yields the headless browser called `name`, one of BROWSERS."""
    started = launch_browser(playwright, name, chrome_arguments)
    try:
        yield started
    finally:
        started.close()
