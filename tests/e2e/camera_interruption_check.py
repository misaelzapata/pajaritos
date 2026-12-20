"""Interrupt the watching page's video track and hold the camera through multiple retries."""
import argparse
import pathlib
import sys
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))
from interrupted_camera import open_camera_page
from memory_guard import wait_for_memory


def start_live(page, offers, answers):
    # Only signalling is local to the test. The phone answers with its normal WebRTC sender.
    offers.append(page.evaluate("""async () => {
      const peer = capture.peer = new RTCPeerConnection();
      peer.addTransceiver("video", {direction: "recvonly"});
      peer.createDataChannel("live");
      await peer.setLocalDescription(await peer.createOffer());
      if (peer.iceGatheringState !== "complete") await new Promise(resolve => {
        peer.onicegatheringstatechange = () => { if (peer.iceGatheringState === "complete") resolve(); };
        setTimeout(resolve, 2500);
      });
      capture.decoded = async () => {
        const stats = Array.from((await peer.getStats()).values());
        return stats.filter(s => s.type === "inbound-rtp" && s.kind === "video")
          .reduce((total, s) => total + (s.framesDecoded || 0), 0);
      };
      return peer.localDescription.sdp;
    }"""))
    for _ in range(100):
        if answers:
            break
        page.wait_for_timeout(100)
    assert answers, "The phone did not answer the live offer"
    page.evaluate("sdp => capture.peer.setRemoteDescription({type:'answer', sdp})", answers[0])
    page.wait_for_function("async () => (await capture.decoded()) >= 2", timeout=10000)


def check(browser, url):
    reports, errors, offers, answers = [], [], [], []
    live = browser.browser_type.name == "chromium"
    context = browser.new_context(service_workers="block", locale="es-AR", viewport={"width": 375, "height": 760})
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))

    def home(route):
        target = urlparse(route.request.url)
        if target.path.endswith("/_diag"):
            reports.extend(parse_qs(target.query).get("cameraIssue", []))
        if target.path.endswith("/_rtc/pending") and offers:
            route.fulfill(json={"id": "live-test", "sdp": offers.pop()})
            return
        if target.path.endswith("/_rtc/answer"):
            answers.append(route.request.post_data)
        route.fulfill(status=204)

    page.route("**/_*", home)
    page.route("**/_rtc/**", home)
    open_camera_page(page, url, browser.browser_type.name)
    page.locator("#watch-toggle").click()
    try:
        page.wait_for_selector("#watch-toggle.is-on", timeout=20000)
    except Exception:
        print("Watch failed", page.locator("#status").inner_text(), errors, page.evaluate("capture.opens"))
        raise
    video = page.locator("#camera-video")
    page.wait_for_function("document.querySelector('#camera-video').currentTime > 0")
    message = page.locator("#camera-interruption")
    base = page.evaluate("capture.opens")
    video.evaluate("v => v.srcObject.getVideoTracks()[0].dispatchEvent(new Event('mute'))")
    message.wait_for(state="visible")
    video.evaluate("v => v.srcObject.getVideoTracks()[0].dispatchEvent(new Event('unmute'))")
    message.wait_for(state="hidden", timeout=5000)
    assert "muted" in reports and page.evaluate("capture.opens") == base
    if live:
        start_live(page, offers, answers)
    video.evaluate("""v => {
      capture.busy = true;
      capture.previous = v.srcObject;
      const track = v.srcObject.getVideoTracks()[0];
      track.stop();
      // stop() alone does not dispatch the device's ended event.
      track.dispatchEvent(new Event("ended"));
    }""")
    message.wait_for(state="visible", timeout=4000)
    page.wait_for_function("base => capture.opens >= base + 3", arg=base, timeout=12000)
    assert page.locator("#watch-toggle.is-on").count() == 1
    assert "ended" in reports and "busy" in reports, reports
    assert message.inner_text() == page.evaluate("async () => (await import('./locales/es.js')).default['status.cameraBusy']")
    assert message.evaluate("e => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight")
    if live:
        before = page.evaluate("capture.decoded()")
    page.evaluate("capture.busy = false")
    message.wait_for(state="hidden", timeout=12000)
    page.wait_for_function("""() => {
      const v = document.querySelector('#camera-video');
      return v.srcObject !== capture.previous && v.srcObject.active && !v.paused &&
        v.currentTime > 0 && !!document.querySelector('#watch-toggle.is-on');
    }""")
    page.wait_for_timeout(300)
    assert reports[-1] == "ok", reports
    if live:
        page.wait_for_function("async before => (await capture.decoded()) >= before + 3", arg=before, timeout=10000)
        print("WebRTC decoded frames before and after automatic replacement", before, page.evaluate("capture.decoded()"))
    page.evaluate("window.dispatchEvent(new PageTransitionEvent('pagehide', {persisted: true}))")
    message.wait_for(state="visible")
    page.wait_for_timeout(300)
    assert reports[-1] == "hidden", reports
    page.evaluate("window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true}))")
    message.wait_for(state="hidden", timeout=6000)
    # While waiting for another app, Stop must cancel the automatic retries.
    video.evaluate("""v => {
      capture.busy = true;
      v.srcObject.getVideoTracks()[0].stop();
    }""")
    message.wait_for(state="visible", timeout=5000)
    page.locator("#watch-toggle").click()
    message.wait_for(state="hidden")
    stopped = page.evaluate("capture.opens")
    page.evaluate("capture.busy = false")
    page.wait_for_timeout(2600)
    assert page.evaluate("capture.opens") == stopped
    assert not errors, errors
    print("Reported camera states", list(dict.fromkeys(reports)))
    context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", required=True, choices=("chromium", "webkit"))
    parser.add_argument("--url", required=True)
    parser.add_argument("--executable")
    args = parser.parse_args()
    wait_for_memory()
    with sync_playwright() as playwright:
        options = {"channel": "chrome", "args": ["--disable-gpu"]} if args.browser == "chromium" else {}
        if args.executable:
            options = {"executable_path": args.executable, "args": ["--disable-gpu"]}
        with getattr(playwright, args.browser).launch(headless=True, **options) as started:
            check(started, args.url)
    print("RESULT: PASS")
