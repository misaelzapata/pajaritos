"""Measure public-site watch startup in Chrome with a bundled bird photo as the camera frame."""

import argparse
import contextlib
import functools
import http.server
import json
import pathlib
import statistics
import sys
import threading
import time

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))
from watch_boot_profile import SOFTWARE_GL, open_context

TIMEOUT = 180_000


class BootHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, app, **kwargs):
        self.app = app
        super().__init__(*args, directory=app.parent, **kwargs)

    def translate_path(self, path):
        resolved = pathlib.Path(super().translate_path(path))
        relative = resolved.relative_to(self.app.parent)
        if relative.parts[:1] != ("app",):
            return str(self.app / "__missing__")
        return str(self.app.joinpath(*relative.parts[1:]))

    def log_message(self, *args):
        pass

    def copyfile(self, source, output):
        try:
            while data := source.read(64 * 1024):
                output.write(data)
                self.server.sent.append((time.time_ns() / 1_000_000, len(data)))
        except (BrokenPipeError, ConnectionResetError):
            pass


@contextlib.contextmanager
def serve(app):
    handler = functools.partial(BootHandler, app=app.resolve())
    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        server.sent = []
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}/app/", server.sent
        finally:
            server.shutdown()
            thread.join()


def measure(context, url, sent):
    page = context.new_page()
    cdp = context.new_cdp_session(page)
    cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4})
    cdp.send("Network.enable")
    cdp.send("Network.emulateNetworkConditions", {
        "offline": False, "latency": 150, "downloadThroughput": 1_600_000 / 8,
        "uploadThroughput": 750_000 / 8, "connectionType": "cellular3g",
    })
    page.goto(url, wait_until="commit", timeout=TIMEOUT)
    page.wait_for_selector("html[data-started]", state="attached", timeout=TIMEOUT)
    page.locator("#watch-toggle").tap(timeout=TIMEOUT)
    page.wait_for_function("watchBoot.frame && watchBoot.detection", timeout=TIMEOUT)
    sample = page.evaluate("""() => {
      const {frame, detection, longTasks} = watchBoot;
      const received = [...performance.getEntriesByType("navigation"), ...performance.getEntriesByType("resource")];
      const tasks = longTasks.filter((entry) => entry.startTime + entry.duration <= detection).map((entry) => entry.duration);
      return {
        frame_ms: Math.round(frame), detection_ms: Math.round(detection), origin: performance.timeOrigin,
        transfer_bytes: received.filter((entry) => entry.responseEnd <= detection)
          .reduce((total, entry) => total + entry.transferSize, 0),
        long_tasks: tasks.length, long_task_ms: Math.round(tasks.reduce((total, duration) => total + duration, 0)),
        longest_task_ms: Math.round(Math.max(0, ...tasks)),
      };
    }""")
    origin = sample.pop("origin")
    sample["server_bytes"] = sum(size for stamp, size in sent if origin <= stamp <= origin + sample["detection_ms"])
    return page, sample


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", type=pathlib.Path, required=True)
    parser.add_argument("--photo", type=pathlib.Path, required=True)
    parser.add_argument("--samples", type=int, default=3)
    args = parser.parse_args()
    samples = {"cold": [], "warm": []}
    with serve(args.app) as (url, sent), sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="chrome", args=SOFTWARE_GL)
        for index in range(args.samples):
            with open_context(browser, args.photo) as context:
                page, cold = measure(context, url, sent)
                print(json.dumps({"sample": index + 1, "cold": cold}), flush=True)
                samples["cold"].append(cold)
                page.wait_for_function("navigator.serviceWorker.controller", timeout=TIMEOUT)
                page.close()
                page, warm = measure(context, url, sent)
                page.close()
                print(json.dumps({"sample": index + 1, "warm": warm}), flush=True)
                samples["warm"].append(warm)
        browser.close()
    print(json.dumps({kind: {key: statistics.median(row[key] for row in rows) for key in rows[0]}
                      for kind, rows in samples.items()}))


if __name__ == "__main__":
    main()
