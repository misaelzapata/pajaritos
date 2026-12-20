"""Keep an archived phone page watching across a direct engine restart.

Pass --legacy-app an unmodified v129 public app and --app the engine's app.
Both engines run in a private temporary folder on the same test port. Only
generated camera frames and a fresh test pairing are used. By default this
exercises the desktop shutdown path. With --crash a v129 browser may keep the
data channel open even when ICE has failed.
"""
import argparse
import pathlib
import socket
import tempfile
import time
import urllib.parse

from playwright.sync_api import sync_playwright

from direct_reconnect_check import TestEngine, free_port, serve_app
from canvas_camera import CANVAS_CAMERA
from ci_finder import install_finder
from guarded_browser import browser


def until(page, condition, seconds):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        result = condition()
        if result:
            return result
        page.wait_for_timeout(250)
    return None


def fingerprint(url):
    return urllib.parse.parse_qs(urllib.parse.urlsplit(url).fragment)["f"][0]


def run(args, data):
    files, site = serve_app(args.legacy_app)
    port = free_port(socket.SOCK_DGRAM)
    engine = None
    try:
        engine = TestEngine(args.previous_engine or args.engine, args.app, data, site, port)
        link = engine.local("POST", "/_app/invitation")["url"]
        with sync_playwright() as playwright, browser(playwright, args.browser) as started:
            context = started.new_context(locale="es-AR", viewport={"width": 390, "height": 844})
            install_finder(context)
            context.add_init_script("window.__webkit = " + str(args.browser == "webkit").lower() + ";" + """
                window.__camW = 640; window.__camH = 360; window.__camSeq = [1];
                window.__camDir = '/synthetic/';
                const Peer = window.RTCPeerConnection;
                window.peers = [];
                window.RTCPeerConnection = class extends Peer {
                    constructor(options) { super(options); window.peers.push(this); }
                };
            """ + CANVAS_CAMERA)
            context.route("**/synthetic/f0001.jpg", lambda route: route.fulfill(
                content_type="image/svg+xml", body='<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360">'
                '<rect width="640" height="360" fill="#768456"/></svg>'))
            page = context.new_page()
            page.goto(link)
            pending = until(page, lambda: engine.local("GET", "/_app/join-requests")["requests"], 20)
            assert pending, "no request to join from the archived app"
            engine.local("POST", "/_app/join-requests/approve?id=" + urllib.parse.quote(pending[0]["id"]))
            name = page.wait_for_function("window.__videos && window.__videos.deviceName").json_value()
            assert page.evaluate("document.documentElement.dataset.version") == "v129"
            page.evaluate("""() => {
                window.originalPairing = localStorage.getItem("pajaritos-pairing-token");
                document.getElementById("watch-toggle").click();
            }""")

            def picture():
                rows = engine.local("GET", "/_status?det=0")["camaras"]
                return next((r["f"] for r in rows if r["cam"] == name and r.get("f") and r["version"] == "v129"), None)

            def state():
                return page.evaluate("""() => window.peers.map(p => [
                    p.connectionState, p.iceConnectionState, p.sctp?.state
                ])""")

            first = until(page, picture, 35)
            assert first, "the archived app never sent its first picture"
            print("PASS v129 watching before restart", state(), flush=True)
            starts = engine.log().count("started a connection")
            timeouts = engine.log().count("no channel opened in time")
            engine.stop(crash=args.crash)
            if not args.crash:
                assert engine.process.returncode == 0, "desktop engine did not stop cleanly"
            page.wait_for_timeout(1000)
            engine = TestEngine(args.engine, args.app, data, site, port)
            assert fingerprint(engine.local("POST", "/_app/invitation")["url"]) == fingerprint(link)
            print("PASS same certificate after restart", flush=True)
            start = time.monotonic()
            last = None
            while time.monotonic() - start < args.seconds:
                log = engine.log()
                snapshot = (state(), log.count("started a connection") - starts,
                            log.count("no channel opened in time") - timeouts)
                if snapshot != last:
                    print(round(time.monotonic() - start, 1), "peers, starts, timeouts", snapshot, flush=True)
                    last = snapshot
                latest = picture()
                if latest and latest != first:
                    break
                page.wait_for_timeout(500)
            else:
                raise AssertionError("no new v129 picture from the open page after restart")
            assert len(state()) >= 2, "the page did not create a replacement peer"
            assert engine.log().count("no channel opened in time") == timeouts, "a stale peer took a session"
            assert page.evaluate("""() => window.originalPairing &&
                originalPairing === localStorage.getItem("pajaritos-pairing-token") &&
                document.querySelector("#watch-toggle.is-on") !== null""")
            assert len(engine.local("GET", "/_app/phones")["phones"]) == 1
            print("PASS a new v129 picture without reload or re-pairing in",
                  round(time.monotonic() - start, 1), "s", flush=True)
            context.close()
    finally:
        if engine:
            engine.stop()
        files.shutdown()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--engine", required=True)
    parser.add_argument("--previous-engine")
    parser.add_argument("--app", required=True, type=pathlib.Path)
    parser.add_argument("--legacy-app", required=True, type=pathlib.Path)
    parser.add_argument("--crash", action="store_true")
    parser.add_argument("--seconds", default=30, type=int)
    parser.add_argument("--browser", choices=("chrome", "webkit"), default="chrome")
    with tempfile.TemporaryDirectory(prefix="legacy-reconnect-") as folder:
        run(parser.parse_args(), pathlib.Path(folder) / "data")
