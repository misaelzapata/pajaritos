"""A UDP relay that can drop direct-mode traffic without changing the host network."""
import select
import socket
import threading


class DirectRelay:
    def __init__(self, destination):
        self.destination = destination
        self.socket = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.socket.bind(("0.0.0.0", 0))
        self.port = self.socket.getsockname()[1]
        self.blocked = False
        self.stopped = False
        self.peers = {}
        self.thread = threading.Thread(target=self.forward, daemon=True)
        self.thread.start()

    def forward(self):
        while not self.stopped:
            ready, _, _ = select.select([self.socket, *self.peers.values()], [], [], 0.1)
            for source in ready:
                packet, address = source.recvfrom(65536)
                if self.blocked:
                    continue
                if source is self.socket:
                    if address not in self.peers:
                        upstream = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
                        upstream.bind(("127.0.0.1", 0))
                        self.peers[address] = upstream
                    self.peers[address].sendto(packet, self.destination)
                else:
                    phone = next(peer for peer, upstream in self.peers.items() if upstream is source)
                    self.socket.sendto(packet, phone)

    def close(self):
        self.stopped = True
        self.thread.join(timeout=2)
        self.socket.close()
        for upstream in self.peers.values():
            upstream.close()
