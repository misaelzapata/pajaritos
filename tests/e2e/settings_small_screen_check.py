"""Ajustes on a 320-px-wide phone: the device test with the camera denied says so and gives its button back, and the
delete buttons keep their labels on one line (also after the first tap of «Borrar todos»).
usage: settings_small_screen_check.py --url <the app>
"""
import argparse
from playwright.sync_api import sync_playwright

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", required=True)
A = ap.parse_args()
# A camera that is there but refused, as when a person said no to the permission.
DENIED_CAMERA = ("localStorage.setItem('pajaritos-tour','1');"
                 # WebKit may drop navigator.mediaDevices, and the stand-in with it, while nothing holds it
                 " window.__heldMediaDevices = navigator.mediaDevices;"
                 " navigator.mediaDevices.enumerateDevices = async () => [{kind:'videoinput', deviceId:'x', label:''}];"
                 " navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('denied', 'NotAllowedError'); };")
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, channel="chrome")
    ctx = browser.new_context(viewport={"width": 320, "height": 700}, locale="es-AR"); pg = ctx.new_page()   # no camera permission
    pg.add_init_script(DENIED_CAMERA)
    pg.goto(A.url, wait_until="load"); pg.wait_for_timeout(800); pg.click("#tab-settings")
    pg.click("#settings-tab-camera"); pg.click("#device-test-start")
    pg.wait_for_function("() => !document.getElementById('device-test-verdict').hidden", timeout=120000)
    print("camera denied:", pg.evaluate("[...document.querySelectorAll('#device-test-results li')][0].textContent"))
    print("verdict:", pg.evaluate("document.getElementById('device-test-verdict').textContent"), "· button:", pg.evaluate("document.getElementById('device-test-start').textContent"))
    pg.click("#settings-tab-advanced")
    # the label, its height and its number of lines
    label = lambda sel: pg.evaluate(f"(() => {{ const b = document.querySelector('{sel}'); const lh = parseFloat(getComputedStyle(b).lineHeight) || 24; return [b.textContent, Math.round(b.getBoundingClientRect().height), Math.round(b.scrollHeight / lh)]; }})()")
    print("labels (text, height px):", label('#delete-saved')[:2], label('#delete-all')[:2])
    pg.click("#delete-all"); print("after one tap on «Borrar todos»:", label('#delete-all')[:2])
    pg.click("#delete-saved"); pg.wait_for_timeout(200); print("«Borrar los ya guardados» with none saved →", pg.evaluate("document.getElementById('space-used').textContent"))
    browser.close()
