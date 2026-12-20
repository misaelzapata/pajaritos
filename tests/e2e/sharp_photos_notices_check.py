"""The words about «Fotos más nítidas» and «Cámara lenta» fit on phones: the warning in both rows of Ajustes, the row's
note after sharper photos turned themselves off, and the two notices over the watch screen (the offer with its
«Apagarlas» button, and «se apagó sola»). Spanish and English, Chromium and WebKit, phone sizes portrait and landscape.
Cut text, anything off the screen and buttons on two lines are problems (tests/lib/fit_probe.js), as are notices wider
than the screen or missing their words.

usage: sharp_photos_notices_check.py --url <the app> [--browsers chromium,webkit] [--sizes 320x568,...]
Prints one line per problem and «N problems».
"""
import argparse
import pathlib

from playwright.sync_api import sync_playwright

LIB = pathlib.Path(__file__).resolve().parents[1] / "lib"
FIT_PROBE = (LIB / "fit_probe.js").read_text(encoding="utf-8")
PHONE_SIZES = "320x568,360x640,375x667,390x844,412x915,430x932,568x320,667x375,844x390,915x412"
WARNING = {"es": "En algunos teléfonos traba el video", "en": "On some phones it makes the video stutter"}

# The rows show only where the camera can give 4K or 60 fps: here they are shown as on such a phone.
SHOW_ROWS = """() => {
  for (const id of ['sharp-photos-row', 'slow-motion-row']) document.getElementById(id).hidden = false;
  document.getElementById('sharp-photos-row').scrollIntoView({ block: 'center' });
}"""
# A notice is a span that wraps: it must stay inside the screen and hold its words.
NOTICE_TEXTS = """(ids) => ids.map((id) => {
  const notice = document.getElementById(id), box = notice.getBoundingClientRect();
  return [id, notice.textContent.replace(/\\s+/g, ' ').trim(), Math.round(box.left), Math.round(box.right),
          notice.scrollWidth > notice.clientWidth + 2];
})"""
# The app's own modules: the same ones the page loaded, so its texts and its notice element.
SHOW_SETTINGS_NOTE = """async () => {
  const { showText } = await import(new URL('js/i18n/text-bindings.js', location.href));
  showText('sharp-photos-notice', 'settings.itTurnedItselfOffWithSharperPhotos');
}"""
SHOW_TOAST = """async ([text, action]) => {
  const { showToast } = await import(new URL('js/ui/status.js', location.href));
  showToast(text, action || undefined, () => {});
}"""


def check_notices(page, ids, language, where, problems):
    for notice_id, text, left, right, wider in page.evaluate(NOTICE_TEXTS, ids):
        width = page.viewport_size["width"]
        if left < -1 or right > width + 1 or wider:
            problems.append(f"{where}: #{notice_id} outside the screen ({left}..{right} of {width})")
        if WARNING[language] not in text:
            problems.append(f"{where}: #{notice_id} without its warning: «{text}»")


def probe(page, where, problems):
    for finding in page.evaluate(FIT_PROBE):
        problems.append(f"{where}: {finding[0]} {' '.join(str(part) for part in finding[1:])}")


def run(browser, kind, url, language, width, height, problems):
    context = browser.new_context(viewport={"width": width, "height": height}, device_scale_factor=2,
                                  is_mobile=kind == "chromium", has_touch=True,
                                  locale="en-US" if language == "en" else "es-AR")
    context.add_init_script("localStorage.setItem('pajaritos-tour', '1')")
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url, wait_until="load")
    page.wait_for_timeout(800)
    where = f"{kind} {language} {width}x{height}"
    page.click("#tab-settings")
    page.click("#settings-tab-camera")
    page.evaluate(SHOW_ROWS)
    page.wait_for_timeout(200)
    check_notices(page, ["sharp-photos-notice", "slow-motion-notice"], language, f"{where} Ajustes", problems)
    probe(page, f"{where} Ajustes", problems)
    page.evaluate(SHOW_SETTINGS_NOTE)
    page.wait_for_timeout(100)
    for notice_id, text, left, right, wider in page.evaluate(NOTICE_TEXTS, ["sharp-photos-notice"]):
        if left < -1 or right > width + 1 or wider or len(text) < 20:
            problems.append(f"{where} Ajustes after turning off: #{notice_id} «{text}» ({left}..{right})")
    page.click("#tab-watch")
    for text, action in [("watch.theVideosAreGettingStuckWithSharperPhotos", "watch.turnThemOff"),
                         ("watch.sharperPhotosTurnedThemselvesOff", "")]:
        page.evaluate(SHOW_TOAST, [text, action])
        page.wait_for_timeout(300)
        toast = page.evaluate("""() => { const box = document.getElementById('toast').getBoundingClientRect();
          return [document.getElementById('toast-text').textContent, document.getElementById('toast-action').textContent,
                  Math.round(box.left), Math.round(box.right), Math.round(box.top), Math.round(box.bottom)]; }""")
        if toast[2] < -1 or toast[3] > width + 1 or toast[4] < -1 or toast[5] > height + 1 or len(toast[0]) < 20:
            problems.append(f"{where} notice «{toast[0]}» outside the screen {toast[2:]}")
        probe(page, f"{where} notice «{toast[0][:30]}» [{toast[1]}]", problems)
    if errors:
        problems.append(f"{where}: page errors {errors}")
    context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", required=True)
    parser.add_argument("--browsers", default="chromium,webkit")
    parser.add_argument("--sizes", default=PHONE_SIZES)
    args = parser.parse_args()
    problems = []
    with sync_playwright() as playwright:
        for kind in args.browsers.split(","):
            browser = playwright.chromium.launch(channel="chrome") if kind == "chromium" else playwright.webkit.launch()
            for size in args.sizes.split(","):
                width, height = (int(side) for side in size.split("x"))
                for language in ("es", "en"):
                    run(browser, kind, args.url, language, width, height, problems)
            browser.close()
    for problem in problems:
        print(problem)
    print(f"{len(problems)} problems")


if __name__ == "__main__":
    main()
