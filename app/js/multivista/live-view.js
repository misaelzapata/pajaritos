// Live picture scheduling for Multivista.
import { readEngineReply } from "../protocol/engine-wire.js";
import { $ } from "../core/dom.js";
import { IS_MULTIVISTA } from "../core/env.js";
import { cameraIssue } from "../state/activity.js";
import { log } from "../core/log.js";
import { t } from "../i18n/i18n.js";
import { deviceName, multivistaFetch } from "../protocol/multivista.js";
import { cameraStream, cameraTrack } from "../camera/camera.js";
import { frameHeight, frameWidth } from "../camera/frame.js";
import { nextPartRecorder, prerollRecorders, visitRecorder } from "../recording/recorder.js";
import { guardOffUntil } from "../privacy/people-guard.js";
import { liveEncoding } from "./live-encoding.js";
const liveConnections = new Map();
let guardNoticeTimer;
// Count recording streams and connected viewers at dispatch. An adopted standby counts only once.
export function cameraLoadForLook() {
  let standby = 0,
    visits = 0,
    live = 0;
  for (const recorder of prerollRecorders)
    if (recorder !== visitRecorder && recorder !== nextPartRecorder && recorder.state === "recording") standby++;
  if (visitRecorder?.state === "recording") visits++;
  if (nextPartRecorder !== visitRecorder && nextPartRecorder?.state === "recording") visits++;
  for (const peer of liveConnections.values()) if (peer.connectionState === "connected") live++;
  return `standby ${standby}, visit ${visits}, live ${live}`;
}
export function renderLiveNotice() {
  const connectedViewerCount = [...liveConnections.values()].filter(
      (peerConnection) => peerConnection.connectionState === "connected",
    ).length,
    noticeElement = $("multivista-banner-text");
  if (!noticeElement) return;
  const remaining = guardOffUntil - Date.now();
  const isGuardOff = IS_MULTIVISTA && remaining > 0;
  $("family-card")?.classList.toggle("is-guard-paused", isGuardOff);
  clearTimeout(guardNoticeTimer);
  if (isGuardOff) guardNoticeTimer = setTimeout(renderLiveNotice, Math.min(remaining + 100, 2147483647));
  const parts = [];
  if (connectedViewerCount) parts.push(t("multivista.liveTheHomeComputerIsWatching"));
  if (isGuardOff) parts.push(t("multivista.multivistaRecordsEvenIfItSeesPeople"));
  noticeElement.textContent = parts.length ? parts.join(" · ") : t("multivista.multivistaPicturesOnTheHomeComputer");
  noticeElement.style.background = connectedViewerCount ? "#fde2e2" : isGuardOff ? "#fff1c7" : "#e2effa";
  noticeElement.style.color = connectedViewerCount ? "#a3222a" : isGuardOff ? "#6b4e00" : "#1d5f99";
}
export function closeLiveViews() {
  for (const id of liveConnections.keys()) closeLive(id);
}
// A viewer that was shown the picture says for how long, so the log tells how much of the time the encoder ran.
function closeLive(id) {
  const peerConnection = liveConnections.get(id);
  if (!peerConnection) return;
  liveConnections.delete(id);
  if (peerConnection.connectedAt)
    log(`live: ended after ${Math.round((Date.now() - peerConnection.connectedAt) / 1000)} s`);
  try {
    peerConnection.close();
  } catch (error) {}
  renderLiveNotice();
}
const isHomeAddress = (address) =>
  /\.local$/i.test(address) ||
  /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|169\.254\.)/.test(address) ||
  /^(fe80:|fc|fd|::1$)/i.test(address);
const isHomeOffer = (description) =>
  description
    .split(/\r?\n/)
    .filter((descriptionLine) => descriptionLine.startsWith("a=candidate:"))
    .every((descriptionLine) => isHomeAddress(descriptionLine.split(" ")[4] || ""));
// Finish the answer shortly after the first local ICE candidate, or after at most 2.5 seconds.
// Local candidates arrive together; waiting for complete ICE gathering can add seconds.
const iceGathered = (peerConnection) =>
  new Promise((resolve) => {
    if (peerConnection.iceGatheringState === "complete") return resolve();
    setTimeout(resolve, 2500);
    peerConnection.addEventListener("icegatheringstatechange", () => {
      if (peerConnection.iceGatheringState === "complete") resolve();
    });
    peerConnection.addEventListener(
      "icecandidate",
      (inputEvent) => {
        if (inputEvent.candidate) setTimeout(resolve, 500);
      },
      { once: true },
    );
  });
// Compare initial quality with the established stream. Only the selected ICE pair describes this uplink. `when` names
// the moment in the log, e.g. «5 s» after the connection.
async function reportLiveStats(id, peerConnection, when) {
  if (liveConnections.get(id) !== peerConnection || peerConnection.connectionState !== "connected") return;
  try {
    const report = await peerConnection.getStats();
    if (liveConnections.get(id) !== peerConnection || peerConnection.connectionState !== "connected") return;
    let outbound, selected;
    report.forEach((entry) => {
      if (entry.type === "outbound-rtp" && (entry.kind || entry.mediaType) === "video") outbound = entry;
      if (entry.type === "candidate-pair" && entry.selected) selected = entry;
    });
    if (!outbound) return;
    const transport = report.get(outbound.transportId);
    const pair = transport?.selectedCandidatePairId ? report.get(transport.selectedCandidatePairId) : selected;
    const codec = report.get(outbound.codecId)?.mimeType?.replace("video/", "") || "?";
    const recorders = new Set([...prerollRecorders, visitRecorder, nextPartRecorder]);
    const alive = [...recorders].filter((recorder) => recorder && recorder.state !== "inactive").length;
    log(
      `live: ${codec} ${outbound.frameWidth || "?"}x${outbound.frameHeight || "?"} · ` +
        `${Math.round(outbound.framesPerSecond || 0)} fps · limit ${outbound.qualityLimitationReason || "?"} · ` +
        `${outbound.encoderImplementation || "?"} · ${when} · recorders ${alive} · ` +
        `availableOutgoingBitrate ${pair?.availableOutgoingBitrate ?? "?"} · ` +
        `qualityLimitationDurations ${JSON.stringify(outbound.qualityLimitationDurations ?? null)}`,
    );
  } catch (error) {}
}
// The relay passes the opaque offer id unchanged, including on older engines. A split viewer
// requests a smaller encoding before the first frame, without changing the recording track.
const expandedSenders = new WeakSet();
async function limitLiveSender(sender, id) {
  const split = id.startsWith("split-") && !expandedSenders.has(sender);
  try {
    const parameters = sender.getParameters();
    if (!parameters.encodings?.length) parameters.encodings = [{}];
    const settings = sender.track?.getSettings?.();
    const sides = [settings?.width || frameWidth(), settings?.height || frameHeight()];
    Object.assign(parameters.encodings[0], liveEncoding(split, Math.min(...sides), Math.max(...sides)));
    await sender.setParameters(parameters);
  } catch (error) {
    // Some senders only accept limits after negotiation.
  }
}
// The home computer's tuning changed the live numbers: each open viewer's encoder takes them at once, with no new offer
// and no pause in watching, and the picture it sends is measured again a little later.
export function retuneLiveViews() {
  for (const [id, peerConnection] of liveConnections) {
    for (const sender of peerConnection.getSenders()) limitLiveSender(sender, id);
    if (peerConnection.connectionState === "connected")
      setTimeout(() => reportLiveStats(id, peerConnection, "10 s after tuning"), 10000);
  }
}
// Multivista holds the question up to 15 s and answers as soon as a viewer leaves an offer, so the live picture starts
// at once; one question at a time (an older Multivista answers right away: then once a second).
let liveOfferPollRunning = false;
async function pollLiveOffer() {
  if (
    liveOfferPollRunning ||
    !IS_MULTIVISTA ||
    !window.RTCPeerConnection ||
    document.visibilityState !== "visible" ||
    cameraIssue ||
    !cameraTrack() ||
    liveConnections.size >= 3
  )
    return;
  let offer;
  liveOfferPollRunning = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const offerResponse = await multivistaFetch(
      "_rtc/pending?deviceName=" + encodeURIComponent(deviceName) + "&waitSeconds=15",
      { cache: "no-store", signal: controller.signal },
    );
    if (offerResponse.status !== 200) return;
    offer = await readEngineReply(offerResponse);
  } catch (error) {
    return;
  } finally {
    clearTimeout(timeout);
    liveOfferPollRunning = false;
  }
  // checked again after the wait (the camera or the screen may have gone); the camera only goes to a browser on the
  // home network
  if (
    !IS_MULTIVISTA ||
    liveConnections.size >= 3 ||
    liveConnections.has(offer.id) ||
    !isHomeOffer(offer.sdp || "") ||
    cameraIssue ||
    !cameraTrack() ||
    document.visibilityState !== "visible"
  )
    return;
  const peerConnection = new RTCPeerConnection();
  liveConnections.set(offer.id, peerConnection);
  // the viewer gave up
  setTimeout(() => {
    if (liveConnections.get(offer.id) === peerConnection && peerConnection.connectionState !== "connected")
      closeLive(offer.id);
  }, 30000);
  // The viewer left: its goodbye channel closes (at once), or the connection drops (the viewer gives it up and asks
  // again then, so there is nothing to wait for).
  peerConnection.ondatachannel = (inputEvent) => {
    const channel = inputEvent.channel;
    channel.onclose = () => closeLive(offer.id);
    // A split viewer can enlarge the same playing track. Only switch between the two bounded presets.
    if (offer.id.startsWith("split-")) {
      channel.onmessage = ({ data }) => {
        if (liveConnections.get(offer.id) !== peerConnection || (data !== "single" && data !== "split")) return;
        const sender = peerConnection.getSenders()[0];
        if (!sender || expandedSenders.has(sender) === (data === "single")) return;
        if (data === "single") expandedSenders.add(sender);
        else expandedSenders.delete(sender);
        limitLiveSender(sender, offer.id);
      };
    }
  };
  peerConnection.onconnectionstatechange = () => {
    renderLiveNotice();
    if (peerConnection.connectionState === "connected" && !peerConnection.connectedAt) {
      peerConnection.connectedAt = Date.now();
      for (const seconds of [5, 30]) {
        setTimeout(() => reportLiveStats(offer.id, peerConnection, `${seconds} s`), seconds * 1000);
      }
    }
    if (["failed", "closed"].includes(peerConnection.connectionState)) closeLive(offer.id);
    // A brief loss of ICE consent can recover without renegotiation.
    if (peerConnection.connectionState === "disconnected") {
      setTimeout(() => {
        if (liveConnections.get(offer.id) === peerConnection && peerConnection.connectionState === "disconnected")
          closeLive(offer.id);
      }, 6000);
    }
  };
  try {
    await peerConnection.setRemoteDescription({ type: "offer", sdp: offer.sdp });
    const sender = peerConnection.addTrack(cameraTrack(), cameraStream);
    await limitLiveSender(sender, offer.id);
    await peerConnection.setLocalDescription(await peerConnection.createAnswer());
    await iceGathered(peerConnection);
    await multivistaFetch("_rtc/answer?id=" + encodeURIComponent(offer.id), {
      method: "POST",
      body: peerConnection.localDescription.sdp,
    });
    await limitLiveSender(sender, offer.id);
  } catch (error) {
    closeLive(offer.id);
  }
}
// a new camera (switched, or reopened after the app came back): whoever is watching keeps watching
export function replaceLiveTrack() {
  const videoTrack = cameraTrack();
  if (!videoTrack) return;
  for (const [id, peer] of liveConnections) {
    for (const sender of peer.getSenders()) {
      sender
        .replaceTrack(videoTrack)
        .then(() => limitLiveSender(sender, id))
        .catch(() => {
          // A peer that cannot switch tracks needs a new offer from its viewer.
          if (liveConnections.get(id) === peer && cameraTrack() === videoTrack) closeLive(id);
        });
    }
  }
}
// Multivista relays a WebRTC offer and answer; camera media then goes directly to the viewer on the home network.
// No viewer means no live stream. multivista.liveTheHomeComputerIsWatching indicates streaming, bounded by
// live-encoding.js (roughly 720p at 15 fps unless tuned).
export function initLiveViewPolling() {
  if (IS_MULTIVISTA) setInterval(pollLiveOffer, 1000);
}
