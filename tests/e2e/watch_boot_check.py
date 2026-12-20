"""The first camera detection must complete with the species model held indefinitely."""

import argparse
import pathlib
import sys

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))
from watch_boot_profile import SOFTWARE_GL, open_context

HOLD_SPECIES = r"""() => {
  const fetchResource = window.fetch;
  window.fetch = (resource, options) => {
    const path = new URL(resource.url || resource, location.href).pathname;
    if (/\/models\/(?:birds_ar[^/]*\.onnx|aves\.tflite)$/.test(path)) {
      window.speciesModelRequestedAt ??= performance.now();
      return new Promise(() => {});
    }
    return fetchResource(resource, options);
  };
}"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", required=True)
    parser.add_argument("--photo", type=pathlib.Path, required=True)
    args = parser.parse_args()
    with sync_playwright() as playwright:
        with playwright.chromium.launch(channel="chrome", args=SOFTWARE_GL) as browser:
            with open_context(browser, args.photo, service_workers="block", timezone_id="America/Argentina/Cordoba") as context:
                context.add_init_script(f"({HOLD_SPECIES})()")
                page = context.new_page()
                deferred = {"settings-screen.js", "stats.js", "species-album.js", "tour.js", "identify.js",
                            "joining.js", "join-code-scan.js"}
                premature = []
                page.on("request", lambda request: premature.append(request.url.rsplit("/", 1)[-1])
                        if request.url.rsplit("/", 1)[-1] in deferred else None)
                page.goto(args.url, wait_until="domcontentloaded")
                page.wait_for_selector("html[data-started]", state="attached")
                page.locator("#watch-toggle").tap()
                page.wait_for_function("watchBoot.frame && watchBoot.detection", timeout=25_000)
                page.wait_for_function("window.speciesModelRequestedAt", timeout=10_000)
                assert page.evaluate("watchBoot.firstLook <= window.speciesModelRequestedAt")
                assert not premature, premature
    print("RESULT: PASS")


if __name__ == "__main__":
    main()
