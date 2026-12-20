"""Start the basic COCO-SSD finder with the actual production CSP and isolation headers."""

import argparse
from pathlib import Path
import sys
import time

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "lib"))
from finder_threads_check import site
from watch_boot_profile import SOFTWARE_GL, open_context


def check(page, url, requests, output):
    failures = []
    page.on("pageerror", lambda error: failures.append(str(error)[:250]))
    page.add_init_script("""window.policyBlocks = [];
        document.addEventListener('securitypolicyviolation', event => {
          window.policyBlocks.push([event.sourceFile, event.lineNumber, event.columnNumber, event.blockedURI]);
        })""")
    response = page.goto(url, wait_until="domcontentloaded")
    assert response.ok
    policy = response.headers["content-security-policy"]
    assert "script-src" in policy and "'unsafe-eval'" not in policy, policy
    assert page.evaluate("crossOriginIsolated")
    page.wait_for_selector("html[data-started]", state="attached")
    assert page.locator("#setting-finder-id").input_value() == "basic"
    page.locator("#watch-toggle").tap()
    deadline = time.monotonic() + 100
    # The browser's string-based wait predicate itself needs eval. Read the resolved state instead.
    while True:
        detected, blocked = page.evaluate("[window.watchBoot.detection, window.policyBlocks]")
        if detected or blocked or failures or time.monotonic() >= deadline:
            break
        page.wait_for_timeout(100)
    status = page.locator("#finder-status").inner_text()
    if output:
        output.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=output / "coco.png", animations="disabled")
    assert detected and not blocked and not failures, (status, blocked, failures)
    worker = page.evaluate("""() => new URL('../coco-ssd-worker.js',
        document.querySelector('script[type=module][src$="js/main.js"]').src).pathname""")
    assert worker in requests and "/lib/tf.min.js" in requests
    print("COCO-SSD worker detected a bird under the generated site policy", flush=True)
    page.locator("#watch-toggle").tap()

    # Browsers without worker WebGL run the basic finder on the page. Exercise that independent script realm.
    page.reload(wait_until="domcontentloaded")
    page.wait_for_selector("html[data-started]", state="attached")
    result = page.evaluate("""async () => {
      const {disableBuiltInWorker} = await watchBoot.importModule('finder/built-in-finder.js');
      const finder = await watchBoot.importModule('finder/finder.js');
      disableBuiltInWorker();
      await finder.loadFinder();
      const image = new Image();
      image.src = 'img/examples/rufous-hornero-573966082.webp';
      await image.decode();
      const boxes = await finder.finder.detect(image, 10, 0.3);
      return [crossOriginIsolated, finder.finder.id, boxes.some(box => box.class === 'bird'),
              typeof window.tf?.io?.http, window.policyBlocks];
    }""")
    assert result == [True, "basic", True, "function", []], result
    assert not failures, failures
    print("COCO-SSD page fallback detected a bird under the generated site policy", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", required=True, type=Path)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    app = args.app.resolve()
    photo = app / "img/examples/rufous-hornero-573966082.webp"
    with site(app, isolated=True) as (url, requests), sync_playwright() as playwright:
        with playwright.chromium.launch(channel="chrome", args=SOFTWARE_GL) as browser:
            with open_context(browser, photo, timezone_id="America/Argentina/Cordoba") as context:
                check(context.new_page(), url, requests, args.out)
    print("RESULT: PASS")


if __name__ == "__main__":
    main()
