"""Multivista on the public site gives the phones a code for the public app, from the site's app and from its
password-protected test copy alike. The site's stand-in serves the app at /app/ and the same app at /_/dev/, and the
engine's links name the test copy (--direct-app), as a test engine's may. From each Multivista page, /_/dev/multivista/
and /app/multivista/, signed in with a one-time link of its own, «Agregar teléfono» from the top bar and from Ajustes
shows a drawn code on top of the page whose link opens /app/, never Multivista's page or the test copy; a fresh phone
that opens it asks the computer to join from /app/, and the computer allows it.

usage: multivista_qr_check.py --engine <multivista binary> --app <app folder> --browser chrome|webkit
                              [--executable <browser binary>] [--work <folder>]
  --engine      the Go engine built from its branch (multivista/: go generate ./internal/assets, go build ./cmd/multivista)
  --executable  the browser's own binary (a Playwright build), instead of the installed Chrome or Playwright's default
Prints ok or FAIL per step and RESULT: PASS or FAIL; the exit status is 0 only when every step passed.
"""
import argparse
import pathlib
import sys
import tempfile
import urllib.parse

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))
from computer_page_check import ASKING, TOKEN_KEY, answered_status, failures, ok, wait_for
from direct_engine import OpenBuildEngine
from direct_site import serve_app, without_code, without_codes
from guarded_browser import launch_browser

PUBLIC_APP = "app/"
TEST_COPY = "_/dev/"
PAGES = (TEST_COPY + "multivista/", PUBLIC_APP + "multivista/")


def site_folder(app, work):
    """A folder that holds the app twice, as the public site does: at /app/ and at /_/dev/."""
    site = work / "site"
    (site / "_").mkdir(parents=True, exist_ok=True)
    for link in (site / "app", site / "_" / "dev"):
        if not link.exists():
            link.symlink_to(app, target_is_directory=True)
    return site


def shown_code(computer, site, how):
    """The link of the code the sheet shows, checked: on the public app, drawn, on top of the page."""
    # the sheet empties its code when it opens: a drawn one is this opening's, whatever link the last one left
    wait_for(lambda: computer.evaluate("() => !!document.querySelector('#addPhoneCode svg path')"), page=computer)
    code = computer.locator("#addPhoneCode").get_attribute("data-link") or ""
    fields = urllib.parse.parse_qs(urllib.parse.urlsplit(code).fragment)
    ok(code.startswith(site + PUBLIC_APP + "#") and {"i", "e", "a", "u", "f"} <= fields.keys() and "c" not in fields,
       f"{how}: the code opens the public app with an invitation", without_code(code))
    seen = computer.evaluate("""() => {
        const holder = document.getElementById('addPhoneCode'), box = holder.getBoundingClientRect();
        const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        const name = top ? top.tagName.toLowerCase() + (top.id ? '#' + top.id : '') : 'nothing';
        return { drawn: !!holder.querySelector('svg path'), width: box.width, onTop: !!top && holder.contains(top), name };
    }""")
    ok(seen["drawn"] and seen["width"] > 0 and seen["onTop"], f"{how}: the code is drawn on top of the page",
       f"{seen['width']:.0f} px wide, {seen['name']} at its centre")
    return code


def join_with(computer, phone, code, site):
    """A fresh phone opens the code; the computer sees it ask and allows it."""
    phone.goto(code)
    asking = wait_for(lambda: computer.evaluate(
        "() => [...document.querySelectorAll('#addPhoneRequests p')].map((p) => p.textContent).join(' | ')"),
        60, computer)
    ok(asking and asking.startswith(ASKING), "a fresh phone that opens the code asks to join", asking)
    ok(phone.url.startswith(site + PUBLIC_APP), "the phone is on the public app", without_code(phone.url))
    if not asking:
        return
    computer.get_by_role("button", name="Permitir", exact=True).click()
    ok(wait_for(lambda: phone.evaluate("(key) => localStorage.getItem(key)", TOKEN_KEY), 60, phone),
       "the phone the computer allowed keeps its token")


def check_page(engine, started, site, page_path, work):
    print(f"-- Multivista at /{page_path}", flush=True)
    fragment = urllib.parse.urlsplit(engine.computer_link()).fragment
    ok(fragment and "c=" in fragment, "`multivista qr` gives a computer's link with a sign-in code")
    computer_context = started.new_context(locale="es-AR", viewport={"width": 1280, "height": 900})
    phone_context = started.new_context(locale="es-AR", viewport={"width": 390, "height": 844})
    try:
        computer = computer_context.new_page()
        computer.goto(site + page_path + "#" + fragment)
        ok(wait_for(lambda: answered_status(computer), 60, computer), "Multivista signs in and shows the computer")
        computer.click("#addPhoneButton")
        code = shown_code(computer, site, "from the top bar")
        computer.screenshot(path=str(work / f"{page_path.replace('/', '-')}top-bar.png"))
        if code:
            join_with(computer, phone_context.new_page(), code, site)
        computer.click("#addPhoneClose")
        computer.click("#settingsButton")
        computer.click("[data-settings-pair]")
        shown_code(computer, site, "from Ajustes")
        computer.screenshot(path=str(work / f"{page_path.replace('/', '-')}ajustes.png"))
    finally:
        computer_context.close()
        phone_context.close()


def launch(playwright, name, executable):
    if not executable:
        return launch_browser(playwright, name)
    kind = playwright.chromium if name == "chrome" else playwright.webkit
    return kind.launch(headless=True, executable_path=executable)


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--engine", required=True)
    parser.add_argument("--app", required=True)
    parser.add_argument("--browser", choices=("chrome", "webkit"), required=True)
    parser.add_argument("--executable")
    parser.add_argument("--work")
    arguments = parser.parse_args()
    app = pathlib.Path(arguments.app).resolve()
    with tempfile.TemporaryDirectory(prefix="multivista_qr_check_") as temporary:
        work = pathlib.Path(arguments.work or temporary)
        work.mkdir(parents=True, exist_ok=True)
        files, site = serve_app(site_folder(app, work))
        engine = OpenBuildEngine(arguments.engine, app, work / "data", site + TEST_COPY)
        try:
            with sync_playwright() as playwright:
                started = launch(playwright, arguments.browser, arguments.executable)
                try:
                    for page_path in PAGES:
                        check_page(engine, started, site, page_path, work)
                finally:
                    started.close()
        except Exception as error:
            ok(False, "the check ran to its end", without_codes(repr(error)))
        finally:
            engine.stop()
            files.shutdown()
            if failures:
                print("".join(engine.lines[-40:]), flush=True)
    print("RESULT:", "FAIL " + " | ".join(failures) if failures else "PASS")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
