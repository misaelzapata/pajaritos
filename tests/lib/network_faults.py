"""User-space TCP and UDP faults for isolated resilience checks, including a new client IP."""
import contextlib
import select
import socket
import threading


class TCPRelay:
    def __init__(self, destination):
        self.destination = destination
        self.source_ip = "127.0.0.1"
        self.blocked = False
        self.stopped = False
        self.pairs = []
        self.lock = threading.Lock()
        self.socket = socket.socket()
        self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.socket.bind(("127.0.0.1", 0))
        self.socket.listen(32)
        self.socket.settimeout(0.1)
        self.port = self.socket.getsockname()[1]
        self.thread = threading.Thread(target=self.accept, daemon=True)
        self.thread.start()

    def accept(self):
        while not self.stopped:
            try:
                downstream, _ = self.socket.accept()
            except socket.timeout:
                continue
            except OSError:
                break
            threading.Thread(target=self.forward, args=(downstream,), daemon=True).start()

    def forward(self, downstream):
        upstream = socket.socket()
        pair = (downstream, upstream)
        try:
            upstream.bind((self.source_ip, 0))
            upstream.settimeout(2)
            upstream.connect(self.destination)
            upstream.settimeout(None)
            with self.lock:
                self.pairs.append(pair)
            while not self.stopped:
                ready, _, _ = select.select(pair, [], [], 0.1)
                for source in ready:
                    packet = source.recv(65536)
                    if not packet:
                        return
                    if not self.blocked:
                        (upstream if source is downstream else downstream).sendall(packet)
        except (OSError, ValueError):
            pass
        finally:
            with self.lock:
                if pair in self.pairs:
                    self.pairs.remove(pair)
            for connection in pair:
                connection.close()

    def switch(self, destination=None, source_ip="127.0.0.2"):
        """New connections have another source IP; current connections cease as on Wi-Fi change."""
        if destination is not None:
            self.destination = destination
        self.source_ip = source_ip
        with self.lock:
            for pair in self.pairs:
                for connection in pair:
                    with contextlib.suppress(OSError):
                        connection.shutdown(socket.SHUT_RDWR)

    def close(self):
        self.stopped = True
        self.switch(source_ip=self.source_ip)
        self.socket.close()
        self.thread.join(timeout=2)


class UDPRelay:
    def __init__(self, destination):
        self.destination = destination
        self.source_ip = "127.0.0.1"
        self.blocked = False
        self.stopped = False
        self.peers = {}
        self.lock = threading.Lock()
        self.socket = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.socket.bind(("0.0.0.0", 0))
        self.port = self.socket.getsockname()[1]
        self.thread = threading.Thread(target=self.forward, daemon=True)
        self.thread.start()

    def forward(self):
        while not self.stopped:
            with self.lock:
                upstreams = dict(self.peers)
            try:
                ready, _, _ = select.select([self.socket, *upstreams.values()], [], [], 0.1)
                for source in ready:
                    packet, address = source.recvfrom(65536)
                    if self.blocked:
                        continue
                    if source is self.socket:
                        with self.lock:
                            if address not in self.peers:
                                upstream = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
                                upstream.bind((self.source_ip, 0))
                                self.peers[address] = upstream
                            self.peers[address].sendto(packet, self.destination)
                    else:
                        phone = next(peer for peer, upstream in upstreams.items() if upstream is source)
                        self.socket.sendto(packet, phone)
            except (OSError, ValueError):
                continue

    def switch(self, destination=None, source_ip="127.0.0.2"):
        if destination is not None:
            self.destination = destination
        self.source_ip = source_ip
        with self.lock:
            previous, self.peers = self.peers, {}
        for upstream in previous.values():
            upstream.close()

    def close(self):
        self.stopped = True
        self.thread.join(timeout=2)
        self.socket.close()
        self.switch(source_ip=self.source_ip)
