#!/usr/bin/env python3
"""Measure QR decoding on identical legacy-scaled and full-resolution pictures."""

import argparse
import functools
import http.server
import json
import pathlib
import threading

from playwright.sync_api import sync_playwright


class BenchmarkHandler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/qr-benchmark":
            body = b"<!doctype html><meta charset=utf-8><title>QR benchmark</title>"
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    def log_message(self, *args):
        pass


BENCHMARK = r"""async ({fixture, repetitions, mode, flowOnly}) => {
  const {readQrCode} = await import('/app/js/ui/qr-reader.js');
  const frozen = fixture.codes[1];
  const makeSource = (kind) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1920;
    canvas.height = 1080;
    const context = canvas.getContext('2d', {willReadFrequently: true});
    context.fillStyle = '#69746c';
    context.fillRect(0, 0, canvas.width, canvas.height);
    if (kind === 'empty') return canvas;
    const total = frozen.rows.length + 8;
    const cell = 630 / total;
    context.translate(960, 540);
    if (kind === 'turned') context.rotate(0.16);
    context.fillStyle = '#eeeeea';
    context.fillRect(-315, -315, 630, 630);
    context.fillStyle = '#202522';
    frozen.rows.forEach((row, y) => [...row].forEach((dark, x) => {
      if (dark === '1') context.fillRect(-315 + (x + 4) * cell, -315 + (y + 4) * cell, cell + 0.2, cell + 0.2);
    }));
    return canvas;
  };
  const picture = (source, mode) => {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', {willReadFrequently: true});
    if (mode === 'legacy-800') {
      canvas.width = 800;
      canvas.height = 450;
      context.drawImage(source, 0, 0, 800, 450);
    } else {
      canvas.width = 1080;
      canvas.height = 1080;
      context.drawImage(source, 420, 0, 1080, 1080, 0, 0, 1080, 1080);
    }
    return context.getImageData(0, 0, canvas.width, canvas.height);
  };
  const summary = (times) => {
    const sorted = [...times].sort((a,b) => a-b);
    return {
      firstMs: times[0],
      medianMs: sorted[Math.floor(sorted.length / 2)],
      p95Ms: sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)],
      samplesMs: times,
    };
  };
  if (flowOnly) {
    const source = makeSource('clean');
    const elapsed = [];
    const waits = [];
    const copies = [];
    const reads = [];
    let decoded = 0;
    for (let i=0; i<repetitions; i++) {
      const started = performance.now();
      if (mode === 'legacy-800') await new Promise(resolve => setTimeout(resolve, 300));
      else await new Promise(resolve => requestAnimationFrame(resolve));
      const ready = performance.now();
      const image = picture(source, mode);
      const copied = performance.now();
      const text = readQrCode(image);
      const finished = performance.now();
      if (text !== frozen.text) throw new Error('Scheduled QR fixture did not decode');
      decoded++;
      elapsed.push(finished - started);
      waits.push(ready - started);
      copies.push(copied - ready);
      reads.push(finished - copied);
    }
    return {
      userAgent: navigator.userAgent,
      repetitions,
      payloadBytes: new TextEncoder().encode(frozen.text).length,
      result: [{decoder: 'existing', mode, decoded,
        readyFrameToDecode: summary(elapsed),
        scheduledWait: summary(waits),
        frameCopy: summary(copies),
        decode: summary(reads)}],
    };
  }
  const result = [];
  for (const frameMode of [mode]) {
    for (const kind of ['clean', 'turned', 'empty']) {
      const image = picture(makeSource(kind), frameMode);
      const times = [];
      let decoded = 0;
      for (let i=0; i<repetitions; i++) {
        const started = performance.now();
        const text = readQrCode(image);
        times.push(performance.now() - started);
        if (text === frozen.text) decoded++;
        if (text !== null && text !== frozen.text) throw new Error('Unexpected QR payload');
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      if (decoded !== (kind === 'empty' ? 0 : repetitions)) throw new Error('QR fixture did not decode every time');
      result.push({decoder: 'existing', mode: frameMode, kind, width: image.width, height: image.height, decoded, ...summary(times)});
    }
  }
  return {userAgent: navigator.userAgent, repetitions, payloadBytes: new TextEncoder().encode(frozen.text).length, result};
}"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=pathlib.Path, default=pathlib.Path(__file__).resolve().parents[2])
    parser.add_argument("--out", type=pathlib.Path)
    parser.add_argument("--repetitions", type=int, default=11)
    parser.add_argument("--flow-only", action="store_true", help="Time one ready source frame through polling/rAF, copy and decode")
    parser.add_argument("--chromium-executable", type=pathlib.Path)
    parser.add_argument("--webkit-executable", type=pathlib.Path)
    args = parser.parse_args()
    fixture = json.loads((args.repo / "tests/fixtures/qr_codes.json").read_text())
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(BenchmarkHandler, directory=str(args.repo)))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    report = {
        "fixture": "tests/fixtures/qr_codes.json codes[1]",
        "source": "1920x1080; 630px QR including quiet zone",
        "measurement": "ready frame through schedule, copy and decode; excludes camera acquisition and module import" if args.flow_only else "decoder calls only; clean QR starts in a fresh page per geometry",
        "browsers": {},
    }
    try:
        with sync_playwright() as playwright:
            for name in ["chromium", "webkit"]:
                executable = getattr(args, name + "_executable")
                options = {"executable_path": str(executable)} if executable else {}
                browser = getattr(playwright, name).launch(headless=True, **options)
                try:
                    browser_result = None
                    for mode in ["legacy-800", "centre-1080"]:
                        page = browser.new_page()
                        try:
                            page.goto(f"http://127.0.0.1:{server.server_port}/qr-benchmark")
                            result = page.evaluate(BENCHMARK, {"fixture": fixture, "repetitions": args.repetitions, "mode": mode, "flowOnly": args.flow_only})
                            if browser_result is None:
                                browser_result = result
                            else:
                                browser_result["result"].extend(result["result"])
                        finally:
                            page.close()
                    report["browsers"][name] = browser_result
                finally:
                    browser.close()
    finally:
        server.shutdown()
        server.server_close()
    output = json.dumps(report, indent=2)
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(output + "\n")
    print(output)


if __name__ == "__main__":
    main()
