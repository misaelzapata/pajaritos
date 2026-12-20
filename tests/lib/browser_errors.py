"""Playwright's error classes, for the libraries that the rule checks of tests/unit import.

Those checks start no browser and run on computers without Playwright. There nothing can raise Playwright's errors,
so two plain classes of the same names stand in, and an `except` clause that names them never matches.
"""
try:
    from playwright.sync_api import Error, TimeoutError
except ModuleNotFoundError:
    class Error(Exception):
        """Playwright's base error; Playwright is not installed here."""

    class TimeoutError(Error):
        """Playwright's time-out; Playwright is not installed here."""
