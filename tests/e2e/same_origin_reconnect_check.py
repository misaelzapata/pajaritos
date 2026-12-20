"""Same-origin HTTPS recovery with an isolated engine and a switchable TCP relay.

Pairs once, restarts the engine, hides the unchanged page during sixty seconds of lost traffic,
then changes the relay's upstream source address. A held live-offer request must not block later offers.
No camera, production name service, private fixture or live engine is used.
"""
import argparse
import json
import pathlib
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))
from direct_site import free_port
from guarded_browser import browser
from network_faults import TCPRelay
from throwaway_multivista import make_certificate


class Engine:
    """A throwaway HTTPS engine whose phone port and pairing folder survive its process restart."""
    def __init__(self, binary, app, work, port, certificate, key):
        self.data = work / "data"
        self.local_port = free_port()
        self.process = subprocess.Popen(
            [binary, "--desktop", "--out", str(self.data), "--dir", str(app), "--port", str(port),
             "--viewer-port", "0", "--loopback-port", str(self.local_port), "--host-name=",
             "--direct-port", "0", "--cert", str(certificate), "--key", str(key)],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        line = self.process.stdout.readline()
        if not line.startswith("ready"):
            self.stop()
            raise RuntimeError("isolated HTTPS engine did not become ready: " + line[:300])
        threading.Thread(target=lambda: [None for _ in self.process.stdout], daemon=True).start()

    def local(self, method, path, body=None):
        with urllib.request.urlopen(urllib.request.Request(
                f"http://127.0.0.1:{self.local_port}{path}", method=method,
                data=body.encode() if body is not None else None), timeout=10) as answer:
            return json.load(answer)

    def stop(self, crash=False):
        if self.process.poll() is not None:
            return
        if crash:
            self.process.kill()
        else:
            self.process.stdin.close()
        try:
            self.process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait(timeout=5)


HARNESS = """async () => {
  const env = await import('/js/core/env.js');
  env.initPrivateHost(); env.initMultivistaMode();
  const {SAME_ORIGIN_TRANSPORT} = await import('/js/multivista/transport/same-origin.js');
  window.transport = SAME_ORIGIN_TRANSPORT;
  window.token = ''; window.hidden = false;
  Object.defineProperty(document, 'visibilityState', {get: () => hidden ? 'hidden' : 'visible'});
  window.request = (path, init = {}) => {
    const headers = new Headers(init.headers);
    if (token) headers.set('Authorization', 'Bearer ' + token);
    return transport.fetch(path, {...init, headers, cache:'no-store'});
  };
  window.successes = 0; window.liveBusy = false; window.liveRejected = 0; window.liveOffer = '';
  window.pollLive = async () => {
    if (liveBusy || hidden) return;
    liveBusy = true;
    try {
      const response = await request('_rtc/pending?deviceName=HTTPS%20recovery&waitSeconds=15');
      if (response.status === 200) window.liveOffer = (await response.json()).id;
    } catch { window.liveRejected++; }
    finally { window.liveBusy = false; }
  };
  window.poll = async () => {
    if (hidden) return;
    try {
      const response = await request('_pairing/check');
      if (response.status === 200 && (await response.json()).state === 'paired') window.successes++;
    } catch {}
  };
  window.snapshot = () => ({successes, liveBusy, liveRejected, liveOffer});
}"""


def wait_for(page, expression, seconds):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if page.evaluate(expression):
            return True
        page.wait_for_timeout(100)
    return False


def run(arguments):
    app = pathlib.Path(arguments.app).resolve()
    work = pathlib.Path(arguments.work).resolve()
    work.mkdir(parents=True, exist_ok=True)
    certificate, key = make_certificate(work)
    engine_port = free_port()
    relay = TCPRelay(("127.0.0.1", engine_port))
    engine = None
    failures = []

    def check(subject, condition, detail=""):
        print(f"{'PASS' if condition else 'FAIL'} {subject}" + (f": {detail}" if detail else ""), flush=True)
        if not condition:
            failures.append(subject)

    try:
        engine = Engine(arguments.engine, app, work, engine_port, certificate, key)
        invitation = engine.local("POST", "/_app/invitation")
        code = invitation["invitation"]
        with sync_playwright() as playwright, browser(playwright, arguments.browser) as started:
            context = started.new_context(ignore_https_errors=True)
            page = context.new_page()
            page.route("**/__https_recovery*", lambda route: route.fulfill(
                content_type="text/html", body="<!doctype html><title>HTTPS recovery check</title>"))
            page.goto(f"https://127.0.0.1:{relay.port}/__https_recovery?diag")
            page.evaluate(HARNESS)
            asked = page.evaluate("""async invitation => (await request('_pairing/request', {method:'POST',
              headers:{'Content-Type':'application/json'},
              body:JSON.stringify({invitation,name:'HTTPS recovery'})})).json()""", code)
            engine.local("POST", "/_app/join-requests/approve?id=" + urllib.parse.quote(asked["request"]))
            page.evaluate("""async id => {
              token = (await (await request('_pairing/request?id='+encodeURIComponent(id))).json()).token;
              localStorage.setItem('pajaritos-pairing-token',token); window.originalToken=token;
              await poll(); window.pollTimer=setInterval(poll,500);
              pollLive(); window.liveTimer=setInterval(pollLive,500);
            }""", asked["request"])
            check("same-origin initial pairing", page.evaluate("successes > 0"))
            page.evaluate("window.beforeRestart=successes")
            engine.stop(crash=True)
            page.wait_for_timeout(500)
            engine = Engine(arguments.engine, app, work, engine_port, certificate, key)
            began = time.monotonic()
            check("same-origin engine restart recovers without reload",
                  wait_for(page, "successes > beforeRestart", 5),
                  f"{time.monotonic()-began:.2f}s {json.dumps(page.evaluate('snapshot()'))}")
            check("a live poll is pending before sleep", wait_for(page, "liveBusy", 2))
            relay.blocked = True
            page.evaluate("window.hidden=true; document.dispatchEvent(new Event('visibilitychange'))")
            page.wait_for_timeout(60_000)
            relay.blocked = False
            page.evaluate("""window.hidden=false; document.dispatchEvent(new Event('visibilitychange'));
              window.dispatchEvent(new Event('pageshow')); window.dispatchEvent(new Event('online'));""")
            engine.local("POST", "/_rtc/offer?deviceName=HTTPS%20recovery&id=after-wake", "synthetic offer")
            began = time.monotonic()
            check("same-origin sleep/wake releases a hung live poll",
                  wait_for(page, "liveOffer === 'after-wake'", 5),
                  f"{time.monotonic()-began:.2f}s {json.dumps(page.evaluate('snapshot()'))}")
            relay.switch(source_ip="127.0.0.2")
            page.evaluate("window.dispatchEvent(new Event('online'))")
            engine.local("POST", "/_rtc/offer?deviceName=HTTPS%20recovery&id=after-ip-change", "synthetic offer")
            began = time.monotonic()
            check("same-origin Wi-Fi source-address change recovers",
                  wait_for(page, "liveOffer === 'after-ip-change'", 5),
                  f"{time.monotonic()-began:.2f}s {json.dumps(page.evaluate('snapshot()'))}")
            check("same-origin pairing is retained", page.evaluate(
                "token === originalToken && token === localStorage.getItem('pajaritos-pairing-token')"))
            phones = json.loads((work / "data" / "paired-phones.json").read_text())["phones"]
            check("same-origin keeps one paired entry", len(phones) == 1)
            page.evaluate("clearInterval(pollTimer); clearInterval(liveTimer); transport.close?.()")
            context.close()
    finally:
        if engine:
            engine.stop()
        relay.close()
    print("RESULT: " + ("FAIL " + "; ".join(failures) if failures else "PASS"), flush=True)
    return bool(failures)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--engine", required=True)
    parser.add_argument("--app", required=True)
    parser.add_argument("--work", required=True)
    parser.add_argument("--browser", choices=("chrome", "webkit"), default="chrome")
    sys.exit(run(parser.parse_args()))
