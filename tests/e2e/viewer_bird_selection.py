"""Exercise the built viewer offline with two birds on a paused video."""
import argparse
from pathlib import Path

from playwright.sync_api import sync_playwright


def check(page, width, out):
    page.set_viewport_size({"width": width, "height": 720})
    page.goto("http://127.0.0.1/")
    page.evaluate("""() => {
      const stage = document.getElementById('visitStage'), card = document.getElementById('visitPlayer');
      for (const el of document.body.children) el.hidden = true;
      document.body.append(stage, card);
      stage.style.height = '56.25vw';
      const look = (t, x, y) => ({t, kind: 'faint', box: {x, y, w: .13, h: .15}});
      const birds = [
        {name: 'Gorrión común', looks: [look(3, .1, .55), look(4, .23, .5)]},
        {name: 'Benteveo', looks: [look(.5, .52, .3), look(2, .56, .36), look(4, .73, .56)]}
      ];
      openedVisit = {f: 'sample.mp4', dur: 10, estado: 'listo'};
      whereOf = {f: openedVisit.f, w: {track: {source: 'video', dur: 10, birds, looks: birds[0].looks}}};
      visitMedia = 'video';
      playerVideo().currentTime = 4;
      renderVisitTicks(openedVisit, whereOf.w);
      renderPlayerPosition();
      trackOn = false;
      showVisitTrack();
    }""")
    page.locator("#vTrackBtn").click()
    first, second = page.locator("#vTrackBox"), page.locator("#vTrackBox1")
    undo = page.locator("#visitAllBirds")
    ticks = page.locator("#vTrackLine i")
    assert first.is_visible() and second.is_visible() and ticks.count() == 4
    start = ticks.first.evaluate("""el => 10 * el.offsetLeft / el.parentElement.clientWidth""")
    assert abs(start - 0.5) < 0.1
    colour = second.evaluate("el => el.style.getPropertyValue('--visit-track-color')")
    page.screenshot(path=out / f"both-{width}.png")
    # A tap on the picture itself selects the same stable track as its tag.
    for box, other, count in [(second, first, 3), (first, second, 2)]:
        bounds = box.bounding_box()
        page.touchscreen.tap(bounds["x"] + bounds["width"] / 2, bounds["y"] + bounds["height"] / 2)
        assert box.is_visible() and other.is_hidden() and ticks.count() == count
        assert undo.is_visible() and page.evaluate("playerVideo().paused && playerVideo().currentTime === 4")
        undo.click()
        assert ticks.count() == 4
    tag = second.get_by_role("button", name="Benteveo", exact=False)
    tag.click()
    assert first.is_hidden() and second.is_visible() and ticks.count() == 3
    assert colour and second.evaluate("el => el.style.getPropertyValue('--visit-track-color')") == colour
    assert undo.is_visible() and undo.inner_text().strip() == "Ver todos"
    assert page.evaluate("playerVideo().paused && playerVideo().currentTime === 4")
    page.screenshot(path=out / f"selected-{width}.png")
    undo.click()
    assert first.is_visible() and second.is_visible() and undo.is_hidden() and ticks.count() == 4
    first.get_by_role("button").press("Enter")
    assert second.is_hidden() and ticks.count() == 2
    page.locator("#vTrackBtn").click()
    assert undo.is_hidden() and ticks.count() == 4
    page.evaluate("""() => {
      const birds = Array.from({length: 8}, (_, i) => ({
        name: 'Gorrión común', looks: [{t: 4, kind: 'sure',
          box: {x: .2 + (i % 4) * .09, y: .55 + Math.floor(i / 4) * .15, w: .07, h: .12}}]
      }));
      whereOf.w.track = {source: 'video', dur: 10, birds};
      renderVisitTicks(openedVisit, whereOf.w);
    }""")
    page.locator("#vTrackBtn").click()
    pins = page.locator("#visitStage .is-pin:visible")
    assert pins.count() == 8
    assert pins.evaluate_all("""tags => tags.every(tag => {
      const r = tag.getBoundingClientRect();
      return tag.contains(document.elementFromPoint(r.left + r.width/2, r.top + r.height/2));
    })""")
    pins.nth(4).click()
    assert page.locator("#vTrackBox4").is_visible() and pins.count() == 0
    undo.click()
    assert pins.count() == 8
    print(f"{width}px, first tick {start:.3f}s, pick, restore, keyboard and reset passed")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--app", type=Path, required=True)
    parser.add_argument("--browser-executable")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    html = (args.app / "multivista/index.html").read_text()
    # Keep all viewer functions and markup, omitting startup polls for a running engine.
    html = html.split("// The start: the screen", 1)[0] + "</script>"
    with sync_playwright() as p:
        launch = {"executable_path": args.browser_executable} if args.browser_executable else {"channel": "chrome"}
        browser = p.chromium.launch(**launch, args=["--disable-gpu"])
        page = browser.new_page(locale="es-AR", has_touch=True)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.route("**/*", lambda route: route.fulfill(content_type="text/html", body=html)
                   if route.request.resource_type == "document" else route.fulfill(status=204))
        page.set_default_timeout(5000)
        for width in (320, 390, 820, 960, 1024, 1376):
            check(page, width, args.out)
        browser.close()
        assert not errors, errors


if __name__ == "__main__":
    main()
