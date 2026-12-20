"""Chrome for a check, started only when the computer has memory for it.

Rules: one browser per check, closed when the check ends whatever happened. Each start of the app gets a fresh
       profile (a new context), so nothing one start stored reaches the next. Its pages open in Spanish unless the check
       names another language (page_language.py).
"""
import contextlib

import page_language
from memory_guard import wait_for_memory


def launch_chrome(playwright, arguments=()):
    """Start the installed Chrome after checking available memory."""
    page_language.pin_spanish()
    wait_for_memory()
    return playwright.chromium.launch(headless=True, channel="chrome", args=list(arguments))


@contextlib.contextmanager
def chrome(playwright, arguments=()):
    """Yields a headless Chrome (the installed one, not Playwright's Chromium: phones run Chrome)."""
    browser = launch_chrome(playwright, arguments)
    try:
        yield browser
    finally:
        browser.close()
