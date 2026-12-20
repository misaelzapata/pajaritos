"""Read back recorded visits after camera loss, recorder faults and a retried IndexedDB write."""
import argparse
from contextlib import ExitStack
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "lib"))
from fixture_recorder import FIXTURE_RECORDER
from interrupted_camera import open_camera_page
from memory_guard import stop_if_memory_is_low, wait_for_memory


def synthetic_clip(path):
    # The Linux WebKit fallback delivers these bytes only if MediaRecorder is missing.
    subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=c=0x497a78:s=320x240:r=10",
                    "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", "2", "-threads", "1", "-c:v", "libx264",
                    "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", str(path)], check=True, timeout=20)


def verify_clip(page, path):
    data = page.evaluate("""async () => {
      const clip = await new Promise((resolve, reject) => {
        const request = probe.db.database.transaction('clips').objectStore('clips').get(probe.rec.clip.started);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      if (!clip?.blob?.size || !(clip.durationSeconds >= 1) || clip.audioTracks !== 1)
        throw Error('Missing visit, duration or audio track');
      return Array.from(new Uint8Array(await clip.blob.arrayBuffer()));
    }""")
    path.write_bytes(bytes(data))
    streams = subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type",
                                       "-of", "csv=p=0", str(path)], timeout=10).splitlines()
    assert {b"audio", b"video"} <= set(streams), streams
    decoded = subprocess.check_output(["ffmpeg", "-nostdin", "-v", "error", "-xerror", "-threads", "1",
                                       "-i", str(path), "-map", "0:v:0", "-an", "-threads", "1",
                                       "-f", "framemd5", "-"], timeout=15)
    frames = sum(line.startswith(b"0,") for line in decoded.splitlines())
    assert frames > 1, frames
    print(f"Stored {len(data)} bytes, audio present, {frames} decoded frames", flush=True)


def interrupt(page, reports):
    page.evaluate("""async () => {
      window.probe = {
        cam: await import('./js/camera/camera.js'), activity: await import('./js/state/activity.js'),
        birds: await import('./js/detection/bird-track.js'), recorder: await import('./js/recording/recorder.js'),
        db: await import('./js/storage/database.js'), store: await import('./js/storage/visit-store.js'),
        sound: await import('./js/recording/sound-stream.js')
      };
      document.getElementById('setting-record-sound').checked = true;
    }""")
    page.locator("#watch-toggle").click()
    page.wait_for_function("probe.activity.watching && probe.cam.cameraVideo.currentTime > 0 && probe.sound.hasRecordingMicrophone()")
    print("Recorder:", page.evaluate("MediaRecorder.name"), flush=True)
    page.evaluate("""() => {
      probe.original = probe.cam.cameraTrack();
      probe.audio = probe.sound.streamForRecording(probe.cam.cameraStream).getAudioTracks()[0];
      if (!probe.audio) throw Error('Missing initial audio');
      capture.busy = true;
      Object.defineProperty(probe.original, 'muted', {get: () => true, configurable: true});
      probe.original.dispatchEvent(new Event('mute'));
    }""")
    page.wait_for_function("probe.activity.cameraIssue === 'busy'", timeout=12000)
    page.locator("#camera-interruption").wait_for(state="visible")
    page.evaluate("capture.busy = false")
    page.wait_for_function("""!probe.activity.cameraIssue && probe.cam.cameraTrack() &&
                             probe.cam.cameraTrack() !== probe.original""", timeout=15000)
    page.locator("#camera-interruption").wait_for(state="hidden")
    assert "muted" in reports and "busy" in reports, reports


def visit(page, fault=None):
    stop_if_memory_is_low()
    page.evaluate("""fault => {
      const {activity, recorder, cam} = probe;
      if (activity.recording || activity.cameraIssue || !activity.watching) throw Error('Not ready');
      recorder.releasePrerolls();
      probe.birds.noteLastSeenAt();
      document.getElementById('setting-postroll-seconds').value = 12;
      recorder.startVisit({x: 65, y: 70, w: 45, h: 35, score: 0.95});
      const rec = probe.rec = recorder.visitRecorder;
      if (rec?.state !== 'recording' || rec.videoTrack !== cam.cameraTrack() || rec.videoTrack === probe.original ||
          !rec.audioTrack || rec.audioTrack === probe.audio) throw Error('Recorder did not adopt fresh tracks');
      if (fault === 'empty data') rec.ondataavailable = () => {};
      if (fault === 'stop timeout') rec.onstop = () => {};
      if (fault === 'store aborted') {
        // Block writes to this visit until the warning is observable, even if another save races the first.
        const put = probe.put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function(...args) {
          const result = put.apply(this, args);
          if (this.name === 'clips' && args[0]?.id === rec.clip.started) this.transaction.abort();
          return result;
        };
      }
    }""", fault)
    # Supply a complete visit to the real encoder, with enough time for multiple frames and an audio buffer.
    page.wait_for_timeout(2450)
    page.evaluate("probe.recorder.finishVisit()")
    page.wait_for_function("!probe.activity.recording && probe.activity.storingCount === 0", timeout=20000)


def check_fault(page, fault, out, reports, lines):
    visit(page, fault)
    page.wait_for_function("probe.activity.recordingFailed && probe.activity.watching", timeout=7000)
    if fault != "store aborted":
        page.wait_for_function("""probe.cam.cameraTrack() && probe.cam.cameraTrack() !== probe.rec.videoTrack &&
                                 !probe.activity.cameraIssue""", timeout=15000)
    notice = page.locator("#camera-interruption[role=alert]")
    notice.wait_for(state="visible")
    expected = page.evaluate("async () => (await import('./locales/es.js')).default['status.recordingFailed']")
    assert notice.inner_text() == expected
    page.evaluate("document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))))")
    assert notice.evaluate("e => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight")
    page.screenshot(path=out / (fault.replace(" ", "-") + ".png"))
    matches = [line for line in lines if "recorder: " + fault in line]
    assert len(matches) == 1 and all(part in matches[0] for part in ("state", "video", "audio", "camera")), matches
    assert reports[-1] == "recorder", reports[-5:]
    print(f"Visible and reported: {fault}", flush=True)


def resave(page):
    # A second writer may persist the failed visit before the scheduled retry sees its ID.
    page.evaluate("""async () => {
      IDBObjectStore.prototype.put = probe.put;
      const id = probe.rec.clip.started;
      if (!probe.store.memoryOnlyIds.has(String(id))) throw Error('Missing pending visit');
      const visit = probe.store.visits.find(item => item.id === id);
      await probe.store.storeVisit(visit);
      if (probe.store.memoryOnlyIds.has(String(id))) throw Error('Visit still pending');
    }""")
    page.wait_for_function("!probe.activity.recordingFailed", timeout=7000)
    page.locator("#camera-interruption").wait_for(state="hidden")


def check(context, args, scratch):
    reports, lines, errors = [], [], []

    def home(route):
        target = urlparse(route.request.url)
        if target.path.endswith("/_diag"):
            reports.extend(parse_qs(target.query).get("cameraIssue", []))
            lines.append((route.request.post_data_buffer or b"").decode("utf-8", "replace"))
        route.fulfill(status=204)

    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/_*", home)
    page.route("**/_rtc/**", home)
    open_camera_page(page, args.url, args.browser, sound=True)
    interrupt(page, reports)
    clip = scratch / "readback.mp4"
    visit(page)
    verify_clip(page, clip)
    assert reports[-1] == "ok", reports[-5:]
    for fault in ("empty data", "stop timeout", "store aborted"):
        check_fault(page, fault, args.out, reports, lines)
        if fault == "store aborted":
            with page.expect_request("**/_diag?*cameraIssue=ok*", timeout=7000):
                resave(page)
            verify_clip(page, clip)
        visit(page)
        verify_clip(page, clip)
        page.locator("#camera-interruption").wait_for(state="hidden", timeout=7000)
        assert reports[-1] == "ok", reports[-5:]
    page.screenshot(path=args.out / "recovered.png")
    assert not errors, errors


def run(args):
    options = dict(locale="es-AR", service_workers="block", viewport={"width": 375, "height": 760})
    args.out.mkdir(parents=True, exist_ok=True)
    wait_for_memory()
    with TemporaryDirectory() as folder, sync_playwright() as playwright, ExitStack() as stack:
        scratch = Path(folder)
        if args.browser == "webkit":
            # A persistent profile allows Linux WebKit to read IndexedDB blobs.
            context = stack.enter_context(playwright.webkit.launch_persistent_context(scratch / "profile", **options))
            fixture = scratch / "fixture.mp4"
            synthetic_clip(fixture)
            context.add_init_script("(" + FIXTURE_RECORDER + ")('fixture.mp4')")
            context.route("**/fixture.mp4", lambda route: route.fulfill(path=fixture, content_type="video/mp4"))
        else:
            started = stack.enter_context(playwright.chromium.launch(channel="chrome", args=["--disable-gpu"]))
            context = stack.enter_context(started.new_context(**options))
        check(context, args, scratch)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", required=True, choices=("chromium", "webkit"))
    parser.add_argument("--url", required=True)
    parser.add_argument("--out", required=True, type=Path)
    run(parser.parse_args())
    print("RESULT: PASS")
