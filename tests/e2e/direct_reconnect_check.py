"""Direct-channel recovery after an engine crash and a hidden page's 60-second network loss.

Uses a throwaway desktop engine, real browser ICE/DTLS/SCTP and a switchable UDP relay.
The page imports the shipped transport, pairs once, and polls without navigation.
No camera, private fixture, host firewall change or live engine is needed.
"""
import argparse
import json
import pathlib
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))
from direct_relay import DirectRelay
from direct_site import free_port, serve_app
from guarded_browser import browser


class TestEngine:
    """An isolated engine with persistent test-only pairing data and fixed direct UDP port."""
    def __init__(self, binary, app, data, site, udp_port):
        self.data = data
        self.local_port = free_port()
        self.process = subprocess.Popen(
            [binary, "--desktop", "--out", str(data), "--dir", str(app), "--port", str(free_port()),
             "--viewer-port", "0", "--loopback-port", str(self.local_port), "--host-name=",
             "--direct-port", str(udp_port), "--direct-app", site],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        line = self.process.stdout.readline()
        if not line.startswith("ready"):
            raise RuntimeError("test engine did not become ready")
        threading.Thread(target=lambda: [None for _ in self.process.stdout], daemon=True).start()
        deadline = time.monotonic() + 20
        while "direct mode: phones that open" not in self.log():
            if self.process.poll() is not None or time.monotonic() > deadline:
                self.stop()
                raise RuntimeError("test engine did not open its direct listener")
            time.sleep(0.05)

    def log(self):
        path = self.data / "multivista.log"
        return path.read_text(errors="replace") if path.exists() else ""

    def local(self, method, path, body=None):
        with urllib.request.urlopen(urllib.request.Request(
                f"http://127.0.0.1:{self.local_port}{path}", method=method,
                data=body.encode() if body is not None else None), timeout=10) as answer:
            return json.load(answer)

    def stop(self, crash=False):
        if self.process.poll() is None:
            if crash:
                self.process.kill()
            else:
                self.process.stdin.close()
            try:
                self.process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait(timeout=5)


HARNESS = """async ({port}) => {
  const NativePeer = window.RTCPeerConnection;
  window.testPeers = [];
  window.RTCPeerConnection = class extends NativePeer {
    constructor(options) { super(options); window.testPeers.push(this); }
  };
  const env = await import('/js/core/env.js');
  env.initPrivateHost(); env.initMultivistaMode();
  const {createDirectTransport} = await import('/js/multivista/transport/direct.js');
  window.states = [];
  window.transport = createDirectTransport({...env.DIRECT_HOME, udpPort: port}, {
    onState: state => window.states.push(state)
  });
  window.token = '';
  window.hidden = false;
  Object.defineProperty(document, 'visibilityState', {get: () => window.hidden ? 'hidden' : 'visible'});
  window.testFetch = async (path, init = {}) => {
    const headers = new Headers(init.headers);
    if (window.token) headers.set('Authorization', 'Bearer ' + window.token);
    return window.transport.fetch(path, {...init, headers});
  };
  window.successes = 0; window.failures = 0;
  window.liveBusy = false; window.liveRejected = 0; window.liveOffer = '';
  window.pollLive = async () => {
    if (liveBusy) return;
    liveBusy = true;
    try {
      const response = await testFetch('_rtc/pending?deviceName=Reconnect%20test&waitSeconds=15');
      if (response.status === 200) window.liveOffer = (await response.json()).id;
    } catch { window.liveRejected++; }
    finally { window.liveBusy = false; }
  };
  window.poll = async () => {
    try {
      const response = await window.testFetch('_pairing/check');
      if (response.status === 200 && (await response.json()).state === 'paired') window.successes++;
      else window.failures++;
    } catch { window.failures++; }
  };
  window.snapshot = () => ({successes, failures, states, peers: testPeers.map(peer => ({
    connection: peer.connectionState, ice: peer.iceConnectionState,
    channel: peer.sctp?.state
  }))});
}"""


def wait_for(page, expression, timeout):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if page.evaluate(expression):
            return True
        page.wait_for_timeout(100)
    return False


def run(arguments):
    app, work = pathlib.Path(arguments.app).resolve(), pathlib.Path(arguments.work).resolve()
    work.mkdir(parents=True, exist_ok=True)
    files, site = serve_app(app)
    udp_port = free_port(socket.SOCK_DGRAM)
    relay = DirectRelay(("127.0.0.1", udp_port))
    engine = None
    failures = []

    def check(subject, condition, detail=""):
        print(f"{'PASS' if condition else 'FAIL'} {subject}" + (f": {detail}" if detail else ""), flush=True)
        if not condition:
            failures.append(subject)

    try:
        engine = TestEngine(arguments.engine, app, work / "data", site, udp_port)
        invitation = engine.local("POST", "/_app/invitation")
        fragment = urllib.parse.urlsplit(invitation["url"]).fragment
        with sync_playwright() as playwright, browser(playwright, arguments.browser) as started:
            context = started.new_context()
            page = context.new_page()
            page.route("**/__reconnect_check*", lambda route: route.fulfill(
                content_type="text/html", body="<!doctype html><title>Direct reconnect check</title>"))
            page.goto(site + "__reconnect_check#" + fragment)
            page.evaluate(HARNESS, {"port": relay.port})
            requested = page.evaluate("""async invitation => {
              const response = await testFetch('_pairing/request', {method:'POST',
                headers:{'Content-Type':'application/json'}, body:JSON.stringify({invitation,name:'Reconnect test'})});
              return response.json();
            }""", urllib.parse.parse_qs(fragment)["i"][0])
            engine.local("POST", "/_app/join-requests/approve?id=" + urllib.parse.quote(requested["request"]))
            page.evaluate("""async request => {
              const response = await testFetch('_pairing/request?id=' + encodeURIComponent(request));
              const answer = await response.json(); window.token = answer.token;
              localStorage.setItem('pajaritos-pairing-token', token);
              window.originalToken = token;
              await poll(); window.pollTimer = setInterval(poll, 500);
              pollLive(); window.liveTimer = setInterval(pollLive, 500);
            }""", requested["request"])
            check("initial direct pairing", page.evaluate("successes > 0"))
            page.wait_for_timeout(200)
            page.evaluate("window.beforeRestart = successes")
            engine.stop(crash=True)
            page.wait_for_timeout(1000)
            engine = TestEngine(arguments.engine, app, work / "data", site, udp_port)
            began = time.monotonic()
            recovered = wait_for(page, "successes > beforeRestart", arguments.recovery_seconds)
            elapsed = time.monotonic() - began
            check("engine restart reconnects without reload", recovered, f"{elapsed:.2f}s {json.dumps(page.evaluate('snapshot()'))}")
            if recovered:
                check("held live-offer request released", page.evaluate("liveRejected > 0"))
                engine.local("POST", "/_rtc/offer?deviceName=Reconnect%20test&id=after-restart", "synthetic offer")
                check("live signalling resumes after restart", wait_for(page, "liveOffer === 'after-restart'", 2))
            if not recovered:
                starts = engine.log().count("started a connection")
                timeouts = engine.log().count("no channel opened in time")
                print(f"EVIDENCE unchanged page: peer_count={page.evaluate('testPeers.length')} "
                      f"engine_connection_starts={starts} engine_channel_timeouts={timeouts}", flush=True)
                page.evaluate("transport.close(); clearInterval(pollTimer); clearInterval(liveTimer)")
                page.reload()
                page.evaluate(HARNESS, {"port": relay.port})
                page.evaluate("window.token = localStorage.getItem('pajaritos-pairing-token'); window.originalToken=token; poll()")
                check("fresh page connects immediately with existing pairing", wait_for(page, "successes > 0", 8))
                page.evaluate("window.pollTimer=setInterval(poll,500); pollLive(); window.liveTimer=setInterval(pollLive,500)")

            page.evaluate("window.hidden=true; document.dispatchEvent(new Event('visibilitychange'))")
            relay.blocked = True
            page.wait_for_timeout(60000)
            page.evaluate("window.beforeWake=successes")
            relay.blocked = False
            page.evaluate("""window.hidden=false; document.dispatchEvent(new Event('visibilitychange'));
              window.dispatchEvent(new Event('pageshow')); window.dispatchEvent(new Event('online'));""")
            began = time.monotonic()
            recovered = wait_for(page, "successes > beforeWake", arguments.recovery_seconds)
            check("sleep/wake reconnects without reload", recovered,
                  f"{time.monotonic()-began:.2f}s {json.dumps(page.evaluate('snapshot()'))}")
            check("pairing token retained", page.evaluate("token === originalToken && token === localStorage.getItem('pajaritos-pairing-token')"))
            check("one paired phone entry", len(json.loads((work / "data" / "paired-phones.json").read_text())["phones"]) == 1)
            if recovered:
                engine.local("POST", "/_rtc/offer?deviceName=Reconnect%20test&id=after-wake", "synthetic offer")
                check("live signalling resumes after wake", wait_for(page, "liveOffer === 'after-wake'", 2))
            previous = json.loads((work / "data" / "paired-phones.json").read_text())["phones"][0]
            invitation = engine.local("POST", "/_app/invitation")
            code = urllib.parse.parse_qs(urllib.parse.urlsplit(invitation["url"]).fragment)["i"][0]
            if recovered:
                request = page.evaluate("""async invitation => (await testFetch('_pairing/request', {method:'POST',
                  headers:{'Content-Type':'application/json'},
                  body:JSON.stringify({invitation,name:'Reconnect test'})})).json()""", code)
                engine.local("POST", "/_app/join-requests/approve?id=" + urllib.parse.quote(request["request"]))
                page.evaluate("""async request => {
                  const answer=await (await testFetch('_pairing/request?id='+encodeURIComponent(request))).json();
                  window.oldToken=token; window.token=answer.token;
                  localStorage.setItem('pajaritos-pairing-token',token);
                }""", request["request"])
                phones = json.loads((work / "data" / "paired-phones.json").read_text())["phones"]
                check("QR rescan replaces its paired entry", len(phones) == 1 and phones[0]["id"] == previous["id"])
                check("QR rescan rotates the token", page.evaluate("token !== oldToken"))
                check("replacement token remains authorized", page.evaluate("async () => (await testFetch('_pairing/check')).status === 200"))
            page.evaluate("clearInterval(pollTimer); clearInterval(liveTimer); transport.close()")
            context.close()
    finally:
        if engine:
            engine.stop()
        relay.close()
        files.shutdown()
    print("RESULT: " + ("FAIL " + "; ".join(failures) if failures else "PASS"), flush=True)
    return bool(failures)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--engine", required=True)
    parser.add_argument("--app", required=True)
    parser.add_argument("--work", required=True)
    parser.add_argument("--browser", choices=("chrome", "webkit"), default="chrome")
    parser.add_argument("--recovery-seconds", type=float, default=8)
    sys.exit(run(parser.parse_args()))
