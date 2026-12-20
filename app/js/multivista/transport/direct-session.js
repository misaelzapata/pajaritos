// The direct mode's session: the phone writes the computer's part itself from the QR, and opens the data channel.
// No message crosses before the connection. The computer's ICE user name and password are this prefix and the phone's
// own ICE password; the computer reads that password back from the phone's first connectivity check
// (multivista/internal/direct/credentials.go). The computer's certificate is the one whose SHA-256 the QR gave.
import { MAX_FRAME } from "./frames.js";

export const UFRAG_PREFIX = "pajaritos+direct+1/";
// The phone's ICE password as the computer's user name takes it: ICE characters, short enough for the prefix.
const ICE_PASSWORD = /^a=ice-pwd:([A-Za-z0-9+/]{22,237})\r?$/m;
const MEDIA_ID = /^a=mid:(\S+)\r?$/m;
// How long the data channel has to open.
const OPEN_WITHIN_MS = 15000;

// A SHA-256 in base64url, as the QR gives it, the way a session description writes it: hexadecimal pairs and colons.
export function fingerprintForSession(fingerprint) {
  const binary = atob(fingerprint.replace(/-/g, "+").replace(/_/g, "/") + "=");
  return [...binary].map((character) => character.charCodeAt(0).toString(16).padStart(2, "0").toUpperCase()).join(":");
}
// The computer's answer to the phone's `offer`, written from the QR's `home` ({ address, udpPort, fingerprint }): an
// ICE-lite peer at that address and port, whose certificate has that fingerprint. Null for an offer it cannot answer.
export function computerAnswer(offer, home) {
  const password = ICE_PASSWORD.exec(offer)?.[1];
  if (!password) return null;
  const ufrag = UFRAG_PREFIX + password;
  const address = "IN IP4 " + home.address;
  return [
    "v=0",
    "o=- 0 0 " + address,
    "s=-",
    "t=0 0",
    "a=ice-lite",
    `m=application ${home.udpPort} UDP/DTLS/SCTP webrtc-datachannel`,
    "c=" + address,
    "a=mid:" + (MEDIA_ID.exec(offer)?.[1] ?? "0"),
    "a=ice-options:ice2",
    "a=ice-ufrag:" + ufrag,
    "a=ice-pwd:" + ufrag,
    "a=fingerprint:sha-256 " + fingerprintForSession(home.fingerprint),
    "a=setup:passive",
    "a=sctp-port:5000",
    "a=max-message-size:" + MAX_FRAME,
    `a=candidate:1 1 UDP 1 ${home.address} ${home.udpPort} typ host`,
    "a=end-of-candidates",
    "",
  ].join("\r\n");
}
// Opens the data channel to the computer of `home`: { channel, close }. Rejects when it does not open in time.
export async function openChannel(home, { signal, timing } = {}) {
  if (signal?.aborted) throw signal.reason;
  if (typeof RTCPeerConnection !== "function") throw new TypeError("This browser has no data channels");
  const peer = new RTCPeerConnection({ iceServers: [] });
  let timer;
  let rejectOpening;
  let iceChanged;
  const abort = () => {
    rejectOpening?.(signal.reason);
    peer.close();
  };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    const channel = peer.createDataChannel("pajaritos", { negotiated: true, id: 0 });
    channel.binaryType = "arraybuffer";
    const opened = new Promise((resolve) => channel.addEventListener("open", resolve, { once: true }));
    // One deadline covers negotiation and opening. Closing a peer need not settle a pending browser call.
    const failed = new Promise((_, reject) => {
      rejectOpening = reject;
      timer = setTimeout(() => reject(new TypeError("The home computer did not answer")), OPEN_WITHIN_MS);
      peer.addEventListener("connectionstatechange", () => {
        if (!["failed", "closed"].includes(peer.connectionState)) return;
        if (peer.connectionState === "failed") peer.close();
        rejectOpening?.(new TypeError("The connection to the home computer failed"));
      });
    });
    failed.catch(() => {});
    const beforeDeadline = (step) => Promise.race([step, failed]);
    const offer = await beforeDeadline(peer.createOffer());
    await beforeDeadline(peer.setLocalDescription(offer));
    const answer = computerAnswer(peer.localDescription.sdp, home);
    if (!answer) throw new TypeError("This browser's session cannot be answered");
    if (timing) {
      timing.offerAt = performance.now();
      // Some browsers skip connected and go straight to completed. Keep only the first usable ICE state.
      iceChanged = () => {
        if (peer.iceConnectionState === "connected" || peer.iceConnectionState === "completed")
          timing.iceAt ??= performance.now();
      };
      peer.addEventListener("iceconnectionstatechange", iceChanged);
    }
    await beforeDeadline(peer.setRemoteDescription({ type: "answer", sdp: answer }));
    await beforeDeadline(opened);
    if (signal?.aborted) throw signal.reason;
    return { channel, close: () => peer.close() };
  } catch (error) {
    peer.close();
    throw error;
  } finally {
    rejectOpening = null;
    clearTimeout(timer);
    if (iceChanged) peer.removeEventListener("iceconnectionstatechange", iceChanged);
    signal?.removeEventListener("abort", abort);
  }
}
