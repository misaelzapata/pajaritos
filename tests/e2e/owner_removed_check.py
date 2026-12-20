"""Nothing removed from Multivista's viewer comes back (tests/gate/owner_removed.json): on every kind of screen
(tests/lib/viewer_tour.py) of a home's real visits, in each look, both languages, on a computer and a phone, every shown
text, label and canvas text is read against the list's texts (outside each item's allowed place), and each item's
selector must match nothing shown. The data is a real home's: run it over a copy of one, never over the home's own
engine; the page only reads.
usage: owner_removed_check.py --viewer URL [--looks ...] [--sizes 1369x800,390x844] [--languages es-AR,en-US]
       [--tree-page] [--browser chrome|webkit]
Prints each screen's findings and «errors: [...]» at the end (empty when clean).
"""
import argparse
import json
import pathlib
import sys

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests" / "lib"))
from guarded_browser import launch_browser  # noqa: E402
import viewer_looks  # noqa: E402
import viewer_scores  # noqa: E402
from viewer_tour import tour  # noqa: E402

REMOVED = json.loads((ROOT / "tests" / "gate" / "owner_removed.json").read_text(encoding="utf-8"))["items"]

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--viewer", required=True)
ap.add_argument("--looks", default=",".join(viewer_looks.LOOKS))
ap.add_argument("--sizes", default="1369x800,390x844")
ap.add_argument("--languages", default=",".join(viewer_looks.LANGUAGES))
ap.add_argument("--tree-page", action="store_true", help="this tree's page over the engine's data")
ap.add_argument("--browser", default="chrome", choices=["chrome", "webkit"])
A = ap.parse_args()

# Each shown line (an element's words, its labels, a canvas's drawn text) against each item: [item, where, words].
FIND = """items => {
  const shown = e => e.getClientRects().length > 0 && getComputedStyle(e).visibility === 'visible';
  const where = e => { const named = e.closest('[id]'); return named ? '#' + named.id : e.tagName.toLowerCase(); };
  const lines = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const element = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    if (!element || ['SCRIPT', 'STYLE', 'TEMPLATE'].includes(element.tagName) || !shown(element)) continue;
    if (node.nodeType === Node.TEXT_NODE) { lines.push([element, node.nodeValue.replace(/\\s+/g, ' ').trim()]); continue; }
    for (const label of ['aria-label', 'title', 'alt', 'placeholder'])
      if (node.getAttribute(label)) lines.push([node, node.getAttribute(label).replace(/\\s+/g, ' ').trim()]);
  }
  for (const [canvas, words] of (window.__drawn || []).splice(0)) lines.push([document.getElementById(canvas) || document.body, words]);
  const found = [];
  for (const item of items) {
    if (item.text) {
      const pattern = new RegExp(item.text, 'iu'), except = item.except ? new RegExp(item.except, 'iu') : null;
      const allowed = item.allowedIn && item.allowedIn.web;
      for (const [element, words] of lines)
        if (words && pattern.test(words) && !(except && except.test(words)) && !(allowed && element.closest(allowed)))
          found.push([item.id, where(element), words.slice(0, 120)]);
    }
    if (item.webSelector)
      for (const element of document.querySelectorAll(item.webSelector))
        if (shown(element)) found.push([item.id, where(element), element.textContent.trim().slice(0, 120)]);
  }
  return found;
}"""

errors = []


def walk(browser, look, width, height, locale):
    computer = width >= viewer_looks.PHONE_WIDTH
    context = browser.new_context(viewport={"width": width, "height": height}, locale=locale, ignore_https_errors=True,
                                  device_scale_factor=1 if computer else 2, is_mobile=not computer,
                                  has_touch=not computer)
    context.add_init_script(viewer_looks.stored_look(look))
    viewer_scores.install(context)
    page = context.new_page()
    viewer_scores.ScoreReader(page)  # the viewer only reads: its writes are answered here
    if A.tree_page:
        viewer_scores.serve_tree_page(page, A.viewer)
    page.goto(A.viewer, wait_until="load")
    page.wait_for_selector("#visits", state="attached", timeout=60000)
    page.wait_for_timeout(3000)
    tag = f"{look} {locale[:2]} {width}x{height}"
    screens = []

    def on_screen(name, _first):
        screens.append(name)
        for item, where, words in page.evaluate(FIND, REMOVED):
            finding = f"{tag} | {name} | {item} | {where} | {words}"
            if finding not in errors:
                errors.append(finding)
                print("FOUND", finding, flush=True)

    tour(page, on_screen)
    print(f"{tag}: {len(screens)} screens read", flush=True)
    context.close()


with sync_playwright() as p:
    browser = launch_browser(p, A.browser, ["--ignore-certificate-errors"] if A.browser == "chrome" else ())
    try:
        for look in A.looks.split(","):
            for size in A.sizes.split(","):
                for locale in A.languages.split(","):
                    width, height = map(int, size.split("x"))
                    walk(browser, look, width, height, locale)
    finally:
        browser.close()
print("errors:", errors, flush=True)
sys.exit(1 if errors else 0)
