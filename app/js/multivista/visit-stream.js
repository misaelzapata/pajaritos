// Optional early transfer of reviewed video to a paired home computer.
import { IS_MULTIVISTA } from "../core/env.js";
import { log } from "../core/log.js";
import { guardOffUntil } from "../privacy/people-guard.js";
import { deviceName, multivistaFetch, pairingToken } from "../protocol/multivista.js";
import { hasMovieFragment } from "../video/mp4.js";

// videoForStorage changes only this prefix of a WebM or the boxes before the first MP4 fragment.
// The prefix always comes from the final stored Blob, including metadata removal and rotation.
const HEADER = 64 << 10;
const PIECE = 4 << 20;
const STREAM_HEADER = "X-Visit-Stream";

async function stableMedia(blob) {
  const bytes = new Uint8Array(await blob.slice(0, HEADER).arrayBuffer());
  if (bytes.length !== HEADER) return false;
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return true;
  return hasMovieFragment(bytes);
}

// The recorder owns this handle until final review. No stream state is stored in the visit database.
export function beginVisitStream(clip) {
  if (!IS_MULTIVISTA || clip.audioTracks !== 0 || clip.discard || clip.hasBlocker || Date.now() < guardOffUntil)
    return null;
  if (new URLSearchParams(location.search).get("streamVisits") !== "1" || !pairingToken()) return null;
  const identity = new URLSearchParams({ deviceName, id: clip.started });
  const controller = new AbortController();
  const { signal } = controller;
  let key = "",
    covered = 0,
    offset = HEADER,
    sending = null,
    sealing = false;
  const timing = { requests: 0, blobMs: 0, stalls: 0, stallMs: 0, bodyWaitMs: 0, direct: false };
  const allowed = () =>
    IS_MULTIVISTA && !signal.aborted && !clip.discard && !clip.hasBlocker && Date.now() >= guardOffUntil;

  function cancel() {
    if (!signal.aborted) controller.abort();
    if (!IS_MULTIVISTA || !key) return;
    const abandoned = key;
    key = "";
    multivistaFetch("_video_part?op=cancel&" + identity, {
      method: "POST",
      keepalive: true,
      headers: { [STREAM_HEADER]: abandoned },
    }).catch(() => {});
  }
  // Queue the cancellation before the transport's pagehide listener retires the channel.
  globalThis.addEventListener("pagehide", cancel, { capture: true, once: true, signal });

  async function post(query, body, type) {
    if (!IS_MULTIVISTA || !allowed()) throw new Error("Video stream stopped");
    const uploadTiming = {};
    const headers = key ? { [STREAM_HEADER]: key, "Content-Type": type } : {};
    const timeout = setTimeout(cancel, sealing && body ? 60000 : 10000);
    try {
      const response = await multivistaFetch("_video_part?" + query, {
        method: "POST",
        body,
        headers,
        signal,
        uploadTiming,
      });
      if (body) {
        timing.requests++;
        timing.direct ||= uploadTiming.stalls !== undefined;
        timing.blobMs += uploadTiming.blobMs || 0;
        timing.stalls += uploadTiming.stalls || 0;
        timing.stallMs += uploadTiming.stallMs || 0;
        timing.bodyWaitMs += Number(response.headers.get("X-Body-Wait-Ms")) || 0;
      }
      return response;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function sendCovered() {
    if (!key) {
      if (!(await stableMedia(new Blob(clip.chunks))) || sealing || clip.closed) return cancel();
      const opened = await post("op=open&" + identity, null);
      key = opened.headers.get(STREAM_HEADER);
      if (opened.status !== 201 || !key || !allowed()) return cancel();
    }
    while (!sealing && !clip.closed && offset < covered && allowed()) {
      const end = Math.min(covered, offset + PIECE);
      const fragment = new Blob(clip.chunks).slice(offset, end);
      if (fragment.size !== end - offset) return cancel();
      const response = await post("op=append&offset=" + offset + "&" + identity, fragment, "application/octet-stream");
      if (response.status !== 204) return cancel();
      offset = end;
    }
  }

  function reviewed(bytes) {
    if (!allowed() || sealing || clip.closed || bytes <= Math.max(HEADER, covered)) return;
    covered = bytes;
    if (!sending)
      sending = sendCovered()
        .catch(cancel)
        .finally(() => {
          sending = null;
        });
  }

  // This is the regular, final upload of an accepted visit, omitting only acknowledged byte ranges.
  async function commit(blob, parameters) {
    sealing = true;
    const started = performance.now();
    try {
      await sending;
      if (!allowed() || offset <= HEADER || offset > blob.size || blob.size !== clip.bytes) return false;
      const body = new Blob([blob.slice(0, HEADER), blob.slice(offset)]);
      const response = await post(
        "op=commit&offset=" + offset + "&total=" + blob.size + "&" + parameters,
        body,
        blob.type || "video/mp4",
      );
      if (response.status !== 204) return false;
      key = "";
      log(
        `video stream id=${clip.started} bytes=${blob.size} earlyBytes=${offset - HEADER} finalBytes=${body.size} requests=${timing.requests}` +
          ` finalMs=${Math.round(performance.now() - started)} bodyWaitMs=${timing.bodyWaitMs}` +
          (timing.direct
            ? ` blobMs=${Math.round(timing.blobMs)} stalls=${timing.stalls} stallMs=${Math.round(timing.stallMs)}`
            : ""),
      );
      return true;
    } catch {
      return false;
    } finally {
      cancel();
    }
  }
  return { reviewed, cancel, commit };
}
