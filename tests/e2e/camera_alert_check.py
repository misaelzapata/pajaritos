"""Multivista's one alert names the cameras in trouble until they recover; a silent camera's card says «Sin señal»
for two minutes, then leaves Inicio until the camera reports again, and with no camera left Inicio says so in one line."""
import argparse
from pathlib import Path
import sys

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "lib"))
from guarded_browser import browser
from memory_guard import stop_if_memory_is_low


def report(page, issue, age, porch_age=1):
    page.evaluate("""([issue, age, porchAge]) => {
      const cameras = [
        {cam: 'Porch', version: 'v135', reportAge: porchAge, hace: 1, cameraIssue: issue, t: '', f: ''},
        {cam: 'Garden', version: 'v135', reportAge: age, hace: 1, t: '', f: ''}
      ];
      renderPhones(cameras, 'v135');
      renderHome({camaras: cameras, visitas: [], totalTodas: 0, hoy: {total: 0}});
    }""", [issue, age, porch_age])


def check_cards(page, out, width):
    page.set_viewport_size({"width": width, "height": 1140})
    alert = page.locator("#cameraAlert[role=alert]")
    porch = page.locator('[data-phone="Porch"]')
    garden = page.locator('[data-phone="Garden"]')
    report(page, "busy", 60)
    # The real poll renders Home after the cards. Its first render must release the loading panel promptly.
    page.locator("#firstView").wait_for(state="detached", timeout=5000)
    page.locator("#homeHead:not(.is-loading)").wait_for(state="visible", timeout=5000)
    busy = page.evaluate("text('phone.cameraBusy')")
    assert alert.count() == 1 and alert.is_visible() and alert.inner_text() == "Porch · " + busy
    assert porch.locator(".phone-state").inner_text() == busy
    assert not porch.locator("[data-live]").is_visible() and garden.locator("[data-live]").is_visible()

    # A recent picture must not hide a gap in reports. A recording failure still permits live video.
    report(page, "recorder", 90)
    failed, silent, age = page.evaluate("[text('phone.recordingFailed'), text('phone.noSignal'), timeAgo(90)]")
    page.evaluate("document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))))")
    assert alert.count() == 1 and alert.is_visible()
    assert alert.text_content() == f"Porch · {failed}"
    assert garden.locator(".phone-state").inner_text() == silent
    assert garden.locator(".phone-card-age").inner_text() == age
    assert not garden.locator("[data-live]").is_visible()
    assert porch.locator(".phone-state").inner_text() == failed and porch.locator("[data-live]").is_visible()
    assert alert.evaluate("e => e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 1")
    alert.screenshot(path=out / f"alert-{width}.png")
    phones = page.locator("#phones")
    phones.evaluate("e => e.scrollIntoView({block: 'center', behavior: 'instant'})")
    phones.screenshot(path=out / f"cards-{width}.png")
    for card in (garden, porch):
        assert card.evaluate("""card => {
          const state = card.querySelector('.phone-state'), rect = state.getBoundingClientRect();
          const other = card.querySelector('[data-live]') || card.querySelector('.phone-card-age');
          const target = other.getBoundingClientRect();
          return state.scrollWidth <= state.clientWidth + 1 && state.scrollHeight <= state.clientHeight + 1 &&
            rect.left >= 0 && rect.right <= innerWidth &&
            (rect.right <= target.left || target.right <= rect.left || rect.bottom <= target.top || target.bottom <= rect.top);
        }"""), (width, card.inner_text())

    report(page, "", 90)
    assert alert.is_hidden() and garden.locator(".phone-state").inner_text() == silent
    report(page, "", 121)
    assert alert.is_hidden() and garden.count() == 0 and porch.count() == 1
    report(page, "", 0)
    assert alert.is_hidden() and garden.locator("[data-live]").is_visible()

    report(page, "", 121, porch_age=300)
    empty = page.locator("#phones > .empty")
    assert page.locator("#phones .phone-card").count() == 0 and alert.is_hidden()
    assert empty.inner_text() == page.evaluate("text('phone.noCamerasLive')")
    assert empty.evaluate("""line => {
      const list = line.parentElement.getBoundingClientRect(), rect = line.getBoundingClientRect();
      return Math.abs(rect.width - list.width) <= 1 && line.scrollWidth <= line.clientWidth + 1;
    }"""), width
    assert page.locator("#noRecentCameras").is_hidden()
    empty.screenshot(path=out / f"none-connected-{width}.png")
    report(page, "", 0)
    assert empty.count() == 0 and garden.count() == 1 and porch.count() == 1
    print(f"{width}px: busy, failed recording, silent cameras leaving and returning, none connected")


def check(started, args):
    page = started.new_page(locale="es-AR", service_workers="block")
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    # Supply reports directly to the committed viewer without pairing a computer.
    page.route("**/multivista/js/start.js", lambda route: route.fulfill(
        content_type="text/javascript", body="export function startMultivista(){}"))
    page.goto(args.url + "multivista/", wait_until="domcontentloaded")
    page.wait_for_function("typeof renderPhones === 'function'")
    for width in (320, 375, 1024):
        stop_if_memory_is_low()
        check_cards(page, args.out, width)
    assert not errors, errors


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", required=True, choices=("chromium", "webkit"))
    parser.add_argument("--url", required=True)
    parser.add_argument("--out", required=True, type=Path)
    arguments = parser.parse_args()
    arguments.out.mkdir(parents=True, exist_ok=True)
    name = "chrome" if arguments.browser == "chromium" else "webkit"
    with sync_playwright() as playwright, browser(playwright, name, ["--disable-gpu"]) as started:
        check(started, arguments)
    print("RESULT: PASS")
