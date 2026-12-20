"""Retained visit uploads recover from partial-body loss and a lost acknowledgement without duplicate records.

Uses shipped upload/storage modules, IndexedDB, valid synthetic MP4 media and a throwaway direct engine.
The first body megabyte arrives before each partial-transfer fault; no diagnostic report triggers retry.
"""
import argparse
import base64
import hashlib
import json
import pathlib
import struct
import subprocess
import sys
import time
import urllib.parse

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))
from direct_site import serve_app
from guarded_browser import browser
from network_faults import UDPRelay
from resilience_engine import DesktopEngine


HARNESS = """async ({port, media}) => {
  const frames = await import('/js/multivista/transport/frames.js');
  window.bodyStarted = false; window.bodyBytes = 0; window.holdBody = false; window.dropVideoAnswer = false;
  window.ackBlocked = false; window.videoPosts = 0; window.hidden = false; window.networkOnline = true;
  Object.defineProperty(document, 'visibilityState', {get: () => hidden ? 'hidden' : 'visible'});
  Object.defineProperty(navigator, 'onLine', {get: () => networkOnline});
  const NativePeer = window.RTCPeerConnection;
  const buffered = Object.getOwnPropertyDescriptor(RTCDataChannel.prototype, 'bufferedAmount').get;
  window.RTCPeerConnection = class extends NativePeer {
    createDataChannel(...args) {
      const channel = super.createDataChannel(...args), videos = new Set();
      const send = channel.send.bind(channel), listen = channel.addEventListener.bind(channel);
      Object.defineProperty(channel, 'bufferedAmount', {get: () =>
        holdBody && bodyStarted ? 2 * 1024 * 1024 : buffered.call(channel)});
      channel.send = data => {
        const frame = frames.decodeFrame(data);
        if (frame?.kind === frames.KIND.request && frames.payloadJSON(frame).target.startsWith('/_video?')) {
          videos.add(frame.stream); window.videoPosts++;
        }
        send(data);
        if (frame?.kind === frames.KIND.body && videos.has(frame.stream)) {
          window.bodyBytes += frame.payload.byteLength;
          window.bodyStarted = bodyBytes >= 1024 * 1024;
        }
      };
      channel.addEventListener = (type, callback, options) => listen(type, type === 'message' ? event => {
        const frame = frames.decodeFrame(event.data);
        if (dropVideoAnswer && frame && videos.has(frame.stream)) { window.ackBlocked = true; return; }
        callback.call(channel, event);
      } : callback, options);
      return channel;
    }
  };
  const env = await import('/js/core/env.js');
  env.initPrivateHost(); env.initMultivistaMode();
  const {createDirectTransport} = await import('/js/multivista/transport/direct.js');
  const {useTransport} = await import('/js/multivista/transport/transport.js');
  window.home = {...env.DIRECT_HOME, udpPort: port};
  window.transport = createDirectTransport(home);
  useTransport(transport);
  const protocol = await import('/js/protocol/multivista.js');
  (await import('/js/core/device.js')).initDevicePlatform();
  protocol.initDeviceName(); window.cameraName = protocol.deviceName;
  window.callHome = (path, init) => transport.fetch(path, init);
  const data = await import('/js/storage/database.js');
  const store = await import('/js/storage/visit-store.js');
  store.initVisitsLoadPromise(); await data.openDatabase(); store.resolveVisitsLoad();
  const uploads = await import('/js/multivista/uploads.js');
  window.finishPairing = token => {
    protocol.storePairingToken(token);
    localStorage.setItem('pajaritos-direct-home', JSON.stringify(home));
    history.replaceState(null, '', location.pathname); env.initMultivistaMode();
  };
  const bytes = Uint8Array.from(atob(media), character => character.charCodeAt(0));
  window.startUpload = async (id, partial = true) => {
    clearTimeout(uploads.resendTimer); uploads.replaceUploadFailed();
    window.bodyStarted = false; window.bodyBytes = 0; window.holdBody = partial; window.ackBlocked = false;
    const visit = {id, recordedAt: Date.now(), durationSeconds: 1, blob: new Blob([bytes], {type:'video/mp4'})};
    store.addVisit(visit); await store.storeVisit(visit);
    window.lastUpload = uploads.uploadVisit(visit);
    lastUpload.catch(error => { window.uploadError = String(error); });
  };
  window.acknowledged = async id => (await data.kvGet(data.UPLOADED_IDS_KEY))?.ids.includes(id) || false;
  window.retained = async id => {
    const visit = await new Promise((resolve, reject) => {
      const request = data.database.transaction('clips').objectStore('clips').get(id);
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await visit.blob.arrayBuffer()));
    return {id:visit.id, bytes:visit.blob.size, hash:[...digest].map(byte => byte.toString(16).padStart(2,'0')).join('')};
  };
  window.reconcileUploads = () => uploads.uploadMissingVisits();
}"""


def wait_for(page, probe, seconds=15):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if probe():
            return True
        page.wait_for_timeout(50)
    return False


def media_fixture(work):
    """A playable one-second video with a standard MP4 free box large enough to hold a partial transfer."""
    path = work / "synthetic.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=blue:s=160x90:r=5:d=1",
                    "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", str(path)], check=True)
    padding = 2 * 1024 * 1024
    with path.open("ab") as output:
        output.write(struct.pack(">I4s", padding, b"free") + bytes(padding - 8))
    subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_name,duration", str(path)], check=True)
    return path.read_bytes()


def records(data, visit_id):
    found = []
    for path in (data / "videos").glob("*.json"):
        try:
            record = json.loads(path.read_text())
            if str(record.get("id")) == visit_id:
                found.append((path, record))
        except (OSError, ValueError):
            pass
    return found


def partial_arrived(data, whole_size):
    for path in (data / "videos").glob("*.part"):
        try:
            if 0 < path.stat().st_size < whole_size:
                return True
        except OSError:
            pass
    return False


def run(arguments):
    app, work = pathlib.Path(arguments.app).resolve(), pathlib.Path(arguments.work).resolve()
    work.mkdir(parents=True, exist_ok=True)
    media = media_fixture(work)
    expected_hash = hashlib.sha256(media).hexdigest()
    files, site = serve_app(app)
    engine, relay = None, None
    failures = []

    def check(subject, condition, detail=""):
        print(("PASS " if condition else "FAIL ") + subject + (": " + detail if detail else ""), flush=True)
        if not condition:
            failures.append(subject)
        return condition

    try:
        engine = DesktopEngine(arguments.engine, app, work / "data", site)
        relay = UDPRelay(("127.0.0.1", engine.udp_port))
        invitation = engine.local("POST", "/_app/invitation")
        fragment = urllib.parse.urlsplit(invitation["url"]).fragment
        with sync_playwright() as playwright, browser(playwright, arguments.browser) as started:
            context = started.new_context()
            page = context.new_page()
            page.route("**/js/main.js*", lambda route: route.fulfill(content_type="text/javascript", body=""))
            page.goto(site + "#" + fragment)
            page.evaluate(HARNESS, {"port": relay.port, "media": base64.b64encode(media).decode()})
            request = page.evaluate("""async invitation => (await callHome('_pairing/request', {method:'POST',
              headers:{'Content-Type':'application/json'},
              body:JSON.stringify({invitation,name:cameraName})})).json()""", urllib.parse.parse_qs(fragment)["i"][0])
            engine.local("POST", "/_app/join-requests/approve?id=" + urllib.parse.quote(request["request"]))
            page.evaluate("""async id => {
              const answer = await (await callHome('_pairing/request?id=' + encodeURIComponent(id))).json();
              finishPairing(answer.token);
            }""", request["request"])

            for fault in ["silent", "restart", "sleep", "new-ip"]:
                visit_id = "upload-" + fault
                before_posts = page.evaluate("videoPosts")
                page.evaluate("id => startUpload(id)", visit_id)
                partial = wait_for(page, lambda: partial_arrived(engine.data, len(media)), 8)
                check(fault + " interrupted an actual partial body", partial)
                if fault == "restart":
                    engine.stop(crash=True)
                    page.evaluate("window.holdBody=false")
                    page.wait_for_timeout(500)
                    engine.start()
                elif fault == "sleep":
                    relay.blocked = True
                    page.evaluate("""window.hidden=true; window.networkOnline=false; window.holdBody=false;
                      document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('offline'));""")
                    page.wait_for_timeout(60_000)
                    relay.blocked = False
                    page.evaluate("""window.hidden=false; window.networkOnline=true;
                      document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('pageshow'));
                      window.dispatchEvent(new Event('online'));""")
                elif fault == "new-ip":
                    page.evaluate("window.networkOnline=false; window.dispatchEvent(new Event('offline'))")
                    relay.switch(source_ip="127.0.0.2")
                    page.evaluate("window.holdBody=false; window.networkOnline=true; window.dispatchEvent(new Event('online'))")
                else:
                    relay.blocked = True
                    page.evaluate("window.holdBody=false")
                    page.wait_for_timeout(6500)
                    relay.blocked = False
                began = time.monotonic()
                accepted = wait_for(page, lambda: page.evaluate("id => acknowledged(id)", visit_id), arguments.recovery_seconds)
                check(fault + " upload acknowledged automatically", accepted, f"{time.monotonic()-began:.2f}s")
                retained = page.evaluate("id => retained(id)", visit_id)
                check(fault + " original visit retained", retained == {"id": visit_id, "bytes": len(media), "hash": expected_hash})
                if not accepted:
                    # Continue the baseline matrix after proving that only an explicit inventory pass recovers it.
                    page.evaluate("() => reconcileUploads()")
                    wait_for(page, lambda: page.evaluate("id => acknowledged(id)", visit_id), 15)
                kept = records(engine.data, visit_id)
                check(fault + " exactly one server visit", len(kept) == 1, f"records={len(kept)} posts={page.evaluate('videoPosts')-before_posts}")
                if kept:
                    converted = wait_for(page, lambda: any(record.get("estado") == "listo"
                                                          for _, record in records(engine.data, visit_id)), 12)
                    readable = False
                    if converted:
                        video = engine.data / "videos" / records(engine.data, visit_id)[0][1]["f"]
                        readable = subprocess.run(["ffprobe", "-v", "error", str(video)],
                                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0
                    check(fault + " server video remains readable", readable)

            visit_id = "upload-lost-ack"
            before_posts = page.evaluate("videoPosts")
            page.evaluate("window.dropVideoAnswer=true")
            page.evaluate("id => startUpload(id, false)", visit_id)
            check("lost acknowledgement follows a committed record", wait_for(page, lambda:
                  page.evaluate("ackBlocked") and len(records(engine.data, visit_id)) == 1, 10))
            engine.restart()
            page.evaluate("window.dropVideoAnswer=false")
            accepted = wait_for(page, lambda: page.evaluate("id => acknowledged(id)", visit_id), arguments.recovery_seconds)
            check("lost acknowledgement reconciled automatically", accepted)
            check("lost acknowledgement caused no video replay", page.evaluate("videoPosts") - before_posts == 1)
            check("lost acknowledgement kept one server visit", len(records(engine.data, visit_id)) == 1)
            retained = page.evaluate("id => retained(id)", visit_id)
            check("lost acknowledgement retained the local video", retained["hash"] == expected_hash)
            check("pairing retained without another QR", len(json.loads((engine.data / "paired-phones.json").read_text())["phones"]) == 1)
            page.evaluate("transport.close()")
            context.close()
    finally:
        if engine:
            engine.stop()
        if relay:
            relay.close()
        files.shutdown()
    print("RESULT: " + ("FAIL " + "; ".join(failures) if failures else "PASS"), flush=True)
    return bool(failures)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--engine", required=True)
    parser.add_argument("--app", required=True)
    parser.add_argument("--work", required=True)
    parser.add_argument("--browser", choices=("chrome", "webkit"), default="chrome")
    parser.add_argument("--recovery-seconds", type=float, default=18)
    sys.exit(run(parser.parse_args()))
