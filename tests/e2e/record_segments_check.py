"""A bird that stays past the chosen cut is recorded in linked clips: with «Cortar cada 1 min», a synthetic bird kept
in front of the camera for about 75 s gives a first clip of about 60 s and a second one that names the first as its
previous clip, both stored with their video, and the watch goes on recording without a tap in between.

The camera, the detector and the pairing are recording_wake_check's: a moving synthetic canvas, a deterministic
finder, and a phone paired with the open build's engine. The observing loop, MediaRecorder and the stored visits are
the app's own.

usage: record_segments_check.py --engine <multivista binary> --app <app folder> --work <folder> [--browser chrome|webkit]
Prints PASS or FAIL per step and RESULT: PASS or FAIL; the exit status is 0 only when every step passed.
"""
import argparse
import json
import pathlib
import sys
import time

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))
from direct_site import serve_app
from ci_finder import install_finder
from guarded_browser import browser
from recording_wake_check import SYNTHETIC_CAMERA, pair, wait_for
from resilience_engine import DesktopEngine

CUT_SECONDS = 60
BIRD_STAYS_SECONDS = 75
# The cut setting on top of recording_wake_check's settings.
CUT_EVERY_MINUTE = ("(() => { const s = JSON.parse(localStorage.getItem('pajaritos-settings') || '{}');"
                    f" s.maxVisitSeconds = {CUT_SECONDS}; localStorage.setItem('pajaritos-settings', JSON.stringify(s)); }})()")
STORED_CLIPS = """() => window.__videos.clips().filter((clip) => clip.blob?.size > 100).map((clip) => ({
    id: String(clip.id), previous: clip.previousClipId ? String(clip.previousClipId) : '',
    seconds: Number(clip.durationSeconds ?? clip.duration ?? clip.dur ?? 0)}))"""


def run(arguments):
    app, work = pathlib.Path(arguments.app).resolve(), pathlib.Path(arguments.work).resolve()
    work.mkdir(parents=True, exist_ok=True)
    files, site = serve_app(app)
    engine = None
    failed = []

    def check(subject, passed, detail=""):
        print(f"{'PASS' if passed else 'FAIL'} segments: {subject}" + (f" ({detail})" if detail else ""), flush=True)
        if not passed:
            failed.append(subject)

    try:
        engine = DesktopEngine(arguments.engine, app, work / "engine", site)
        token = pair(engine)
        with sync_playwright() as playwright, browser(playwright, arguments.browser, [
                "--disable-gpu", "--autoplay-policy=no-user-gesture-required"]) as started:
            context = started.new_context(ignore_https_errors=True, service_workers="block",
                                          user_agent="Synthetic Android")
            install_finder(context)
            context.add_init_script(SYNTHETIC_CAMERA + ";\n" + CUT_EVERY_MINUTE)
            context.add_init_script("localStorage.setItem('pajaritos-pairing-token'," + json.dumps(token) + ");")
            page = context.new_page()
            page.goto(f"{engine.phone_url}?diag&basicFinder=page")
            page.wait_for_function("document.documentElement.hasAttribute('data-started')", timeout=30000)
            page.evaluate("""async()=>{ window.testActivity=await import('/js/state/activity.js');
              window.testMotion=await import('/js/motion/frame-reader.js'); }""")
            check("the cut is one minute", page.evaluate("document.getElementById('setting-max-visit-seconds').value")
                  == str(CUT_SECONDS))
            page.locator("#watch-toggle").click()
            check("observing", wait_for(page, "testActivity.watching && testMotion.motionFrameReader.ready", 20))
            page.evaluate("window.__birdVisible=true")
            check("a bird starts a recording", wait_for(page, "testActivity.recording", 10))
            began, gaps, last = time.monotonic(), 0, True
            while time.monotonic() - began < BIRD_STAYS_SECONDS:
                recording = page.evaluate("testActivity.recording")
                gaps += 1 if (last and not recording) else 0
                last = recording
                page.wait_for_timeout(250)
            check("the recording never stopped while the bird stayed", gaps == 0, f"{gaps} stops")
            page.evaluate("window.__birdVisible=false")
            stored = wait_for(page, f"({STORED_CLIPS})().length >= 2", 40)
            clips = page.evaluate(STORED_CLIPS)
            check("two clips are stored with their video", stored, json.dumps(clips))
            ids = {clip["id"] for clip in clips}
            linked = [clip for clip in clips if clip["previous"] in ids]
            check("the later clip names the earlier one as its previous clip", bool(linked), json.dumps(clips))
            previous = {clip["previous"] for clip in linked}
            first = next((clip for clip in clips if clip["id"] in previous and not clip["previous"]), None)
            check("the first clip ends at the cut", first and CUT_SECONDS - 5 <= first["seconds"] <= CUT_SECONDS + 5,
                  json.dumps(first))
            context.close()
    except Exception as error:
        check("the check ran to its end", False, repr(error)[:300])
    finally:
        if engine:
            engine.stop()
        files.shutdown()
    print("RESULT: " + ("FAIL " + "; ".join(failed) if failed else "PASS"), flush=True)
    return bool(failed)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--engine", required=True)
    parser.add_argument("--app", required=True)
    parser.add_argument("--work", required=True)
    parser.add_argument("--browser", choices=("chrome", "webkit"), default="chrome")
    sys.exit(run(parser.parse_args()))
