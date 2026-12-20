"""Chosen video frames, cancellation and bounded memory in the public app.

usage: video_frames_check.py --url URL --browser chromium|webkit [--long-minutes 20]
"""
import argparse
import contextlib
import math
import os
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path
from urllib.parse import urlsplit

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "lib"))
from check_verdicts import check, finish  # noqa: E402
from memory_guard import stop_if_memory_is_low, wait_for_memory  # noqa: E402


MEMORY_LIMIT_BYTES = 60_000_000
PROCESS_MARK = "VIDEO_FRAMES_CHECK_MARK"


def build_videos(folder, long_minutes):
    """The tiny binary pattern keeps fixture generation cheap at full video resolution."""
    for name, seconds, size, codec, keyframes in (
        ("numbered.mp4", 30, "1280:720", "mp4", 30),
        ("numbered.webm", 10, "1280:720", "webm", 30),
        ("long.mp4", long_minutes * 60, "1920:1080", "mp4", 60),
    ):
        pattern = ("nullsrc=s=16x2:r=30,"
                   "geq=lum='255*bitand(floor(N/pow(2,floor(X))),1)':cb=128:cr=128,"
                   f"scale={size}:flags=neighbor,setsar=1")
        encoder = (["-c:v", "libx264", "-preset", "ultrafast", "-crf", "24"] if codec == "mp4" else
                   ["-c:v", "libvpx", "-deadline", "realtime", "-cpu-used", "8", "-b:v", "500k", "-live", "1"])
        command = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", pattern,
                   "-t", str(seconds), "-an", *encoder, "-pix_fmt", "yuv420p", "-g", str(keyframes),
                   "-threads", "2", str(folder / name)]
        subprocess.run(command, check=True, timeout=450)
        print(f"fixture {name}: {seconds:g} s, {(folder / name).stat().st_size / 1e6:.1f} MB", flush=True)
    (folder / "not_a_video.mp4").write_bytes(os.urandom(4096))


def process_memory(mark):
    """Count all marked browser processes, including decoder and GPU processes."""
    import psutil

    stop_if_memory_is_low()
    total = 0
    processes = 0
    errors = []
    for process in psutil.process_iter(["pid", "name"]):
        try:
            if process.environ().get(PROCESS_MARK) != mark:
                continue
            try:
                total += process.memory_full_info().pss
                processes += 1
            except (psutil.AccessDenied, AttributeError) as error:
                errors.append(f"{process.info['name']}: {type(error).__name__}")
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            continue
    return {"bytes": total, "processes": processes, "errors": errors}


@contextlib.contextmanager
def launch_browser(playwright, kind, mark):
    # The environment marker also reaches browser children that decode video outside the renderer.
    wait_for_memory()
    options = {"channel": "chrome", "args": ["--enable-precise-memory-info"]} if kind == "chromium" else {}
    launcher = playwright.chromium if kind == "chromium" else playwright.webkit
    browser = launcher.launch(headless=True, env={**os.environ, PROCESS_MARK: mark}, **options)
    try:
        yield browser
    finally:
        browser.close()


RUN_SAMPLE = """async ({ mode, seconds }) => {
  const { openVideo } = await import('./js/video-scan/frame-sampler.js');
  const file = document.querySelector('#video-frames-input').files[0];
  const before = new Set(document.querySelectorAll('video'));
  const controller = new AbortController();
  const result = { frames: 0, bad: [], reused: true, sized: true, memory: {} };
  const started = performance.now();
  let reader;
  let video;
  let url;
  let previousCanvas;
  let elapsedMs = 0;
  try {
    reader = await openVideo(file, { signal: mode === 'cancel' ? undefined : controller.signal });
    result.metadata = [reader.durationSeconds, reader.widthPx, reader.heightPx];
    video = [...document.querySelectorAll('video')].find(item => !before.has(item));
    url = video?.src;
    const style = video && getComputedStyle(video);
    result.painted = !!video && !video.hidden && video.muted && video.playsInline &&
      video.getAttribute('aria-hidden') === 'true' && style.display !== 'none' &&
      style.position === 'fixed' && style.opacity === '0' && style.pointerEvents === 'none';
    const expectedCount = Math.ceil(seconds * 2.5);
    const checkpoint = Math.max(1, Math.ceil(expectedCount * 0.1));
    let nextStarted = performance.now();
    for await (const frame of reader.frames({ signal: controller.signal })) {
      elapsedMs += performance.now() - nextStarted;
      const { index, count, timeSeconds, canvas } = frame;
      const row = canvas.getContext('2d').getImageData(0, Math.floor(canvas.height / 2), canvas.width, 1).data;
      let decoded = 0;
      for (let bit = 0; bit < 16; bit += 1) {
        const x = Math.floor((bit + 0.5) * canvas.width / 16);
        if (row[x * 4] >= 128) decoded |= 1 << bit;
      }
      const expected = Math.round(timeSeconds * 30) % 65536;
      const difference = Math.min(Math.abs(decoded - expected), 65536 - Math.abs(decoded - expected));
      if ((index !== result.frames || count !== expectedCount ||
           Math.abs(timeSeconds - result.frames / 2.5) > 1e-8 || difference > 1) && result.bad.length < 5) {
        result.bad.push({ index, count, timeSeconds, decoded, expected });
      }
      result.reused &&= !previousCanvas || previousCanvas === canvas;
      previousCanvas = canvas;
      result.sized &&= canvas.width === 1280 && canvas.height === 720;
      result.frames += 1;
      if (mode === 'long' && (result.frames === checkpoint || result.frames === expectedCount)) {
        const pss = await window.__videoFramesMemory();
        result.memory[result.frames === checkpoint ? 'tenth' : 'end'] = {
          pss, heap: performance.memory?.usedJSHeapSize ?? null
        };
      }
      if (mode === 'cancel' && result.frames === 10) controller.abort();
      nextStarted = performance.now();
    }
    if (mode === 'long') {
      const timeSeconds = 0.8;
      const canvas = await reader.frameAt(timeSeconds);
      const row = canvas.getContext('2d').getImageData(0, Math.floor(canvas.height / 2), canvas.width, 1).data;
      let decoded = 0;
      for (let bit = 0; bit < 16; bit += 1) {
        const x = Math.floor((bit + 0.5) * canvas.width / 16);
        if (row[x * 4] >= 128) decoded |= 1 << bit;
      }
      result.frameAt = { width: canvas.width, height: canvas.height, decoded, ownCanvas: canvas !== previousCanvas };
    }
  } catch (error) {
    result.error = { name: error.name, code: error.code, message: error.message };
  } finally {
    reader?.close();
    reader?.close();
    result.videosGone = [...document.querySelectorAll('video')].every(item => before.has(item));
    if (mode === 'cancel' && url) {
      try { await fetch(url); result.revoked = false; }
      catch { result.revoked = true; }
    }
  }
  result.durationMs = performance.now() - started;
  result.meanMs = result.frames ? elapsedMs / result.frames : null;
  return result;
}"""


def sample(page, path, mode, seconds):
    page.evaluate("""() => {
      const input = document.createElement('input');
      input.id = 'video-frames-input';
      input.type = 'file';
      input.hidden = true;
      document.body.append(input);
    }""")
    try:
        page.locator("#video-frames-input").set_input_files(path)
        return page.evaluate(RUN_SAMPLE, {"mode": mode, "seconds": seconds})
    finally:
        page.locator("#video-frames-input").evaluate("input => input.remove()")


def frames_passed(result, count):
    return (not result.get("error") and result["frames"] == count and not result["bad"]
            and result["reused"] and result["sized"] and result["painted"] and result["videosGone"])


def memory_passed(result, key):
    tenth = result["memory"].get("tenth", {}).get(key)
    end = result["memory"].get("end", {}).get(key)
    if key == "pss":
        if not tenth or not end or tenth["errors"] or end["errors"]:
            return False
        if not tenth["processes"] or not end["processes"]:
            return False
        tenth, end = tenth["bytes"], end["bytes"]
    return tenth is not None and end is not None and end - tenth <= MEMORY_LIMIT_BYTES


def run(args, folder):
    from playwright.sync_api import sync_playwright

    build_videos(folder, args.long_minutes)
    mark = uuid.uuid4().hex
    with sync_playwright() as playwright, launch_browser(playwright, args.browser, mark) as browser:
        context = browser.new_context(service_workers="block")
        try:
            page = context.new_page()
            origin = urlsplit(args.url)
            unexpected_requests = []

            def request_seen(request):
                parsed = urlsplit(request.url)
                if parsed.scheme != "blob" and (parsed.scheme, parsed.netloc) != (origin.scheme, origin.netloc):
                    unexpected_requests.append(request.url)

            page.on("request", request_seen)
            page.expose_function("__videoFramesMemory", lambda: process_memory(mark))
            page.goto(args.url, wait_until="load")
            for name, seconds in (("numbered.mp4", 30), ("numbered.webm", 10)):
                result = sample(page, folder / name, "numbered", seconds)
                print(f"speed {name}: {result['meanMs']} ms/frame (seek + draw)", flush=True)
                check(f"video_frames.{name}", frames_passed(result, int(seconds * 2.5)), result)

            result = sample(page, folder / "numbered.mp4", "cancel", 30)
            check("video_frames.cancel",
                  result.get("error", {}).get("name") == "AbortError" and 10 <= result["frames"] <= 11
                  and result["videosGone"] and result.get("revoked") is True, result)

            result = sample(page, folder / "not_a_video.mp4", "unreadable", 0)
            check("video_frames.unreadable",
                  result.get("error", {}).get("code") == "unreadable" and result["durationMs"] < 20_000
                  and result["videosGone"], result)

            seconds = args.long_minutes * 60
            result = sample(page, folder / "long.mp4", "long", seconds)
            print(f"speed long.mp4: {result['meanMs']} ms/frame (seek + draw)", flush=True)
            check("video_frames.long_order", frames_passed(result, math.ceil(seconds * 2.5)), result)
            still = result.get("frameAt", {})
            check("video_frames.frame_at", still.get("width") == 1920 and still.get("height") == 1080
                  and abs(still.get("decoded", -999) - 24) <= 1 and still.get("ownCanvas") is True, still)
            check("video_frames.long_pss", memory_passed(result, "pss"), result["memory"])
            if args.browser == "chromium":
                check("video_frames.long_heap", memory_passed(result, "heap"), result["memory"])
            check("video_frames.network", not unexpected_requests, unexpected_requests)
        finally:
            context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", required=True)
    parser.add_argument("--browser", choices=("chromium", "webkit"), required=True)
    parser.add_argument("--long-minutes", type=float, default=20)
    args = parser.parse_args()
    if not math.isfinite(args.long_minutes) or args.long_minutes < 1 / 60:
        parser.error("--long-minutes must be at least 1/60 (one second)")
    try:
        with tempfile.TemporaryDirectory(prefix="video_frames_") as temporary:
            run(args, Path(temporary))
    except Exception as error:
        check("video_frames.run", False, f"{type(error).__name__}: {error}")
    return finish()


if __name__ == "__main__":
    sys.exit(main())
