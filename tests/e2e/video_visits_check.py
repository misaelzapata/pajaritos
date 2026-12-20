"""Scan a chosen yard video into a stored, playable visit and delete it through its card.

usage: video_visits_check.py --url URL --clip YARD_Y4M
"""
import argparse
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "lib"))
from check_verdicts import check, finish  # noqa: E402
from memory_guard import wait_for_memory  # noqa: E402


READ_CLIPS = """async () => {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('pajaritos');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('clips').objectStore('clips').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}"""

RUN_SCAN = """async () => {
  const { scanVideoToVisits } = await import('./js/video-scan/scan-to-visits.js');
  const { visitsLoadPromise } = await import('./js/storage/visit-store.js');
  const { openVideo } = await import('./js/video-scan/frame-sampler.js');
  await visitsLoadPromise;
  const file = document.querySelector('#video-visits-input').files[0];
  const before = new Set(document.querySelectorAll('video'));
  const progress = [];
  const result = await scanVideoToVisits(file, { onProgress: value => progress.push(value) });
  const stored = await (READ_CLIPS)();
  const summaries = [];
  for (const visit of stored) {
    let duration = null;
    const video = await openVideo(visit.blob);
    try { duration = video.durationSeconds; } finally { video.close(); }
    summaries.push({
      id: visit.id, source: visit.source, recordedAt: visit.recordedAt,
      videoStartSeconds: visit.videoStartSeconds, durationSeconds: visit.durationSeconds,
      video: visit.blob instanceof Blob && visit.blob.type.startsWith('video/') && visit.blob.size > 0,
      clipDuration: duration, metadataStripped: visit.metadataStripped,
      photo: visit.photo instanceof Blob && visit.photo.type === 'image/jpeg' && visit.photo.size > 0,
      thumb: typeof visit.thumb === 'string' && visit.thumb.startsWith('data:image/jpeg;base64,')
    });
  }
  return { visits: summaries, returnedIds: result.visits.map(visit => visit.id),
    durationSeconds: result.durationSeconds, progress,
    videosGone: [...document.querySelectorAll('video')].every(video => before.has(video)) };
}""".replace("READ_CLIPS", READ_CLIPS)


def run(args, folder):
    from playwright.sync_api import sync_playwright

    clip = folder / "yard.mp4"
    subprocess.run([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(args.clip),
        "-t", "18", "-vf", "scale=1280:720,setsar=1", "-an", "-c:v", "libx264",
        "-preset", "ultrafast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", "30",
        "-g", "60", "-threads", "2", "-metadata", "creation_time=2026-11-20T10:00:00Z", str(clip),
    ], check=True, timeout=180)
    wait_for_memory()
    origin = urlsplit(args.url)
    with sync_playwright() as playwright:
        # Run the built-in finder on the CPU when the check host has no usable graphics context.
        browser = playwright.chromium.launch(channel="chrome", headless=True, args=["--disable-webgl"])
        context = browser.new_context(service_workers="block", locale="es-AR")
        context.add_init_script("localStorage.setItem('pajaritos-tour', '1'); localStorage.setItem('language', 'es');")
        try:
            page = context.new_page()
            page.set_default_timeout(850_000)
            errors, external = [], []
            page.on("pageerror", lambda error: errors.append(str(error)))

            def request_seen(request):
                address = urlsplit(request.url)
                if address.scheme in ("http", "https") and (address.scheme, address.netloc) != (origin.scheme, origin.netloc):
                    external.append(request.url)

            page.on("request", request_seen)
            page.goto(args.url, wait_until="load")
            page.wait_for_selector("html[data-started]", state="attached")
            page.evaluate("""() => {
              const input = document.createElement('input');
              input.id = 'video-visits-input'; input.type = 'file'; input.hidden = true;
              document.body.append(input);
            }""")
            page.locator("#video-visits-input").set_input_files(clip)
            try:
                result = page.evaluate(RUN_SCAN)
            finally:
                page.locator("#video-visits-input").evaluate("input => input.remove()")
            visits = result["visits"]
            visit = visits[0] if len(visits) == 1 else {}
            check("video_visits.stored", len(visits) == 1 and result["returnedIds"] == [visit.get("id")]
                  and visit.get("source") == "video" and visit.get("video")
                  and visit.get("photo") and visit.get("thumb"), visits)
            # UTC milliseconds for the creation_time written by ffmpeg.
            filmed_at_ms = 1795168800000
            check("video_visits.date", bool(visit) and abs(visit["recordedAt"] - filmed_at_ms
                  - visit["videoStartSeconds"] * 1000) <= 1000, visit)
            check("video_visits.duration", bool(visit) and 0 < visit["durationSeconds"] <= result["durationSeconds"]
                  and abs(visit["clipDuration"] - visit["durationSeconds"]) <= 1.5, visit)
            check("video_visits.metadata", visit.get("metadataStripped") is True, visit)
            phases = [value["phase"] for value in result["progress"]]
            clips = [value for value in result["progress"] if value["phase"] == "clips"]
            check("video_visits.progress", phases[0] == "scan" and phases[-1] == "clips"
                  and clips == [{"phase": "clips", "done": 0, "total": 1},
                                {"phase": "clips", "done": 1, "total": 1}]
                  and result["videosGone"], result["progress"][-3:])

            page.click("#tab-visits")
            page.wait_for_function("document.querySelectorAll('#visit-list .visit-card').length === 1")
            cards = page.locator("#visit-list .visit-card")
            check("video_visits.tag", cards.count() == 1
                  and cards.locator(".source-tag").inner_text() == "De un video", cards.inner_text())
            trash = cards.locator(".actions button").nth(2)
            trash.click()
            armed = trash.get_attribute("data-armed")
            still_stored = page.evaluate("async () => (await (" + READ_CLIPS + ")()).length")
            trash.click()
            page.wait_for_function("document.querySelectorAll('#visit-list .visit-card').length === 0")
            remaining = page.evaluate("async () => (await (" + READ_CLIPS + ")()).length")
            check("video_visits.delete", bool(armed) and still_stored == 1 and remaining == 0,
                  {"armed": armed, "before": still_stored, "after": remaining})
            check("video_visits.origin", not external, external)
            check("video_visits.errors", not errors, errors)
        finally:
            context.close()
            browser.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", required=True)
    parser.add_argument("--clip", type=Path, required=True)
    args = parser.parse_args()
    try:
        with tempfile.TemporaryDirectory(prefix="video_visits_") as temporary:
            run(args, Path(temporary))
    except Exception as error:
        check("video_visits.run", False, f"{type(error).__name__}: {error}")
    return finish()


if __name__ == "__main__":
    sys.exit(main())
