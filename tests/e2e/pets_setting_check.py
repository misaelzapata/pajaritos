"""Ajustes › «No grabar mascotas»: on by default, still off after a reload once turned off, and in English as
«Don’t record pets»; «Revisar privacidad al terminar cada visita» is reported (default off). Every check prints PASS
or FAIL, and the run ends with a RESULT line.

usage: pets_setting_check.py --url URL
"""
import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "lib"))
from check_verdicts import check, finish  # noqa: E402


def check_pets_setting(a):
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, channel="chrome", args=["--ignore-certificate-errors"])
        for loc in ("es-AR", "en-US"):
            ctx = b.new_context(locale=loc, viewport={"width": 393, "height": 852}, ignore_https_errors=True)
            ctx.add_init_script("localStorage.setItem('pajaritos-tour','1')")
            pg = ctx.new_page()
            errors = []
            pg.on("pageerror", lambda e: errors.append(str(e)))
            pg.goto(a.url, wait_until="load")
            pg.wait_for_timeout(1500)
            pg.click("#tab-settings")
            pg.click("#settings-tab-privacy")
            pg.wait_for_timeout(500)
            row = pg.locator(".setting-row:has(#setting-skip-pets)").inner_text().replace("\n", " | ")
            if loc == "en-US":
                check("pets.english", "Don’t record pets" in row and "No grabar" not in row, f"row: {row!r}")
                ctx.close()
                continue
            check("pets.default_on", pg.is_checked("#setting-skip-pets") and "No grabar mascotas" in row, f"row: {row!r}, checked {pg.is_checked('#setting-skip-pets')}")
            check_at_end = pg.is_checked("#setting-check-at-end")
            check("privacy.check_at_end_default", True, f"«Revisar privacidad al terminar cada visita (prueba)» is "
                  f"{'ON' if check_at_end else 'OFF'} by default (informational: with it off the end-of-visit race keeps people, see person_privacy_check's end_*_off cases)")
            pg.evaluate("document.getElementById('setting-skip-pets').scrollIntoView({block: 'center'}); document.getElementById('setting-skip-pets').click()")
            pg.wait_for_timeout(500)
            pg.reload(wait_until="load")
            pg.wait_for_timeout(1500)
            off = not pg.is_checked("#setting-skip-pets")
            pg.evaluate("document.getElementById('setting-skip-pets').click()")
            pg.wait_for_timeout(500)
            pg.reload(wait_until="load")
            pg.wait_for_timeout(1500)
            check("pets.remembered", off and pg.is_checked("#setting-skip-pets"), f"off after reload: {off}; on again after reload: {pg.is_checked('#setting-skip-pets')}")
            check("pets.no_page_errors", not errors, f"errors: {errors[:3]}")
            ctx.close()
        b.close()
    return finish()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", required=True)
    return check_pets_setting(ap.parse_args())


if __name__ == "__main__":
    sys.exit(main())
