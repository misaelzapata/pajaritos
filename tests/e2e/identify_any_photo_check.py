"""«Foto» with any photo a person may pick.

The photos are the ones tests/fixtures/big_photos.py makes (no personal photo): JPEGs of 12 to 200 MP, a 24 MP PNG,
a panorama, a photo stored on its side with EXIF rotation, an AVIF, a HEIF and a cut JPEG; three birds, no bird, a
bird cut by the edge and a tiny far bird. A 12 MP photo is identified first, so the models are loaded before anything
is measured. Then for each photo, at a phone's size:
- the working line shows, with its turning ring, from the pick until the end, saying each step;
- it ends with squares and cards (a square on a bird the photo has), «No encontré» with «Marcar el pajarito», or a clear
  message: a file this browser cannot read, or a photo too big for this engine (200 MP outside Chromium);
- the browser's memory (PSS of all its processes) rises less than the limit for its size, and no page error happens.
Then: a tap on another bird's square shows that bird's card; «Marcar el pajarito» and a dragged square name what is in it;
a cancelled pick changes nothing. Prints, for each photo, the seconds to the end, the memory rise, the longest task
on the page (Chromium), the steps and the cards; PASS or FAIL per check and a RESULT line (exit 1 on a failure).

usage: identify_any_photo_check.py --url <the app> --photos DIR [--browser chromium|webkit] [--width 390]
                                   [--height 844] [--throttle N] [--screenshots DIR]
"""
import argparse
import glob
import json
import os
import sys
import threading
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "lib"))
from check_verdicts import check, finish  # noqa: E402

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", required=True)
ap.add_argument("--photos", required=True)
ap.add_argument("--browser", default="chromium", choices=["chromium", "webkit"])
ap.add_argument("--width", type=int, default=390)
ap.add_argument("--height", type=int, default=844)
ap.add_argument("--throttle", type=float, default=0, help="Chromium CPU slowdown, as a slow phone (4 = four times)")
ap.add_argument("--screenshots")
A = ap.parse_args()
INDEX = {entry["file"]: entry for entry in json.loads(Path(A.photos, "index.json").read_text())}
IS_CHROMIUM = A.browser == "chromium"
# Seconds a photo may take to its end on the test computer, and more on a slowed one.
SECONDS = 90 * max(1, A.throttle)
WAIT = """() => { const status = document.getElementById('identify-status');
  return !status.classList.contains('is-working') && status.textContent.trim().length > 0; }"""
STATE = """() => { const status = document.getElementById('identify-status'), canvas = document.getElementById('identify-canvas');
  return { status: status.textContent.trim(), working: status.classList.contains('is-working'),
    view: !document.getElementById('identify-view').hidden, size: [canvas.width, canvas.height],
    cards: [...document.querySelectorAll('#identify-results .identify-result')].map(card => ({ visible: !card.hidden,
      name: (card.querySelector('.result-name') || {}).textContent || '' })),
    buttons: [...document.querySelectorAll('#identify-results button')].map(button => button.textContent.trim()) }; }"""
LINE = """() => { const status = document.getElementById('identify-status');
  return [status.textContent.trim(), status.classList.contains('is-working'),
    getComputedStyle(status, '::before').animationName]; }"""
# Every change of the working line, as the page sees it (a quick end may come and go between two polls).
WATCH_LINE = """() => { const status = document.getElementById('identify-status');
  window.__lines = [];
  new MutationObserver(() => window.__lines.push([status.textContent.trim(), status.classList.contains('is-working'),
    getComputedStyle(status, '::before').animationName])).observe(status,
    { attributes: true, childList: true, characterData: true, subtree: true }); }"""
# The notice of a newer version can float over the photo's bottom during a long run; it is not what is checked here.
HIDE_TOAST = "() => { const toast = document.getElementById('toast'); if (toast) toast.classList.remove('is-on'); }"
LONG_TASKS = """() => { window.__longest = 0; try { new PerformanceObserver(list => { for (const entry of list.getEntries())
  window.__longest = Math.max(window.__longest, entry.duration); }).observe({ type: 'longtask' }); } catch (error) {} }"""


def tree_pss_mb():
    """PSS of every process started by this script (the browser and its helpers), in MB."""
    children = {}
    for stat in glob.glob("/proc/[0-9]*/stat"):
        try:
            text = open(stat).read()
            children.setdefault(int(text.rsplit(")", 1)[1].split()[1]), []).append(int(text.split()[0]))
        except (OSError, ValueError, IndexError):
            pass
    total, pending = 0, list(children.get(os.getpid(), []))
    while pending:
        pid = pending.pop()
        pending += children.get(pid, [])
        try:
            total += next(int(line.split()[1]) for line in open(f"/proc/{pid}/smaps_rollup") if line.startswith("Pss:"))
        except (OSError, StopIteration, ValueError):
            pass
    return total / 1024


def expected_end(entry):
    pixels = entry["size"][0] * entry["size"][1]
    if entry["kind"] in ("truncated", "heic"):
        return "unreadable"
    if pixels > (250e6 if IS_CHROMIUM and entry["file"].endswith(".jpg") else 100e6):
        return "too large"
    return "birds" if entry["birds"] else "none"


def memory_limit_mb(entry):
    """A JPEG in Chromium is decoded small; anything else is decoded whole, 4 bytes a pixel, plus the copies."""
    pixels = entry["size"][0] * entry["size"][1]
    if IS_CHROMIUM and entry["file"].endswith(".jpg"):
        return 350
    return 300 + 5 * pixels / 1e6


def css_point(page, entry, bird):
    """Where a bird of the photo (its pixels as shown) is on the screen, with the photo scrolled to the middle of it
    (on a small phone the bottom of the photo is under the tab bar until the person scrolls)."""
    page.evaluate("() => document.getElementById('identify-canvas').scrollIntoView({ block: 'center' })")
    page.evaluate(HIDE_TOAST)
    return page.evaluate("""([photoWidth, photoHeight, x, y]) => { const canvas = document.getElementById('identify-canvas'),
      box = canvas.getBoundingClientRect(), scale = Math.min(box.width / canvas.width, box.height / canvas.height),
      work = canvas.width / photoWidth;
      return [box.left + (box.width - canvas.width * scale) / 2 + x * work * scale,
              box.top + (box.height - canvas.height * scale) / 2 + y * work * scale]; }""",
                         [entry["size"][0], entry["size"][1], bird[0], bird[1]])


def pick(page, file):
    """Picks the photo and follows the working line to its end: (state, seconds, peak rise in MB, steps)."""
    base = tree_pss_mb()
    peak, stop = [base], threading.Event()

    def sample():
        while not stop.is_set():
            peak[0] = max(peak[0], tree_pss_mb())
            time.sleep(0.05)

    sampler = threading.Thread(target=sample)
    sampler.start()
    page.evaluate("() => { window.__longest = 0; window.__lines = []; }")
    started, steps = time.time(), []
    page.set_input_files("#identify-file", os.path.join(A.photos, file))
    while time.time() - started < SECONDS:
        text, working, ring = page.evaluate(LINE)
        if not steps or steps[-1][0] != text:
            steps.append((text, working, ring, round(time.time() - started, 1)))
            if A.screenshots and working and len(steps) == 1:
                page.screenshot(path=os.path.join(A.screenshots, f"{Path(file).stem}-working.png"))
        if page.evaluate(WAIT):
            break
        page.wait_for_timeout(50)
    seconds = round(time.time() - started, 1)
    page.wait_for_timeout(300)
    stop.set()
    sampler.join()
    # The text and the ring change in two steps: a line is working when any of its records is.
    lines = []
    for text, working, ring in page.evaluate("() => window.__lines"):
        if not text:
            continue
        if lines and lines[-1][0] == text:
            if working:
                lines[-1] = (text, True, ring)
        else:
            lines.append((text, working, ring))
    steps = [line + (next((step[3] for step in steps if step[0] == line[0]), None),) for line in lines] or steps
    if A.screenshots:
        page.screenshot(path=os.path.join(A.screenshots, f"{Path(file).stem}.png"), full_page=True)
    return page.evaluate(STATE), seconds, round(peak[0] - base), steps


def run():
    errors = []
    with sync_playwright() as playwright:
        kind = getattr(playwright, A.browser)
        browser = kind.launch(headless=True, **({"channel": "chrome", "args": ["--enable-unsafe-swiftshader"]}
                                                 if IS_CHROMIUM else {}))
        context = browser.new_context(viewport={"width": A.width, "height": A.height}, locale="es-AR",
                                      device_scale_factor=2 if A.width < 600 else 1, has_touch=A.width < 600)
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)[:200]))
        page.add_init_script("localStorage.setItem('pajaritos-tour','1');"
                             "localStorage.setItem('pajaritos-settings', JSON.stringify({finderId:'tuned'}))")
        page.goto(A.url, wait_until="load")
        page.click("#tab-settings")
        page.click("#settings-tab-species")
        if not page.locator("#finder-advanced").evaluate("node => node.open"):
            page.click("#finder-advanced > summary")
        page.wait_for_selector('.finder-option[data-id="tuned"] [data-action=delete]', timeout=180000)
        chosen = page.input_value("#setting-finder-id")
        check("the saved Tuned selection remains active after download",
              page.locator('#finder-list [data-id="tuned"] input').is_checked() and chosen == "tuned", chosen)
        page.click("#tab-identify")
        page.evaluate(LONG_TASKS)
        page.evaluate(WATCH_LINE)
        if A.throttle and IS_CHROMIUM:
            context.new_cdp_session(page).send("Emulation.setCPUThrottlingRate", {"rate": A.throttle})
        pick(page, "jpeg_12mp.jpg")
        ends = {}
        for file, entry in sorted(INDEX.items()):
            state, seconds, rise, steps = pick(page, file)
            longest = round(page.evaluate("() => window.__longest || 0"))
            expected = expected_end(entry)
            squares = len(state["cards"])
            end = ("unreadable" if "No pude abrir" in state["status"] else "too large" if "demasiado grande" in
                   state["status"] else "birds" if squares else "none" if "Marcar el pajarito" in state["buttons"] else "?")
            ends[file] = (state, end)
            print(f"  {file}: {end} in {seconds} s · memory +{rise} MB (limit {memory_limit_mb(entry):.0f}) · longest "
                  f"task {longest} ms · steps {[step[0] for step in steps]} · {state['status']} · "
                  f"{[card['name'] for card in state['cards']]}", flush=True)
            first = steps[0] if steps else ("", False, "", 0)
            check(f"{file}: the working line turns from the pick", first[1] and first[2] == "identify-turn"
                  and first[0].startswith("Abriendo"), first)
            check(f"{file}: ends within {SECONDS:.0f} s", not state["working"] and seconds < SECONDS, seconds)
            check(f"{file}: memory within its limit", rise < memory_limit_mb(entry), f"+{rise} MB")
            if expected in ("unreadable", "too large") or entry["kind"] in ("jpeg-edge",) or file == "tiny_bird.jpg":
                if expected in ("unreadable", "too large"):
                    check(f"{file}: says it is {expected}", end == expected, state["status"])
                continue
            if expected == "birds":
                shown_wide = state["size"][0] >= state["size"][1]
                check(f"{file}: a square and a card for its bird, named, the photo the right way up", end == "birds"
                      and state["view"] and sum(card["visible"] for card in state["cards"]) == 1
                      and state["cards"][0]["name"] == "Gorrión común"
                      and shown_wide == (entry["size"][0] >= entry["size"][1]), state)
            else:
                check(f"{file}: «No encontré» with «Marcar el pajarito»", end == "none", state)
        choose_bird(page)
        mark_bird(page, ends)
        cancelled_pick(page)
        check("no page error", not errors, errors[:5])
        browser.close()


def choose_bird(page):
    state, *_ = pick(page, "three_birds.jpg")
    entry = INDEX["three_birds.jpg"]
    visible = [index for index, card in enumerate(state["cards"]) if card["visible"]]
    if len(state["cards"]) < 2:
        check("three birds: at least two squares to choose from", False, state)
        return
    for bird in entry["birds"]:
        x, y = css_point(page, entry, (bird[0] + bird[2] / 2, bird[1] + bird[3] / 2))
        page.mouse.click(x, y)
        page.wait_for_timeout(300)
        now = [index for index, card in enumerate(page.evaluate(STATE)["cards"]) if card["visible"]]
        if now != visible:
            break
    if A.screenshots:
        page.screenshot(path=os.path.join(A.screenshots, "three_birds-tapped.png"), full_page=True)
    check("three birds: a tap on another square shows that bird's card", len(now) == 1 and now != visible,
          {"before": visible, "after": now})


def mark_bird(page, ends):
    file = "tiny_bird.jpg" if ends.get("tiny_bird.jpg", (None, ""))[1] == "none" else "no_bird.jpg"
    entry = INDEX[file]
    state, *_ = pick(page, file)
    mark_button = page.locator("#identify-results button:has-text('Marcar el pajarito')")
    mark_button.evaluate("button => button.scrollIntoView({ block: 'center' })")
    page.evaluate(HIDE_TOAST)
    mark_button.click()
    page.wait_for_timeout(300)
    marking = page.evaluate(STATE)["status"]
    bird = entry["birds"][0] if entry["birds"] else [1500, 1000, 400, 400]
    left, top = css_point(page, entry, (bird[0] - bird[2] * 0.4, bird[1] - bird[3] * 0.4))
    right, bottom = css_point(page, entry, (bird[0] + bird[2] * 1.4, bird[1] + bird[3] * 1.4))
    if A.screenshots:
        page.screenshot(path=os.path.join(A.screenshots, f"{Path(file).stem}-marking.png"))
    page.mouse.move(left, top)
    page.mouse.down()
    for step in range(1, 9):
        page.mouse.move(left + (right - left) * step / 8, top + (bottom - top) * step / 8)
    page.mouse.up()
    page.wait_for_function("() => document.querySelector('#identify-results .identify-result')", timeout=60000)
    page.wait_for_timeout(300)
    state = page.evaluate(STATE)
    if A.screenshots:
        page.screenshot(path=os.path.join(A.screenshots, f"{Path(file).stem}-marked.png"), full_page=True)
    print(f"  marked on {file}: {marking} → {[card['name'] for card in state['cards']]}", flush=True)
    check(f"«Marcar el pajarito» on {file}: asks for a square, then names it", "cuadrado alrededor del pajarito" in marking
          and len(state["cards"]) == 1 and state["cards"][0]["visible"]
          and (not entry["birds"] or state["cards"][0]["name"] == "Gorrión común"), state)


def cancelled_pick(page):
    before = page.evaluate(STATE)
    page.set_input_files("#identify-file", [])
    page.wait_for_timeout(800)
    check("a cancelled pick changes nothing", page.evaluate(STATE) == before, before["status"])


run()
sys.exit(finish())
