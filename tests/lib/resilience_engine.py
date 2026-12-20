"""A restartable throwaway Go engine with fixed HTTPS/direct ports and synthetic pairing data."""
import json
import pathlib
import socket
import ssl
import subprocess
import threading
import time
import urllib.request

from direct_site import free_port
from throwaway_multivista import make_certificate


class DesktopEngine:
    def __init__(self, binary, app, data, site):
        self.binary, self.app = str(binary), str(app)
        self.data, self.site = pathlib.Path(data), site
        self.data.mkdir(parents=True, exist_ok=True)
        self.certificate, self.key = make_certificate(self.data)
        ports = set()
        while len(ports) < 3:
            ports.add(free_port())
        self.port, self.viewer_port, self.local_port = ports
        self.udp_port = free_port(socket.SOCK_DGRAM)
        self.phone_url = f"https://127.0.0.1:{self.port}/"
        self.viewer_url = f"https://127.0.0.1:{self.viewer_port}/"
        self.ssl = ssl._create_unverified_context()
        self.process = None
        self.start()

    def start(self):
        self.process = subprocess.Popen(
            [self.binary, "--desktop", "--out", str(self.data), "--dir", self.app,
             "--port", str(self.port), "--viewer-port", str(self.viewer_port), "--host-name=",
             "--loopback-port", str(self.local_port), "--direct-port", str(self.udp_port),
             "--direct-app", self.site, "--cert", str(self.certificate), "--key", str(self.key),
             "--conversion", "x264"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        if not self.process.stdout.readline().startswith("ready"):
            self.stop(crash=True)
            raise RuntimeError("isolated resilience engine did not become ready")
        threading.Thread(target=lambda: [None for _ in self.process.stdout], daemon=True).start()
        deadline = time.monotonic() + 20
        while True:
            try:
                with urllib.request.urlopen(self.phone_url + "sw.js", context=self.ssl, timeout=1) as response:
                    if response.status == 200:
                        break
            except OSError:
                pass
            if time.monotonic() > deadline or self.process.poll() is not None:
                self.stop(crash=True)
                raise RuntimeError("isolated HTTPS engine did not answer")
            time.sleep(0.05)

    def local(self, method, path, body=None):
        request = urllib.request.Request(f"http://127.0.0.1:{self.local_port}{path}", method=method,
                                         data=body.encode() if isinstance(body, str) else body)
        with urllib.request.urlopen(request, timeout=10) as response:
            return json.load(response)

    def stop(self, crash=False):
        if self.process is None or self.process.poll() is not None:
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

    def restart(self):
        self.stop(crash=True)
        self.start()
