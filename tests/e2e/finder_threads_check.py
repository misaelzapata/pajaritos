"""Exercise the shipped WASM finder and the app's published headers on a private loopback fixture."""
import argparse
import functools
import http.server
from pathlib import Path
import subprocess
import sys
import threading
from contextlib import contextmanager
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests/lib"))

# A small opset 17 ONNX graph with the finder input/output contract. Scores are
# [0.6875, 0.5, 0.375] + mean(R,G,B) / 4. White and black use actual WASM arithmetic.
MODEL = (
    "CAg6uQMKQAoGaW1hZ2VzEgpicmlnaHRuZXNzIgpSZWR1Y2VNZWFuKg0KBGF4ZXNAAkADoAEHKg8KCGtlZXBkaW1zGACgAQIK"
    "IgoKYnJpZ2h0bmVzcwoHd2VpZ2h0cxIGY2hhbmdlIgNNdWwKHAoGY2hhbmdlCgVmbG9vchIGc2NvcmVzIgNBZGQSB2ZpeHR1"
    "cmUqEwgBCAMQBzoDDgAQQgZsYWJlbHMqQQgBCAMIBBABIjAAAAAAAACAPwAAgEAAAKBAAAAAQAAAQEAAAOBAAAAAQQAAgD8A"
    "AABAAACAQAAAwEBCBWJveGVzKh0IAQgDEAEiDAAAgD4AAIA+AACAPkIHd2VpZ2h0cyobCAEIAxABIgwAADA/AAAAPwAAwD5C"
    "BWZsb29yWiAKBmltYWdlcxIWChQIARIQCgIIAQoCCAMKAggICgIICFojChFvcmlnX3RhcmdldF9zaXplcxIOCgwIBxIICgII"
    "AQoCCAJiGAoGbGFiZWxzEg4KDAgHEggKAggBCgIIA2IbCgVib3hlcxISChAIARIMCgIIAQoCCAMKAggEYhgKBnNjb3JlcxIO"
    "CgwIARIICgIIAQoCCANCBAoAEBE="
)

LOOK = """async encoded => {
  const entry = document.querySelector('script[type=module][src$="js/main.js"]').src;
  const fromApp = file => import(new URL(file, entry).href);
  const {createOnnxFinder} = await fromApp('finder/onnx-finder.js');
  const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0)).buffer;
  const finder = await createOnnxFinder({id:'fixture', inputSize:8}, bytes, false);
  const image = new Image();
  image.src = 'img/examples/rufous-hornero-573966082.webp';
  try {
    const frame = document.createElement('canvas');
    frame.width = frame.height = 8;
    const ctx = frame.getContext('2d');
    const predictions = [];
    for (const color of ['white', 'black']) {
      ctx.fillStyle = color;
      ctx.fillRect(0,0,8,8);
      const boxes = await finder.detect(frame,10,0.1);
      predictions.push(boxes.map(b => [b.class, b.score]));
    }
    await image.decode();
    const {engineBody, readEngineReply, ENGINE_TYPE} = await fromApp('protocol/engine-wire.js');
    const packet = await readEngineReply(new Response(engineBody({count:7}),
        {headers:{'Content-Type':ENGINE_TYPE}}));
    const catalog = await (await fetch('models/buscadores.json')).json();
    await fromApp('multivista/qr-scan-reader.js');
    return {threads:finder.threads, predictions, width:image.naturalWidth,
            packet:packet.count, catalog:catalog.lista.length};
  } finally {
    finder.release();
  }
}"""


def policies(app):
    # Consume the same header generator as the public build, including the finder-specific CSP.
    source = """import {appHeaders} from './landing/worker/scripts/app-headers.mjs';
                console.log(appHeaders(process.argv[1], '/app/', process.argv.slice(2)));"""
    # The assembled static tree may also contain the preceding release for open tabs.
    prefixes = [folder.name + "/" for folder in app.glob("v[0-9]*") if (folder / "finder-worker.js").is_file()]
    generated = subprocess.check_output(
        ["node", "--input-type=module", "-e", source, str(app), *(prefixes or [""])], cwd=ROOT, text=True)
    rules = {}
    for line in generated.splitlines():
        if line.startswith("/"):
            rule = rules.setdefault(line, {})
        elif line.startswith("  ") and not line.strip().startswith("!"):
            key, value = line.strip().split(": ", 1)
            rule[key] = value
    return rules


@contextmanager
def site(app, isolated):
    rules = policies(app)
    # Private CI omits the basic finder's model release. Keep all shipped worker,
    # image, runtime and page bytes and hashes in the actual service worker.
    manifest = (app / "sw.js").read_bytes()
    if not (app / "models/coco/round34/model.json").exists():
        manifest = b"".join(line for line in manifest.splitlines(keepends=True)
                            if not line.lstrip().startswith(b'["models/coco/'))
    requests = []

    class Handler(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def end_headers(self):
            path = urlsplit(self.path).path
            for key, value in {**rules["/app/*"], **rules.get("/app" + path, {})}.items():
                if isolated or not key.startswith("Cross-Origin-"):
                    self.send_header(key, value)
            super().end_headers()

        def do_GET(self):
            path = urlsplit(self.path).path
            requests.append(path)
            if path == "/sw.js":
                self.send_response(200)
                self.send_header("Content-Type", "text/javascript")
                self.send_header("Content-Length", str(len(manifest)))
                self.end_headers()
                self.wfile.write(manifest)
            else:
                super().do_GET()

    class Server(http.server.ThreadingHTTPServer):
        request_queue_size = 128

    with Server(("127.0.0.1", 0), functools.partial(Handler, directory=str(app))) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}/", requests
        finally:
            server.shutdown()
            thread.join()


def check(page, threads, isolated):
    assert page.evaluate("window.crossOriginIsolated === true") == isolated
    result = page.evaluate(LOOK, MODEL)
    assert result["threads"] == threads, result
    assert result["predictions"] == [
        [["bird", .9375], ["person", .75], ["dog", .625]],
        [["bird", .6875], ["person", .5], ["dog", .375]],
    ], result
    assert result["width"] > 0 and result["catalog"] > 0 and result["packet"] == 7, result
    return result


def main():
    from playwright.sync_api import sync_playwright
    from guarded_browser import browser

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", type=Path, required=True)
    parser.add_argument("--browser", choices=["chrome", "webkit"], required=True)
    args = parser.parse_args()
    with sync_playwright() as playwright, browser(playwright, args.browser) as started:
        for isolated in (False, True):
            with site(args.app.resolve(), isolated) as (url, requests):
                # Observe the real WASM binary without a service worker prefetching both runtimes.
                with started.new_context(service_workers="block") as context:
                    page = context.new_page()
                    page.goto(url, wait_until="domcontentloaded")
                    page.wait_for_selector("html[data-started]", state="attached")
                    # Two threads only in Chromium: WebKit runs the threaded build slower than one thread.
                    threads = 2 if isolated and args.browser == "chrome" else 1
                    online = check(page, threads, isolated)
                    runtime = "ort-wasm-simd-threaded.wasm" if threads == 2 else "ort-wasm-simd.wasm"
                    assert "/lib/ort/" + runtime in requests, requests[-12:]
                    print(args.browser, runtime, online, flush=True)
                if isolated:
                    with started.new_context() as context:
                        page = context.new_page()
                        page.goto(url, wait_until="domcontentloaded")
                        page.wait_for_function("() => navigator.serviceWorker.controller", timeout=120_000)
                        context.set_offline(True)
                        page.reload(wait_until="domcontentloaded")
                        page.wait_for_selector("html[data-started]", state="attached")
                        assert check(page, threads, True) == online
                        print(args.browser, "offline replay passed with", threads, "thread(s)", flush=True)
    print("RESULT: PASS", flush=True)


if __name__ == "__main__":
    main()
