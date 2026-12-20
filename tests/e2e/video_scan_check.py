"""Scan local yard videos into appearances with default settings and the built-in finder.

usage: video_scan_check.py --url URL --clip YARD_Y4M --photo EMPTY_YARD_JPG [--person-frame PRIVATE_JPG]
"""
import argparse
import subprocess
import sys
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "lib"))
from check_verdicts import check, finish  # noqa: E402
from memory_guard import wait_for_memory  # noqa: E402


def build_videos(args, folder):
    encoder = ["-an", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "20",
               "-pix_fmt", "yuv420p", "-r", "30", "-g", "60", "-threads", "2"]
    base = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(args.clip)]
    for name, seconds in (("yard.mp4", 18), ("empty.mp4", 9)):
        subprocess.run([*base, "-t", str(seconds), "-vf", "scale=1280:720,setsar=1",
                        *encoder, str(folder / name)], check=True, timeout=180)
    if args.person_frame:
        overlay = ("[0:v]scale=1280:720,setsar=1[yard];"
                   "[1:v]scale=1280:720,setsar=1[person];"
                   "[yard][person]overlay=0:0:enable='gte(t,12)*lt(t,13)':shortest=1[out]")
        subprocess.run([*base, "-loop", "1", "-i", str(args.person_frame), "-filter_complex", overlay,
                        "-map", "[out]", "-t", "18", *encoder, str(folder / "person.mp4")],
                       check=True, timeout=180)


RUN_SCAN = """async (mode) => {
  const { finder } = await import('./js/finder/finder.js');
  const { scanVideo } = await import('./js/video-scan/scan-video.js');
  const { SAMPLES_PER_SECOND } = await import('./js/video-scan/frame-sampler.js');
  const file = document.querySelector('#video-scan-input').files[0];
  const before = new Set(document.querySelectorAll('video'));
  const controller = new AbortController();
  const progress = { calls: 0, rising: true, consistent: true, lastFraction: 0, lastTime: -1 };
  const result = { progress };
  const started = performance.now();
  const originalDetect = finder?.detect;
  try {
    if (mode === 'finder-error') {
      finder.detect = () => { throw new Error('Test finder failure'); };
    }
    const scan = await scanVideo(file, { signal: controller.signal, onProgress: (value) => {
      progress.calls++;
      progress.rising &&= value.fraction > progress.lastFraction;
      progress.expectedFrames = Math.ceil(value.durationSeconds * SAMPLES_PER_SECOND);
      progress.consistent &&= value.fraction <= 1 && value.timeSeconds > progress.lastTime &&
        Math.abs(value.timeSeconds - (progress.calls - 1) / SAMPLES_PER_SECOND) < 1e-8 &&
        Math.abs(value.fraction - progress.calls / progress.expectedFrames) < 1e-8 &&
        Number.isInteger(value.appearancesSoFar) && value.appearancesSoFar >= 0;
      progress.lastFraction = value.fraction;
      progress.lastTime = value.timeSeconds;
      if (mode === 'cancel' && progress.calls === 10) controller.abort();
    }});
    result.durationSeconds = scan.durationSeconds;
    result.appearances = scan.appearances.map(appearance => ({
      startSeconds: appearance.startSeconds, endSeconds: appearance.endSeconds,
      species: appearance.species, speciesCandidates: appearance.speciesCandidates,
      photo: { blob: appearance.photo instanceof Blob, type: appearance.photo?.type, size: appearance.photo?.size },
      thumb: typeof appearance.thumb === 'string' && appearance.thumb.startsWith('data:image/jpeg;base64,'),
      birdBox: appearance.birdBox, photoTimeSeconds: appearance.photoTimeSeconds
    }));
  } catch (error) {
    result.error = { name: error.name, code: error.code, message: error.message };
  } finally {
    if (originalDetect && mode === 'finder-error') finder.detect = originalDetect;
    result.videosGone = [...document.querySelectorAll('video')].every(item => before.has(item));
  }
  result.elapsedSeconds = (performance.now() - started) / 1000;
  return result;
}"""


def with_file(page, path, expression, argument=None):
    page.evaluate("""() => {
      const input = document.createElement('input');
      input.id = 'video-scan-input'; input.type = 'file'; input.hidden = true;
      document.body.append(input);
    }""")
    try:
        page.locator("#video-scan-input").set_input_files(path)
        return page.evaluate(expression, argument)
    finally:
        page.locator("#video-scan-input").evaluate("input => input.remove()")


def progress_passed(result):
    progress = result["progress"]
    return (not result.get("error") and progress["calls"] == progress.get("expectedFrames")
            and progress["rising"] and progress["consistent"] and progress["lastFraction"] == 1
            and result["videosGone"])


def run(args, folder):
    from playwright.sync_api import sync_playwright

    build_videos(args, folder)
    wait_for_memory()
    with sync_playwright() as playwright:
        # Run the built-in finder on the CPU when the check host has no usable graphics context.
        browser = playwright.chromium.launch(channel="chrome", headless=True, args=["--disable-webgl"])
        context = browser.new_context(service_workers="block")
        try:
            page = context.new_page()
            page.set_default_timeout(850_000)
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.goto(args.url, wait_until="load")
            page.wait_for_selector("html[data-started]", state="attached")
            baseline = with_file(page, args.photo, """async () => {
              const finderModule = await import('./js/finder/finder.js');
              const selected = document.getElementById('setting-finder-id').value;
              finderModule.selectFinder('basic');
              if (!await finderModule.ensureModelsForPhoto()) throw new Error('Models unavailable');
              const { finder } = finderModule;
              const { createFrameLook } = await import('./js/video-scan/frame-look.js');
              const { minScore } = await import('./js/state/settings.js');
              const { isPetGuardOn } = await import('./js/privacy/people-guard.js');
              const image = await createImageBitmap(document.querySelector('#video-scan-input').files[0]);
              const canvas = document.createElement('canvas');
              canvas.width = image.width; canvas.height = image.height;
              canvas.getContext('2d').drawImage(image, 0, 0); image.close();
              const builtIn = Boolean(finder && !finder.inputSize);
              let failed = false;
              const look = await createFrameLook(minScore(), isPetGuardOn(), () => { failed = true; })
                ({ canvas, timeSeconds: 0 });
              finderModule.selectFinder(selected);
              return { person: look.person, pet: look.pet, failed, builtIn };
            }""")
            check("video_scan.baseline", baseline["builtIn"] and not baseline["failed"]
                  and not baseline["person"] and not baseline["pet"], baseline)

            yard = with_file(page, folder / "yard.mp4", RUN_SCAN)
            appearances = yard.get("appearances", [])
            appearance = appearances[0] if len(appearances) == 1 else {}
            check("video_scan.yard", not yard.get("error") and len(appearances) == 1
                  and 7 <= appearance["startSeconds"] <= 10.5
                  and 17.5 <= appearance["endSeconds"] <= yard["durationSeconds"], yard)
            photo = appearance.get("photo", {})
            box = appearance.get("birdBox", {})
            check("video_scan.photo", photo.get("blob") is True and photo.get("type") == "image/jpeg"
                  and photo.get("size", 0) > 10_000 and appearance.get("thumb") is True
                  and box.get("w", 0) > 0 and box.get("h", 0) > 0
                  and appearance["startSeconds"] <= appearance["photoTimeSeconds"] <= appearance["endSeconds"],
                  appearance)
            names = [(appearance.get("species") or {}).get("es")]
            names.extend(candidate.get("es") for candidate in appearance.get("speciesCandidates", []))
            check("video_scan.species", "Gorrión común" in names, names)
            if yard.get("durationSeconds"):
                print(f"speed yard.mp4: {yard['elapsedSeconds'] / yard['durationSeconds']:.3f} "
                      "minutes of work per minute of video", flush=True)

            empty = with_file(page, folder / "empty.mp4", RUN_SCAN)
            check("video_scan.empty", not empty.get("error") and empty.get("appearances") == [], empty)
            completed = [yard, empty]
            if args.person_frame:
                person = with_file(page, folder / "person.mp4", RUN_SCAN)
                check("video_scan.person", not person.get("error") and all(
                    item["endSeconds"] <= 11.5 or item["startSeconds"] >= 15.0
                    for item in person.get("appearances", [])), person)
                completed.append(person)
            else:
                print("SKIP video_scan.person: --person-frame was not supplied", flush=True)
            check("video_scan.progress", all(progress_passed(item) for item in completed),
                  [item["progress"] for item in completed])

            cancelled = with_file(page, folder / "yard.mp4", RUN_SCAN, "cancel")
            check("video_scan.cancel", cancelled.get("error", {}).get("name") == "AbortError"
                  and cancelled["progress"]["calls"] == 10 and cancelled["videosGone"], cancelled)
            failed = with_file(page, folder / "yard.mp4", RUN_SCAN, "finder-error")
            check("video_scan.finder_failure", failed.get("error", {}).get("message") == "Test finder failure"
                  and failed["progress"]["calls"] == 0 and failed["videosGone"], failed)
            check("video_scan.errors", not errors, errors)
        finally:
            context.close()
            browser.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", required=True)
    parser.add_argument("--clip", type=Path, required=True)
    parser.add_argument("--photo", type=Path, required=True)
    parser.add_argument("--person-frame", type=Path)
    args = parser.parse_args()
    try:
        with tempfile.TemporaryDirectory(prefix="video_scan_") as temporary:
            run(args, Path(temporary))
    except Exception as error:
        check("video_scan.run", False, f"{type(error).__name__}: {error}")
    return finish()


if __name__ == "__main__":
    sys.exit(main())
